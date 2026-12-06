-- Trendline alerts (6 Dec 2026): a line through two points (date, price); alert once on the first daily close
-- through it (break_up = close above a falling line, break_down = close below a rising line).
CREATE TABLE trendlines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  p1_date TEXT NOT NULL,
  p1 TEXT NOT NULL,
  p2_date TEXT NOT NULL,
  p2 TEXT NOT NULL,
  direction TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'watching',
  last_checked TEXT NOT NULL DEFAULT '',
  broken_on TEXT NOT NULL DEFAULT '',
  broken_close TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
