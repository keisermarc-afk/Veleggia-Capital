-- Daily routine (2 Dec 2026): which steps of Marc's daily routine are ticked off, per Zurich day.
CREATE TABLE daily_checks (
  day TEXT NOT NULL,
  item TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 1,
  at TEXT NOT NULL,
  PRIMARY KEY (day, item)
);
