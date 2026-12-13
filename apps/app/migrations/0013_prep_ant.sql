-- 13 Dec 2026: ANT added to the weekly prep (Marc's ANT short setup). SQLite cannot change a CHECK constraint, so the table is rebuilt (as in 0005).
CREATE TABLE weekly_prep_new (
  week_start TEXT NOT NULL,
  asset TEXT NOT NULL CHECK (asset IN ('BTC','ETH','SPX','NDX','INJ','ANT')),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (week_start, asset)
);
INSERT INTO weekly_prep_new (week_start, asset, data, updated_at, updated_by) SELECT week_start, asset, data, updated_at, updated_by FROM weekly_prep;
DROP TABLE weekly_prep;
ALTER TABLE weekly_prep_new RENAME TO weekly_prep;
