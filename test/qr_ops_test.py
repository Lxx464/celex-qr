"""Run with python3 -m unittest discover -s test -p 'qr_ops_test.py'."""
import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("qr_ops", Path(__file__).resolve().parents[1] / "scripts" / "qr-ops.py")
ops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ops)


class OperationsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.source = base / "source"
        self.source.mkdir()
        (self.source / "legal").mkdir()
        for name in ops.LEGAL:
            (self.source / "legal" / name).write_text("synthetic " + name)
        (self.source / "legal" / "privacy.html.old").write_text("obsolete")
        self.target = base / "destination"
        self.target.mkdir(mode=0o700)
        self.db = sqlite3.connect(self.source / "qr.sqlite")
        self.addCleanup(self.db.close)
        self.db.executescript("""PRAGMA journal_mode=WAL;
            PRAGMA wal_autocheckpoint=0;
            CREATE TABLE codes (slug TEXT PRIMARY KEY, reports INT, blocked INT);
            CREATE TABLE daily_scans (slug TEXT REFERENCES codes(slug));
            CREATE TABLE blocked_hosts (host TEXT);
            INSERT INTO codes VALUES ('synthetic-a',3,0), ('synthetic-b',2,1), ('synthetic-c',0,0);
        """)

    def test_only_aggregate_report_counts(self):
        self.assertEqual(ops.report_status(self.source), {"pending_codes": 1, "blocked_reported_codes": 1})
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM codes").fetchone()[0], 3)

    def test_same_filesystem_refused(self):
        with self.assertRaises(RuntimeError):
            ops.backup(self.source, self.target)
        self.assertEqual(list(self.target.iterdir()), [])

    def test_live_wal_backup_and_restore(self):
        # The fixture has no second device; mock only the destination device guard.
        with patch.object(ops, "private_destination"):
            result = ops.backup(self.source, self.target)
        self.assertEqual(result["restore_smoke"], "ok")
        final = self.target / result["backup"]
        self.assertEqual({p.name for p in final.iterdir()}, {"qr.sqlite", "legal"})
        self.assertEqual({p.name for p in (final / "legal").iterdir()}, set(ops.LEGAL))
        self.assertEqual(ops.report_status(final), ops.report_status(self.source))
        self.assertEqual((final / "qr.sqlite").stat().st_mode & 0o777, 0o600)
        self.assertEqual(final.stat().st_mode & 0o777, 0o700)
        self.assertEqual(len(list(self.target.iterdir())), 1)

    def test_same_device_stage_is_not_backup(self):
        result = ops.backup(self.source, self.target, staging_only=True)
        self.assertIn('staged_snapshot', result)
        self.assertNotIn('backup', result)
        self.assertEqual(ops.report_status(self.target / result['staged_snapshot']), ops.report_status(self.source))

    def test_missing_legal_fails_closed(self):
        (self.source / "legal" / "privacy.html").unlink()
        with patch.object(ops, "private_destination"), self.assertRaises(RuntimeError):
            ops.backup(self.source, self.target)
        self.assertEqual(list(self.target.iterdir()), [])

    def test_restore_failure_not_published(self):
        with patch.object(ops, "private_destination"), patch.object(ops, "validate_database", side_effect=[None, RuntimeError("synthetic failure")]):
            with self.assertRaises(RuntimeError):
                ops.backup(self.source, self.target)
        self.assertEqual(list(self.target.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
