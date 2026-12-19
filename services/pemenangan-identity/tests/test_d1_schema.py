#!/usr/bin/env python3
"""SQLite integration checks for the isolated identity D1 schema (stdlib only)."""
import pathlib
import sqlite3
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCHEMA = (ROOT / "schema.sql").read_text(encoding="utf-8")


class IdentityD1SchemaTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".sqlite", delete=False)
        self.db = sqlite3.connect(self.tmp.name)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.executescript(SCHEMA)

    def tearDown(self):
        self.db.close()
        pathlib.Path(self.tmp.name).unlink(missing_ok=True)

    def add_account(self, account_id="PTG-001", username="team01", role="Tim Pemenangan", status="Aktif"):
        self.db.execute(
            """INSERT INTO identity_accounts
               (petugas_id,nama,username,peran,mode,wilayah,status,updated_at)
               VALUES (?,?,?,?,?,?,?,unixepoch())""",
            (account_id, "Akun Uji", username, role, "team-pemenangan", "TPS 001", status),
        )
        self.db.commit()

    def test_schema_creates_only_identity_tables(self):
        names = {r["name"] for r in self.db.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )}
        self.assertEqual(names, {"identity_accounts", "identity_sessions", "identity_events", "identity_login_attempts"})

    def test_username_is_case_insensitive_unique(self):
        self.add_account()
        with self.assertRaises(sqlite3.IntegrityError):
            self.add_account(account_id="PTG-002", username="TEAM01")

    def test_session_is_bound_to_account_and_app_scope(self):
        self.add_account()
        self.db.execute(
            "INSERT INTO identity_sessions(token_hash,petugas_id,app,expires_at) VALUES(?,?,?,unixepoch()+900)",
            ("a" * 64, "PTG-001", "team"),
        )
        self.db.commit()
        row = self.db.execute(
            """SELECT s.app,s.expires_at,a.status
               FROM identity_sessions s JOIN identity_accounts a USING(petugas_id)
               WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>unixepoch()
                 AND lower(a.status)='aktif'""",
            ("a" * 64,),
        ).fetchone()
        self.assertIsNotNone(row)
        self.assertEqual(row["app"], "team")

    def test_expired_or_revoked_session_is_not_valid(self):
        self.add_account()
        self.db.execute(
            """INSERT INTO identity_sessions(token_hash,petugas_id,app,expires_at,revoked_at)
               VALUES(?,?,?,?,unixepoch())""",
            ("b" * 64, "PTG-001", "team", 1),
        )
        self.db.commit()
        row = self.db.execute(
            """SELECT token_hash FROM identity_sessions
               WHERE token_hash=? AND revoked_at IS NULL AND expires_at>unixepoch()""",
            ("b" * 64,),
        ).fetchone()
        self.assertIsNone(row)

    def test_account_delete_cascades_sessions(self):
        self.add_account()
        self.db.execute(
            "INSERT INTO identity_sessions(token_hash,petugas_id,app,expires_at) VALUES(?,?,?,unixepoch()+900)",
            ("c" * 64, "PTG-001", "team"),
        )
        self.db.commit()
        self.db.execute("DELETE FROM identity_accounts WHERE petugas_id='PTG-001'")
        self.db.commit()
        count = self.db.execute("SELECT count(*) AS n FROM identity_sessions").fetchone()["n"]
        self.assertEqual(count, 0)

    def test_event_id_is_idempotency_key(self):
        self.db.execute("INSERT INTO identity_events(event_id,processed_at) VALUES('event-1',unixepoch())")
        self.db.commit()
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO identity_events(event_id,processed_at) VALUES('event-1',unixepoch())")

    def test_login_throttle_blocks_after_eight_failures_and_resets_window(self):
        statement = """INSERT INTO identity_login_attempts(bucket_key,window_started_at,failures,blocked_until)
            VALUES(?,unixepoch(),1,0)
            ON CONFLICT(bucket_key) DO UPDATE SET
              failures=CASE WHEN identity_login_attempts.window_started_at<=unixepoch()-900 THEN 1 ELSE identity_login_attempts.failures+1 END,
              window_started_at=CASE WHEN identity_login_attempts.window_started_at<=unixepoch()-900 THEN unixepoch() ELSE identity_login_attempts.window_started_at END,
              blocked_until=CASE WHEN (CASE WHEN identity_login_attempts.window_started_at<=unixepoch()-900 THEN 1 ELSE identity_login_attempts.failures+1 END)>=8 THEN unixepoch()+900 ELSE identity_login_attempts.blocked_until END"""
        for _ in range(8):
            self.db.execute(statement, ("bucket-a",))
        self.db.commit()
        row = self.db.execute(
            "SELECT failures,blocked_until FROM identity_login_attempts WHERE bucket_key='bucket-a'"
        ).fetchone()
        self.assertEqual(row["failures"], 8)
        self.assertGreater(row["blocked_until"], 0)

    def test_schema_does_not_store_password_material(self):
        columns = {
            row["name"]
            for row in self.db.execute("PRAGMA table_info(identity_accounts)")
        }
        forbidden = {"password", "password_hash", "password_secret_id", "password_plaintext"}
        self.assertTrue(columns.isdisjoint(forbidden))
        self.assertIn("candidate_code", columns)


if __name__ == "__main__":
    unittest.main(verbosity=2)
