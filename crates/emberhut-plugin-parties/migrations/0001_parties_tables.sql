CREATE TABLE IF NOT EXISTS plugin_parties_presets (
    preset_id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    model TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '',
    created_at_secs INTEGER NOT NULL,
    updated_at_secs INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plugin_parties_activity (
    activity_id TEXT PRIMARY KEY NOT NULL,
    party_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at_secs INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS plugin_parties_activity_time_idx
    ON plugin_parties_activity (created_at_secs DESC);
