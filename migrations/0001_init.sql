CREATE TABLE trips (
  id TEXT PRIMARY KEY,            -- random, doubles as the share link
  owner_hash TEXT NOT NULL,       -- SHA-256 of the traveller's secret
  name TEXT NOT NULL,
  dest TEXT NOT NULL,
  dest_lat REAL NOT NULL,
  dest_lon REAL NOT NULL,
  shape TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  started_at INTEGER NOT NULL,
  eta_at INTEGER NOT NULL,
  ended_at INTEGER,
  last_lat REAL, last_lon REAL, last_time INTEGER, last_seen INTEGER, last_acc REAL, battery REAL,
  trail TEXT NOT NULL DEFAULT '[]',
  warned_overdue INTEGER NOT NULL DEFAULT 0,
  warned_lost INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX trips_live ON trips (ended_at, started_at);
CREATE TABLE watchers (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  PRIMARY KEY (trip_id, endpoint)
);
CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  lat REAL NOT NULL,              -- snapped to a ~55 m grid
  lon REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | shown | removed
  created_day INTEGER NOT NULL,
  updated_day INTEGER NOT NULL
);
CREATE INDEX reports_place ON reports (lat, lon);
CREATE TABLE report_votes (
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  device_hash TEXT NOT NULL,
  PRIMARY KEY (report_id, device_hash)
);
