-- Trade journal (3 Dec 2026): the Track Record Journal moved into the app. One row per trade, the
-- trade itself as JSON (fields in packages/data/src/trades.ts), plus every save in the history.
CREATE TABLE trades (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  opened TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE trades_history (
  hid INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  saved_by TEXT NOT NULL,
  action TEXT NOT NULL DEFAULT 'save'
);
