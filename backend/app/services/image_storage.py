from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
import tempfile
from pathlib import Path, PurePosixPath
from urllib.parse import quote

from app.core.config import get_settings
from app.core.exceptions import ImageManagementError

logger = logging.getLogger("pns.image_storage")
_ENTITY_FOLDER_KINDS = {"rooms", "banquet"}
_FOLDER_PATTERN = re.compile(r"^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$")


def managed_object_path(collection: str, category: str, path: str) -> str:
    prefix = f"uploads/{collection}/{category}/"
    if (
        not path.startswith(prefix)
        or "\\" in path
        or any(part in {"", ".", ".."} for part in path.split("/"))
        or "/" in path[len(prefix) :]
    ):
        raise ImageManagementError(
            "invalid_storage_path", "The image storage path is invalid.", 400
        )
    return path


def _safe_storage_path(path: str) -> PurePosixPath:
    relative = PurePosixPath(path)
    if (
        not path.startswith("uploads/")
        or relative.is_absolute()
        or "\\" in path
        or any(part in {"", ".", ".."} for part in relative.parts)
    ):
        raise ImageManagementError(
            "invalid_storage_path", "The image storage path is invalid.", 400
        )
    return relative


def local_object_path(path: str) -> Path:
    relative = _safe_storage_path(path)
    root = Path(get_settings().image_storage_dir).resolve()
    target = (root / Path(*relative.parts)).resolve()
    try:
        target.relative_to(root)
    except ValueError as error:
        raise ImageManagementError(
            "invalid_storage_path", "The image storage path is invalid.", 400
        ) from error
    return target


def entity_folder_name(name: str) -> str:
    folder_name = re.sub(r"[^A-Za-z0-9_-]+", "-", name).strip("-_")
    if not _FOLDER_PATTERN.fullmatch(folder_name):
        raise ImageManagementError(
            "invalid_storage_path", "The image folder name is invalid.", 400
        )
    return folder_name


def entity_image_folder(kind: str, name: str) -> Path:
    folder_name = entity_folder_name(name)
    if kind not in _ENTITY_FOLDER_KINDS:
        raise ImageManagementError(
            "invalid_storage_path", "The image folder name is invalid.", 400
        )
    root = Path(get_settings().image_storage_dir).resolve()
    target = (root / "uploads" / kind / folder_name).resolve()
    try:
        target.relative_to(root)
    except ValueError as error:
        raise ImageManagementError(
            "invalid_storage_path", "The image folder name is invalid.", 400
        ) from error
    return target


def ensure_entity_image_folder(kind: str, name: str) -> None:
    entity_image_folder(kind, name).mkdir(parents=True, exist_ok=True)


def delete_entity_image_folder(kind: str, name: str) -> None:
    folder = entity_image_folder(kind, name)
    shutil.rmtree(folder, ignore_errors=False)


def public_object_url(path: str) -> str:
    _safe_storage_path(path)
    return f"/api/v1/images/file/{quote(path, safe='/')}"


async def resolve_object_url(path: str) -> str:
    return public_object_url(path)


def _read(path: Path) -> bytes | None:
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None
    except OSError as error:
        logger.exception("Could not read local image file (%s).", path.name)
        raise ImageManagementError(
            "storage_error", "The local image file could not be read.", 500
        ) from error


async def get_object(path: str) -> bytes | None:
    return await asyncio.to_thread(_read, local_object_path(path))


def _write(path: Path, data: bytes, *, upsert: bool) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and not upsert:
        raise ImageManagementError(
            "storage_error", "An image with this filename already exists.", 409
        )
    temporary_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".upload-", delete=False) as file:
            temporary_path = Path(file.name)
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        if upsert:
            os.replace(temporary_path, path)
        else:
            os.link(temporary_path, path)
            temporary_path.unlink()
    except FileExistsError as error:
        raise ImageManagementError(
            "storage_error", "An image with this filename already exists.", 409
        ) from error
    except OSError as error:
        logger.exception("Could not save local image file (%s).", path.name)
        raise ImageManagementError(
            "storage_error", "The local image file could not be saved.", 500
        ) from error
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


async def upload_object(path: str, data: bytes, *, upsert: bool = False) -> str:
    if not data:
        raise ImageManagementError("empty_file", "Choose a non-empty image file.", 400)
    target = local_object_path(path)
    await asyncio.to_thread(_write, target, data, upsert=upsert)
    if await get_object(path) != data:
        await delete_object(path)
        raise ImageManagementError(
            "storage_verification_failed",
            "The local image file did not match the uploaded image.",
            500,
        )
    logger.info("Saved local image file (path=%s, bytes=%d).", path, len(data))
    return public_object_url(path)


def _delete(path: Path) -> None:
    try:
        path.unlink()
    except FileNotFoundError:
        return
    except OSError as error:
        logger.exception("Could not delete local image file (%s).", path.name)
        raise ImageManagementError(
            "storage_error", "The local image file could not be deleted.", 500
        ) from error


async def delete_object(path: str) -> None:
    await asyncio.to_thread(_delete, local_object_path(path))


async def restore_object(path: str, data: bytes) -> None:
    await upload_object(path, data, upsert=True)
