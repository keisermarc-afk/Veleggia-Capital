-- Macro ranges (6 Dec 2026): the high-timeframe ranges Marc keeps for macro context (monthly BTC, 3D ETH),
-- stored apart from the active trading ranges in range_levels. Context only: no alerts run on them.
CREATE TABLE macro_ranges (
  asset TEXT PRIMARY KEY,
  timeframe TEXT NOT NULL DEFAULT '1M',
  range_high TEXT NOT NULL,
  mid TEXT NOT NULL DEFAULT '',
  range_low TEXT NOT NULL,
  levels TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  set_on TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
CREATE TABLE macro_ranges_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset TEXT NOT NULL,
  data TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  saved_by TEXT NOT NULL
);
