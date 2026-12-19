ALTER TABLE team_activity ADD COLUMN candidate TEXT;
UPDATE team_activity SET candidate=(SELECT candidate FROM team_choices WHERE team_choices.record_key=team_activity.record_key) WHERE candidate IS NULL;
