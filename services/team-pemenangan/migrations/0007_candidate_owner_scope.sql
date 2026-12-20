PRAGMA foreign_keys = OFF;

ALTER TABLE team_choices RENAME TO team_choices_legacy;

CREATE TABLE team_choices (
  record_key TEXT NOT NULL REFERENCES voters(record_key) ON DELETE CASCADE,
  owner_candidate TEXT NOT NULL CHECK(owner_candidate IN ('01','02','03','04','05')),
  candidate TEXT NOT NULL CHECK(candidate IN ('01','02','03','04','05')),
  tps_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(record_key, owner_candidate)
);

INSERT INTO team_choices(record_key,owner_candidate,candidate,tps_id,actor_id,actor_name,version,updated_at)
SELECT record_key,candidate,candidate,tps_id,actor_id,actor_name,version,updated_at
FROM team_choices_legacy;

DROP TABLE team_choices_legacy;

CREATE INDEX team_choices_tps_owner ON team_choices(tps_id,owner_candidate);
CREATE INDEX team_choices_owner ON team_choices(owner_candidate);
CREATE INDEX team_choices_candidate ON team_choices(candidate);
CREATE INDEX team_choices_actor_owner ON team_choices(actor_id,owner_candidate);

PRAGMA foreign_keys = ON;
