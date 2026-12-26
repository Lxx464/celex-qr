#!/usr/bin/env python3
"""Local-only QR Studio operational checks; never print individual code data."""
import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
import time
import uuid

LEGAL = ("imprint.html", "privacy.html")


def connect_readonly(path):
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
    db.execute("PRAGMA query_only=ON")
    return db


def report_status(source):
    with closing(connect_readonly(source / "qr.sqlite")) as db:
        pending, blocked = db.execute(
            "SELECT COALESCE(SUM(reports>0 AND blocked=0),0), "
            "COALESCE(SUM(reports>0 AND blocked=1),0) FROM codes"
        ).fetchone()
        return {"pending_codes": pending, "blocked_reported_codes": blocked}


def validate_database(path):
    with closing(connect_readonly(path)) as db:
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise RuntimeError("integrity check failed")
        if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise RuntimeError("foreign key check failed")
        for table in ("codes", "daily_scans", "blocked_hosts"):
            db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()


def private_destination(source, target, allow_same_device=False):
    if target.is_symlink() or not target.is_dir():
        raise RuntimeError("destination must be an existing private directory")
    if target.stat().st_uid != os.geteuid() or target.stat().st_mode & 0o077:
        raise RuntimeError("destination must be owned by the caller and private (0700)")
    if not allow_same_device and source.stat().st_dev == target.stat().st_dev:
        raise RuntimeError("destination must be on a different filesystem")


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.digest()


def flush_directory(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def backup(source, target, *, staging_only=False):
    private_destination(source, target, allow_same_device=staging_only)
    source = source.resolve(strict=True)
    target = target.resolve(strict=True)
    legal = [source / "legal" / name for name in LEGAL]
    # Fail on missing or symlinked live legal files; don't include obsolete revision files.
    if any(not p.is_file() or p.is_symlink() for p in legal):
        raise RuntimeError("both active legal files must be present")
    before = [digest(p) for p in legal]
    staging = Path(tempfile.mkdtemp(prefix=".backup-", dir=target))
    final = target / ("qr-" + time.strftime("%Y%m%dT%H%M%SZ", time.gmtime()) + "-" + uuid.uuid4().hex)
    try:
        db_path = staging / "qr.sqlite"
        start = time.monotonic()

        def progress(status, remaining, total):
            if time.monotonic() - start > 120:
                raise TimeoutError("backup timed out")

        with closing(connect_readonly(source / "qr.sqlite")) as current:
            with closing(sqlite3.connect(db_path)) as snapshot:
                current.backup(snapshot, pages=128, progress=progress, sleep=0.1)
                # The completed copy must not depend on original WAL or SHM files.
                snapshot.execute("PRAGMA journal_mode=DELETE")
        db_path.chmod(0o600)
        (staging / "legal").mkdir(mode=0o700)
        for p in legal:
            copied = staging / "legal" / p.name
            shutil.copyfile(p, copied)
            copied.chmod(0o600)
        if before != [digest(p) for p in legal] or before != [digest(staging / "legal" / p.name) for p in legal]:
            raise RuntimeError("legal files changed during backup; retry")
        validate_database(db_path)
        # Isolated restore smoke test: copy to a separate private temporary directory,
        # open as a fresh read-only database, and verify exact legal and database bytes.
        with tempfile.TemporaryDirectory(prefix=".restore-", dir=target) as temporary:
            restored = Path(temporary)
            shutil.copyfile(db_path, restored / "qr.sqlite")
            shutil.copytree(staging / "legal", restored / "legal")
            validate_database(restored / "qr.sqlite")
            if digest(db_path) != digest(restored / "qr.sqlite") or before != [digest(restored / "legal" / p.name) for p in legal]:
                raise RuntimeError("restore copy mismatch")
        for p in (db_path, *(staging / "legal" / name for name in LEGAL)):
            with p.open("rb") as handle:
                os.fsync(handle.fileno())
        flush_directory(staging / "legal")
        flush_directory(staging)
        staging.rename(final)
        flush_directory(target)
        return {"staged_snapshot" if staging_only else "backup": final.name, "integrity": "ok", "restore_smoke": "ok"}
    finally:
        if staging.exists():
            shutil.rmtree(staging)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("reports")
    command = sub.add_parser("backup")
    command.add_argument("--destination", type=Path, required=True)
    stage = sub.add_parser("stage", help="private temporary snapshot; NOT an independent backup")
    stage.add_argument("--destination", type=Path, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    try:
        result = report_status(args.source) if args.action == "reports" else backup(args.source, args.destination, staging_only=args.action == "stage")
        print(json.dumps(result, sort_keys=True))
    except (OSError, sqlite3.Error, RuntimeError) as error:
        # Do not log paths, SQL values or exception messages from private data.
        print("QR operation failed: " + type(error).__name__, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
