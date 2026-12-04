-- BTC on-chain levels (4 Dec 2026): one row per UTC day from BGeometrics (bitcoin-data.com).
-- realized_price and lth_realized_price come from the source; transferred_price and balanced_price are worked out
-- in packages/data/src/onchain.ts. method: "anchor" (free plan, anchored on 2 Dec 2026) or "exact" (full history).
CREATE TABLE onchain_daily (
  day TEXT PRIMARY KEY,
  btc_close REAL,
  realized_price REAL,
  lth_realized_price REAL,
  cdd REAL,
  supply REAL,
  cum_value_destroyed REAL,
  transferred_price REAL,
  balanced_price REAL,
  method TEXT NOT NULL DEFAULT 'anchor',
  updated_at TEXT NOT NULL
);
