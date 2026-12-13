-- 13 Dec 2026: Marc's Week 50 prep (BTC and ETH: zones, swings, pro-trend call, setups on radar) carried unchanged into Week 51 at his request ("same range, keep my set ups").
INSERT INTO weekly_prep (week_start, asset, data, updated_at, updated_by)
  SELECT '2026-12-14', asset, data, '2026-12-13T12:40:00.000Z', 'Claude (Week 50 prep carried forward at Marc''s request)'
  FROM weekly_prep WHERE week_start = '2026-12-07'
  ON CONFLICT(week_start, asset) DO NOTHING;
INSERT INTO weekly_prep_history (week_start, asset, data, saved_at, saved_by)
  SELECT week_start, asset, data, updated_at, updated_by FROM weekly_prep WHERE week_start = '2026-12-14';
