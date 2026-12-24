-- Daily totals only: no ids, routes, locations or times, so nothing here can be traced to a person
CREATE TABLE stats (
  day INTEGER NOT NULL,           -- days since 1970 in India time
  metric TEXT NOT NULL,           -- see shared/stats.ts
  city TEXT NOT NULL,             -- '' when it doesn't belong to one
  n INTEGER NOT NULL,
  PRIMARY KEY (day, metric, city)
) WITHOUT ROWID;
-- 1 when the trip was opened by an SOS rather than planned
ALTER TABLE trips ADD COLUMN solo INTEGER NOT NULL DEFAULT 0;
-- Carry over what is still on record from before counting began
INSERT INTO stats SELECT (created_at + 19800000) / 86400000, 'invite', '', COUNT(*) FROM links GROUP BY 1;
INSERT INTO stats SELECT (created_at + 19800000) / 86400000, 'accept', '', COUNT(*) FROM links WHERE endpoint IS NOT NULL GROUP BY 1;
INSERT INTO stats SELECT (started_at + 19800000) / 86400000, 'start', '', COUNT(*) FROM trips GROUP BY 1;
INSERT INTO stats SELECT (ended_at + 19800000) / 86400000, 'arrived', '', COUNT(*) FROM trips WHERE status = 'arrived' GROUP BY 1;
INSERT INTO stats SELECT (ended_at + 19800000) / 86400000, 'ended', '', COUNT(*) FROM trips WHERE status = 'ended' GROUP BY 1;
INSERT INTO stats SELECT created_day, 'report', '', COUNT(*) FROM reports GROUP BY 1;
INSERT INTO stats SELECT (created_at + 19800000) / 86400000, 'feedback', '', COUNT(*) FROM feedback WHERE kind = 'message' GROUP BY 1;
