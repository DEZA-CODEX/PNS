from __future__ import annotations

import argparse
import asyncio
import io
import os
import sys
from pathlib import Path, PurePosixPath
from urllib.parse import quote

import httpx
from PIL import Image, UnidentifiedImageError
from sqlalchemy import text

from app.core.config import get_settings
from app.core.database import get_engine
from app.core.security import hash_password
from app.services.image_storage import (
    delete_object,
    ensure_entity_image_folder,
    entity_folder_name,
    get_object,
    local_object_path,
    public_object_url,
    upload_object,
)

_FORMAT_TO_MIME = {
    "WEBP": "image/webp",
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "GIF": "image/gif",
    "AVIF": "image/avif",
    "BMP": "image/bmp",
    "TIFF": "image/tiff",
}


async def _database():
    engine = get_engine()
    if engine is None:
        raise RuntimeError("Set DATABASE_URL to the existing Supabase PostgreSQL database.")
    return engine


async def bootstrap_superadmin() -> None:
    email = os.getenv("INITIAL_SUPERADMIN_EMAIL", "").strip().lower()
    password = os.getenv("INITIAL_SUPERADMIN_PASSWORD", "")
    if not email or not password or len(password) < 8:
        raise RuntimeError(
            "Set INITIAL_SUPERADMIN_EMAIL and a password of at least 8 characters."
        )
    engine = await _database()
    async with engine.begin() as connection:
        existing = await connection.execute(
            text("SELECT id FROM public.super_admins WHERE lower(email) = :email LIMIT 1"),
            {"email": email},
        )
        if existing.first():
            print("Super Admin already exists; no password was changed.")
            return
        existing_user = await connection.execute(
            text("SELECT id FROM public.admin_users WHERE lower(email) = :email LIMIT 1"),
            {"email": email},
        )
        if existing_user.first():
            raise RuntimeError(
                "An admin_users account with that email already exists; refuse to silently promote it during bootstrap."
            )
        await connection.execute(
            text(
                """
                INSERT INTO public.super_admins (email, password_hash, is_active)
                VALUES (:email, :password_hash, true)
                """
            ),
            {"email": email, "password_hash": hash_password(password)},
        )
    print(f"Super Admin bootstrap completed for {email}.")


def _legacy_image_path(upload_root: Path, storage_path: str) -> Path:
    normalized = storage_path.lstrip("/")
    if normalized.startswith("uploads/"):
        normalized = normalized.removeprefix("uploads/")
    relative = PurePosixPath(normalized)
    if relative.is_absolute() or any(part in {"", ".", ".."} for part in relative.parts):
        raise RuntimeError(f"Unsafe legacy image path in database: {storage_path}")
    root = upload_root.resolve()
    image_path = (root / Path(*relative.parts)).resolve()
    try:
        image_path.relative_to(root)
    except ValueError as error:
        raise RuntimeError(f"Legacy image path escapes upload directory: {storage_path}") from error
    return image_path


async def migrate_image_files(upload_root: Path) -> None:
    engine = await _database()
    migrated = 0
    async with engine.begin() as connection:
        result = await connection.execute(
            text(
                """
                SELECT id, storage_path
                  FROM public.managed_images
                 WHERE source_type = 'upload'
                   AND image_data IS NULL
                   AND storage_path IS NOT NULL
                 ORDER BY id
                """
            )
        )
        rows = result.mappings().all()
        for row in rows:
            path = _legacy_image_path(upload_root, str(row["storage_path"]))
            try:
                data = await asyncio.to_thread(path.read_bytes)
            except OSError as error:
                raise RuntimeError(f"Could not read legacy image for database row {row['id']}.") from error
            if not data:
                raise RuntimeError(f"Legacy image for database row {row['id']} is empty.")
            try:
                with Image.open(io.BytesIO(data)) as image:
                    detected_format = (image.format or "").upper()
            except (UnidentifiedImageError, OSError) as error:
                raise RuntimeError(
                    f"Legacy image for database row {row['id']} is not a valid image."
                ) from error
            content_type = _FORMAT_TO_MIME.get(detected_format)
            if content_type is None:
                raise RuntimeError(
                    f"Legacy image for database row {row['id']} uses unsupported format {detected_format!r}."
                )
            await connection.execute(
                text(
                    """
                    UPDATE public.managed_images
                       SET image_data = :image_data, content_type = :content_type
                     WHERE id = :image_id AND image_data IS NULL
                    """
                ),
                {"image_data": data, "content_type": content_type, "image_id": row["id"]},
            )
            migrated += 1
    print(f"Migrated {migrated} uploaded image(s) into PostgreSQL; source files were retained.")


async def migrate_supabase_image_files() -> None:
    settings = get_settings()
    base_url = (settings.supabase_url or "").strip().rstrip("/")
    secret_key = (settings.supabase_secret_key or "").strip()
    bucket = (settings.supabase_storage_bucket or "").strip()
    if not base_url or not secret_key or not bucket:
        raise RuntimeError(
            "Set SUPABASE_URL, SUPABASE_SECRET_KEY, and SUPABASE_STORAGE_BUCKET for this one-time copy."
        )
    engine = await _database()
    copied = already_local = missing = 0
    paths: set[str] = set()
    async with engine.connect() as connection:
        for table in (
            "public.managed_images",
            "public.pns_room_images",
            "public.pns_banquet_images",
        ):
            exists = await connection.execute(
                text("SELECT to_regclass(:table_name)"), {"table_name": table}
            )
            if exists.scalar_one_or_none() is None:
                continue
            result = await connection.execute(
                text(f"SELECT DISTINCT storage_path FROM {table} WHERE storage_path IS NOT NULL")
            )
            paths.update(
                str(row[0])
                for row in result.all()
                if str(row[0]).startswith("uploads/")
            )

    headers = {"Authorization": f"Bearer {secret_key}", "apikey": secret_key}
    async with httpx.AsyncClient(timeout=httpx.Timeout(120.0), follow_redirects=False) as client:
        for storage_path in sorted(paths):
            target = local_object_path(storage_path)
            if target.is_file() and target.stat().st_size > 0:
                already_local += 1
                continue
            object_url = (
                f"{base_url}/storage/v1/object/{quote(bucket, safe='')}/"
                f"{quote(storage_path, safe='/')}"
            )
            response = await client.get(object_url, headers=headers)
            if response.status_code in {400, 404}:
                missing += 1
                print(f"Missing in Supabase: {storage_path}")
                continue
            response.raise_for_status()
            if not response.content:
                missing += 1
                print(f"Empty in Supabase: {storage_path}")
                continue
            await upload_object(storage_path, response.content)
            copied += 1

    print(
        "Local image copy complete: "
        f"{copied} copied, {already_local} already local, {missing} missing from Supabase."
    )


async def migrate_entity_image_folders() -> None:
    engine = await _database()
    moved = missing = 0
    localized_urls = 0
    async with engine.connect() as connection:
        room_result = await connection.execute(
            text(
                """
                SELECT i.id, i.storage_path, rt.name
                  FROM public.pns_room_images i
                  JOIN public.pns_room_types rt ON rt.id = i.room_type_id
                 WHERE i.storage_path LIKE 'uploads/hotel/room_types/%'
                """
            )
        )
        room_rows = [
            dict(row) | {"table": "pns_room_images", "kind": "rooms"}
            for row in room_result.mappings().all()
        ]
        banquet_result = await connection.execute(
            text(
                """
                SELECT i.id, i.storage_path, h.name
                  FROM public.pns_banquet_images i
                  JOIN public.pns_banquet_halls h ON h.id = i.hall_id
                 WHERE i.storage_path LIKE 'uploads/hotel/banquet_halls/%'
                """
            )
        )
        banquet_rows = [
            dict(row) | {"table": "pns_banquet_images", "kind": "banquet"}
            for row in banquet_result.mappings().all()
        ]
        folders = await connection.execute(
            text("SELECT name FROM public.pns_room_types")
        )
        room_names = [str(row[0]) for row in folders.all()]
        folders = await connection.execute(
            text("SELECT name FROM public.pns_banquet_halls")
        )
        banquet_names = [str(row[0]) for row in folders.all()]
        managed_result = await connection.execute(
            text(
                """
                SELECT id, storage_path
                  FROM public.managed_images
                 WHERE source_type = 'upload' AND storage_path LIKE 'uploads/%'
                """
            )
        )
        managed_rows = [dict(row) for row in managed_result.mappings().all()]

    for name in room_names:
        ensure_entity_image_folder("rooms", name)
    for name in banquet_names:
        ensure_entity_image_folder("banquet", name)

    for row in room_rows + banquet_rows:
        storage_path = str(row["storage_path"])
        filename = PurePosixPath(storage_path).name
        folder_name = entity_folder_name(str(row["name"]))
        new_path = f"uploads/{row['kind']}/{folder_name}/{filename}"
        if new_path == storage_path:
            continue
        data = await get_object(storage_path)
        if data is None:
            missing += 1
            print(f"Local image missing during folder migration: {storage_path}")
            continue
        await upload_object(new_path, data)
        try:
            async with engine.begin() as connection:
                result = await connection.execute(
                    text(
                        f"UPDATE public.{row['table']} SET storage_path = :new_path "
                        "WHERE id = :image_id AND storage_path = :old_path"
                    ),
                    {
                        "new_path": new_path,
                        "image_id": row["id"],
                        "old_path": storage_path,
                    },
                )
                if result.rowcount != 1:
                    raise RuntimeError(f"Image row changed during migration: {row['id']}")
        except Exception:
            await delete_object(new_path)
            raise
        await delete_object(storage_path)
        moved += 1

    for row in managed_rows:
        local_url = public_object_url(str(row["storage_path"]))
        async with engine.begin() as connection:
            result = await connection.execute(
                text(
                    "UPDATE public.managed_images SET public_url = :local_url "
                    "WHERE id = :image_id AND public_url IS DISTINCT FROM :local_url"
                ),
                {"local_url": local_url, "image_id": row["id"]},
            )
            localized_urls += result.rowcount or 0

    print(
        "Entity image folders ready: "
        f"{moved} file(s) moved, {missing} local file(s) missing, "
        f"{localized_urls} managed URL(s) pointed at local files."
    )


async def main() -> None:
    parser = argparse.ArgumentParser(description="PNS FastAPI backend management commands.")
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("bootstrap-superadmin")
    image_parser = subparsers.add_parser("migrate-image-files")
    image_parser.add_argument(
        "--upload-dir",
        type=Path,
        default=Path(get_settings().image_storage_dir),
        help="Directory containing legacy uploaded files (defaults to PNS_IMAGE_STORAGE_DIR).",
    )
    subparsers.add_parser(
        "migrate-supabase-images",
        help="Copy existing managed image objects from Supabase Storage into the local image folder.",
    )
    subparsers.add_parser(
        "migrate-entity-image-folders",
        help="Move room and banquet images into folders named for their database names.",
    )
    args = parser.parse_args()
    try:
        if args.command == "bootstrap-superadmin":
            await bootstrap_superadmin()
        elif args.command == "migrate-image-files":
            await migrate_image_files(args.upload_dir)
        elif args.command == "migrate-entity-image-folders":
            await migrate_entity_image_folders()
        else:
            await migrate_supabase_image_files()
    finally:
        engine = get_engine()
        if engine:
            await engine.dispose()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as error:
        print(f"Backend command failed: {error}", file=sys.stderr)
        sys.exit(1)
