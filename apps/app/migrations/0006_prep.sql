-- Weekly prep (30 Nov 2026): Marc's pre-week checklist per market (his inputs as JSON),
-- one row per week and market, with every save kept in the history.
CREATE TABLE weekly_prep (
  week_start TEXT NOT NULL,
  asset TEXT NOT NULL CHECK (asset IN ('BTC','ETH','SPX','NDX','INJ')),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (week_start, asset)
);

CREATE TABLE weekly_prep_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week_start TEXT NOT NULL,
  asset TEXT NOT NULL,
  data TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  saved_by TEXT NOT NULL
);
