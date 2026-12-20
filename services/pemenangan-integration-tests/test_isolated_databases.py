import pathlib
import sqlite3
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]

class IsolatedPemenanganDatabaseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = pathlib.Path(self.tmp.name)
        self.dbs = {}
        for name in ("identity", "team", "monitor"):
            db = sqlite3.connect(self.base / f"{name}.sqlite")
            migrations = sorted((ROOT / f"services/{'pemenangan-' + name if name == 'identity' else name + '-pemenangan'}/migrations").glob("*.sql"))
            for migration in migrations:
                db.executescript(migration.read_text())
            self.dbs[name] = db

    def tearDown(self):
        for db in self.dbs.values():
            db.close()
        self.tmp.cleanup()

    def tables(self, name):
        return {r[0] for r in self.dbs[name].execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        )}

    def test_three_databases_are_physically_separate_by_schema(self):
        identity, team, monitor = (self.tables(x) for x in ("identity", "team", "monitor"))
        self.assertIn("identity_accounts", identity)
        self.assertIn("identity_sessions", identity)
        self.assertIn("tps_reference", team)
        self.assertIn("voters", team)
        self.assertIn("team_choices", team)
        self.assertIn("team_summary", team)
        self.assertIn("monitor_snapshots", monitor)
        self.assertIn("monitor_activity", monitor)
        self.assertIn("candidate_code", {r[1] for r in self.dbs["identity"].execute("PRAGMA table_info(identity_accounts)")})
        self.assertIn("candidate", {r[1] for r in self.dbs["team"].execute("PRAGMA table_info(team_activity)")})
        self.assertIn("candidate_code", {r[1] for r in self.dbs["monitor"].execute("PRAGMA table_info(monitor_activity)")})
        self.assertFalse({"voters", "team_choices", "monitor_activity"} & identity)
        self.assertFalse({"identity_accounts", "identity_sessions", "monitor_activity"} & team)
        self.assertFalse({"identity_accounts", "identity_sessions", "voters", "team_choices"} & monitor)

    def test_team_choice_is_simulation_only_and_versioned(self):
        db = self.dbs["team"]
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,updated_at) VALUES(?,?,?,1)",
                   ("DPT-1", '{"nama":"Pemilih","nik":"5201********1234","tpsId":"TPS 001"}', "TPS 001"))
        db.execute("""INSERT INTO team_choices(record_key,owner_candidate,candidate,tps_id,actor_id,actor_name,version,updated_at)
                      VALUES(?,?,?,?,?,?,?,1)""", ("DPT-1", "01", "01", "TPS 001", "PTG-1", "Petugas", 1))
        self.assertEqual(db.execute("SELECT candidate,version FROM team_choices").fetchone(), ("01", 1))
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("""INSERT INTO team_choices(record_key,candidate,tps_id,actor_id,actor_name,version,updated_at)
                          VALUES(?,?,?,?,?,?,1)""", ("DPT-2", "01", "TPS 001", "PTG-1", "Petugas", 1))

    def test_candidate_teams_can_store_independent_choices_for_same_voter(self):
        db = self.dbs["team"]
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,updated_at) VALUES(?,?,?,1)",
                   ("DPT-SHARED", '{"nama":"Pemilih"}', "TPS 001"))
        insert = """INSERT INTO team_choices(record_key,owner_candidate,candidate,tps_id,actor_id,actor_name,version,updated_at)
                    VALUES(?,?,?,?,?,?,?,1)"""
        db.execute(insert, ("DPT-SHARED", "01", "05", "TPS 001", "TEAM-01", "Tim 01", 1))
        db.execute(insert, ("DPT-SHARED", "05", "02", "TPS 001", "TEAM-05", "Tim 05", 1))
        self.assertEqual(
            db.execute("SELECT owner_candidate,candidate FROM team_choices WHERE record_key=? ORDER BY owner_candidate",
                       ("DPT-SHARED",)).fetchall(),
            [("01", "05"), ("05", "02")]
        )
        db.execute("""UPDATE team_choices SET candidate='03',version=2
                      WHERE record_key=? AND owner_candidate='01'""", ("DPT-SHARED",))
        self.assertEqual(
            db.execute("SELECT owner_candidate,candidate FROM team_choices WHERE record_key=? ORDER BY owner_candidate",
                       ("DPT-SHARED",)).fetchall(),
            [("01", "03"), ("05", "02")]
        )

    def test_combined_monitor_counts_each_voter_once_across_candidate_owners(self):
        db = self.dbs["team"]
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,updated_at) VALUES(?,?,?,1)",
                   ("DPT-MONITOR", '{"nama":"Pemilih","jenisKelamin":"L"}', "tps-a"))
        insert = """INSERT INTO team_choices(record_key,owner_candidate,candidate,tps_id,actor_id,actor_name,version,updated_at)
                    VALUES(?,?,?,?,?,?,?,1)"""
        db.execute(insert, ("DPT-MONITOR", "01", "03", "tps-a", "TEAM-01", "Tim 01", 1))
        db.execute(insert, ("DPT-MONITOR", "05", "02", "tps-a", "TEAM-05", "Tim 05", 1))
        count = db.execute(
            """SELECT count(*) FROM voters v
               LEFT JOIN (SELECT record_key FROM team_choices GROUP BY record_key) c
               ON c.record_key=v.record_key
               WHERE v.tps_id=? AND c.record_key IS NOT NULL""",
            ("tps-a",),
        ).fetchone()[0]
        unique_done = db.execute(
            "SELECT count(DISTINCT record_key) FROM team_choices"
        ).fetchone()[0]
        self.assertEqual(count, 1)
        self.assertEqual(unique_done, 1)

    def test_team_choice_version_write_is_atomic(self):
        db = self.dbs["team"]
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,updated_at) VALUES(?,?,?,1)",
                   ("DPT-1", '{"nama":"Pemilih"}', "tps-a"))
        sql = """INSERT INTO team_choices(record_key,owner_candidate,candidate,tps_id,actor_id,actor_name,version,updated_at)
                 VALUES(?,?,?,?,?,?,?,1)
                 ON CONFLICT(record_key,owner_candidate) DO UPDATE SET candidate=excluded.candidate,version=excluded.version
                 WHERE team_choices.version=?"""
        first = db.execute(sql, ("DPT-1", "01", "01", "tps-a", "PTG-1", "Petugas", 1, 0))
        second = db.execute(sql, ("DPT-1", "01", "02", "tps-a", "PTG-2", "Petugas 2", 1, 0))
        self.assertEqual(first.rowcount, 1)
        self.assertEqual(second.rowcount, 0)
        self.assertEqual(db.execute("SELECT candidate,version FROM team_choices").fetchone(), ("01", 1))

    def test_team_queries_can_be_scoped_to_assigned_tps(self):
        db = self.dbs["team"]
        db.execute("INSERT INTO tps_reference VALUES(?,?,?)", ("tps-a", 1, "TPS 001"))
        db.execute("INSERT INTO tps_reference VALUES(?,?,?)", ("tps-b", 2, "TPS 002"))
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,updated_at) VALUES(?,?,?,1)", ("v-a", '{"nama":"A"}', "tps-a"))
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,updated_at) VALUES(?,?,?,1)", ("v-b", '{"nama":"B"}', "tps-b"))
        rows = db.execute("SELECT record_key FROM voters WHERE tps_id=?", ("tps-a",)).fetchall()
        self.assertEqual(rows, [("v-a",)])

    def test_tps_reference_snapshot_replaces_stale_master_records(self):
        db = self.dbs["team"]
        db.execute("INSERT INTO tps_reference VALUES(?,?,?)", ("old-tps", 1, "TPS 001"))
        db.execute("INSERT INTO tps_reference VALUES(?,?,?)", ("removed-tps", 2, "TPS 002"))
        db.execute("INSERT INTO dataset_state(dataset_key,ready,updated_at) VALUES('dpt_aktif',1,1)")
        db.execute("UPDATE dataset_state SET ready=0 WHERE dataset_key='dpt_aktif'")
        db.execute("DELETE FROM tps_reference")
        db.execute("INSERT INTO tps_reference VALUES(?,?,?)", ("current-tps", 1, "TPS 001"))
        self.assertEqual(db.execute("SELECT tps_id,tps_number FROM tps_reference").fetchall(),
                         [("current-tps", 1)])
        self.assertEqual(db.execute("SELECT ready FROM dataset_state WHERE dataset_key='dpt_aktif'").fetchone(),
                         (0,))

    def test_dpt_snapshot_import_lock_rejects_overlapping_batches_and_releases(self):
        db = self.dbs["team"]
        db.execute("UPDATE import_lock SET batch_id='',lease_until=0 WHERE dataset_key='dpt_aktif'")
        first = db.execute(
            """UPDATE import_lock SET batch_id=?,lease_until=unixepoch()+900
               WHERE dataset_key=? AND (lease_until<unixepoch() OR batch_id=?)""",
            ("batch-a", "dpt_aktif", "batch-a"),
        )
        second = db.execute(
            """UPDATE import_lock SET batch_id=?,lease_until=unixepoch()+900
               WHERE dataset_key=? AND (lease_until<unixepoch() OR batch_id=?)""",
            ("batch-b", "dpt_aktif", "batch-b"),
        )
        self.assertEqual(first.rowcount, 1)
        self.assertEqual(second.rowcount, 0)
        renewed = db.execute(
            "UPDATE import_lock SET lease_until=unixepoch()+900 WHERE dataset_key=? AND batch_id=? AND lease_until>=unixepoch()",
            ("dpt_aktif", "batch-a"),
        )
        self.assertEqual(renewed.rowcount, 1)
        db.execute(
            "UPDATE import_lock SET batch_id='',lease_until=0 WHERE dataset_key=? AND batch_id=?",
            ("dpt_aktif", "batch-a"),
        )
        after_release = db.execute(
            """UPDATE import_lock SET batch_id=?,lease_until=unixepoch()+900
               WHERE dataset_key=? AND (lease_until<unixepoch() OR batch_id=?)""",
            ("batch-b", "dpt_aktif", "batch-b"),
        )
        self.assertEqual(after_release.rowcount, 1)
        self.assertEqual(db.execute("SELECT batch_id FROM import_lock WHERE dataset_key='dpt_aktif'").fetchone(),
                         ("batch-b",))

    def test_completed_snapshot_replacement_removes_stale_voters_and_choices(self):
        db = self.dbs["team"]
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,import_batch_id,updated_at) VALUES(?,?,?,?,1)",
                   ("old-voter", '{"nama":"Lama"}', "tps-a", "old-batch"))
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,import_batch_id,updated_at) VALUES(?,?,?,?,1)",
                   ("new-voter", '{"nama":"Baru"}', "tps-a", "new-batch"))
        db.execute("""INSERT INTO team_choices(record_key,owner_candidate,candidate,tps_id,actor_id,actor_name,version,updated_at)
                      VALUES(?,?,?,?,?,?,?,1)""", ("old-voter", "01", "01", "tps-a", "PTG-1", "Petugas", 1))
        db.execute("DELETE FROM team_choices WHERE record_key IN (SELECT record_key FROM voters WHERE import_batch_id IS NULL OR import_batch_id<>?)",
                   ("new-batch",))
        db.execute("DELETE FROM voters WHERE import_batch_id IS NULL OR import_batch_id<>?", ("new-batch",))
        self.assertEqual(db.execute("SELECT record_key FROM voters").fetchall(), [("new-voter",)])
        self.assertEqual(db.execute("SELECT record_key FROM team_choices").fetchall(), [])

    def test_snapshot_reassigns_existing_choices_when_voter_moves_tps(self):
        db = self.dbs["team"]
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,import_batch_id,updated_at) VALUES(?,?,?,?,1)",
                   ("voter-1", '{"nama":"Pemilih"}', "new-tps", "new-batch"))
        db.execute("""INSERT INTO team_choices(record_key,owner_candidate,candidate,tps_id,actor_id,actor_name,version,updated_at)
                      VALUES(?,?,?,?,?,?,?,1)""", ("voter-1", "01", "01", "old-tps", "PTG-1", "Petugas", 1))
        db.execute("""UPDATE team_choices
                      SET tps_id=(SELECT voters.tps_id FROM voters WHERE voters.record_key=team_choices.record_key)
                      WHERE EXISTS (SELECT 1 FROM voters WHERE voters.record_key=team_choices.record_key)""")
        self.assertEqual(db.execute("SELECT tps_id FROM team_choices WHERE record_key='voter-1'").fetchone(),
                         ("new-tps",))


    def test_staged_snapshot_swap_preserves_existing_choices_and_old_data_until_complete(self):
        db = self.dbs["team"]
        db.execute("INSERT INTO tps_reference VALUES(?,?,?)", ("old-tps", 1, "TPS 001"))
        db.execute("INSERT INTO voters(record_key,data_json,tps_id,updated_at) VALUES(?,?,?,1)",
                   ("voter-1", '{"nama":"Versi lama"}', "old-tps"))
        db.execute("""INSERT INTO team_choices(record_key,owner_candidate,candidate,tps_id,actor_id,actor_name,version,updated_at)
                      VALUES(?,?,?,?,?,?,?,1)""", ("voter-1", "01", "02", "old-tps", "PTG-1", "Petugas", 1))
        db.execute("INSERT INTO tps_import_staging VALUES(?,?,?,?)",
                   ("new-batch", "new-tps", 2, "TPS 002"))
        db.execute("INSERT INTO voter_import_staging VALUES(?,?,?,?)",
                   ("new-batch", "voter-1", '{"nama":"Versi baru"}', "new-tps"))

        db.commit()
        # Before the final batch commits, live rows remain unchanged.
        self.assertEqual(db.execute("SELECT data_json,tps_id FROM voters WHERE record_key='voter-1'").fetchone(),
                         ('{"nama":"Versi lama"}', "old-tps"))
        self.assertEqual(db.execute("SELECT tps_id FROM tps_reference").fetchall(), [("old-tps",)])

        db.execute("BEGIN")
        try:
            db.execute("DELETE FROM team_choices WHERE record_key NOT IN (SELECT record_key FROM voter_import_staging WHERE batch_id=?)",
                       ("new-batch",))
            db.execute("""INSERT INTO voters(record_key,data_json,tps_id,import_batch_id,updated_at)
                          SELECT record_key,data_json,tps_id,?,unixepoch()
                          FROM voter_import_staging WHERE batch_id=?
                          ON CONFLICT(record_key) DO UPDATE SET data_json=excluded.data_json,
                          tps_id=excluded.tps_id,import_batch_id=excluded.import_batch_id,updated_at=unixepoch()""",
                       ("new-batch", "new-batch"))
            db.execute("DELETE FROM voters WHERE record_key NOT IN (SELECT record_key FROM voter_import_staging WHERE batch_id=?)",
                       ("new-batch",))
            db.execute("DELETE FROM tps_reference")
            db.execute("INSERT INTO tps_reference SELECT tps_id,tps_number,tps_label FROM tps_import_staging WHERE batch_id=?",
                       ("new-batch",))
            db.execute("""UPDATE team_choices SET tps_id=(SELECT voters.tps_id FROM voters
                          WHERE voters.record_key=team_choices.record_key)
                          WHERE EXISTS (SELECT 1 FROM voters WHERE voters.record_key=team_choices.record_key)""")
            db.commit()
        except Exception:
            db.rollback()
            raise

        self.assertEqual(db.execute("SELECT data_json,tps_id FROM voters WHERE record_key='voter-1'").fetchone(),
                         ('{"nama":"Versi baru"}', "new-tps"))
        self.assertEqual(db.execute("SELECT candidate,tps_id FROM team_choices WHERE record_key='voter-1'").fetchone(),
                         ("02", "new-tps"))
        self.assertEqual(db.execute("SELECT tps_id,tps_number FROM tps_reference").fetchall(),
                         [("new-tps", 2)])

    def test_monitor_accepts_only_replicated_summary_and_activity_tables(self):
        db = self.dbs["monitor"]
        db.execute("INSERT INTO monitor_snapshots(snapshot_id,summary_json,updated_at) VALUES(1,?,1)",
                   ('{"total_pemilih":10,"sudah_didata":2}',))
        self.assertEqual(db.execute("SELECT json_extract(summary_json,'$.sudah_didata') FROM monitor_snapshots").fetchone()[0], 2)
        with self.assertRaises(sqlite3.OperationalError):
            db.execute("SELECT * FROM voters")

    def test_identity_sessions_are_scoped_and_expiring(self):
        db = self.dbs["identity"]
        db.execute("INSERT INTO identity_accounts (petugas_id,nama,username,peran,mode,wilayah,status,updated_at) VALUES('PTG-1','Nama','user01','Tim Pemenangan','team-pemenangan','TPS 001','Aktif',1)")
        db.execute("INSERT INTO identity_sessions VALUES('hash','PTG-1','team',9999999999,NULL)")
        self.assertEqual(db.execute("SELECT app FROM identity_sessions WHERE token_hash='hash'").fetchone()[0], "team")
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("INSERT INTO identity_sessions VALUES('hash2','PTG-1','other-app',9999999999,NULL)")

    def test_username_is_unique_case_insensitively(self):
        db = self.dbs["identity"]
        db.execute("INSERT INTO identity_accounts (petugas_id,nama,username,peran,mode,wilayah,status,updated_at) VALUES('PTG-1','Nama','User01','Tim Pemenangan','team-pemenangan','TPS 001','Aktif',1)")
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("INSERT INTO identity_accounts (petugas_id,nama,username,peran,mode,wilayah,status,updated_at) VALUES('PTG-2','Nama 2','user01','Tim Pemenangan','team-pemenangan','TPS 002','Aktif',1)")

if __name__ == "__main__":
    unittest.main()
