from __future__ import annotations

import os
from pathlib import Path

from dotenv import dotenv_values


def _ensure_testserver_allowed() -> None:
    env_hosts = os.environ.get("PNS_ALLOWED_HOSTS", "")
    if not env_hosts:
        env_path = Path(__file__).resolve().parents[1] / ".env"
        if env_path.exists():
            parsed = dotenv_values(env_path)
            env_hosts = str(parsed.get("PNS_ALLOWED_HOSTS") or "")
    hosts = [item.strip() for item in env_hosts.split(",") if item.strip()]
    for required in ("testserver", "localhost", "127.0.0.1"):
        if required not in hosts:
            hosts.append(required)
    os.environ["PNS_ALLOWED_HOSTS"] = ",".join(hosts)


_ensure_testserver_allowed()
