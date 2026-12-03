-- 3 Dec 2026: Marc closed both MT5 trades. Cocoa (CC1!) at 5,530, palladium (PA1!) at 910. Fees and swap not given.
UPDATE trades SET data = json_set(data, '$.closed', '2026-12-03', '$.exit', 5530, '$.updated', '2026-12-03T10:25:00Z'), updated_at = '2026-12-03T10:25:00Z' WHERE id = 'mt5-cc-20261125';
UPDATE trades SET data = json_set(data, '$.closed', '2026-12-03', '$.exit', 910, '$.updated', '2026-12-03T10:25:00Z'), updated_at = '2026-12-03T10:25:00Z' WHERE id = 'mt5-pa-20261125';
INSERT INTO trades_history (id, data, saved_at, saved_by, action) SELECT id, data, '2026-12-03T10:25:00Z', 'claude (for Marc)', 'close' FROM trades WHERE id IN ('mt5-cc-20261125', 'mt5-pa-20261125');
