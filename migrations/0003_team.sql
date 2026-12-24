-- Browsers that get moderator notifications
CREATE TABLE moderators (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL);
-- Messages about the app, and crashes grouped by fingerprint
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,             -- message | crash
  text TEXT NOT NULL,
  version TEXT NOT NULL,
  browser TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  done INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  fingerprint TEXT UNIQUE
);
CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
