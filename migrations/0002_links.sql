-- A standing connection between a traveller and one contact's phone
CREATE TABLE links (
  id TEXT PRIMARY KEY,            -- random, doubles as the invite link
  owner_hash TEXT NOT NULL,       -- SHA-256 of the traveller's secret
  owner_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  endpoint TEXT, p256dh TEXT, auth TEXT  -- filled in when the contact turns on alerts
);
CREATE INDEX links_owner ON links (owner_hash);
ALTER TABLE watchers ADD COLUMN link_id TEXT;
