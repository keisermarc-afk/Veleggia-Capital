import { describe, it, expect } from 'vitest';
import { validatePrep, weeklyEmas, monthlyOpen, buildAuto, suggestTier, type PrepData } from '../src';

describe('weekly prep', () => {
  it('validates and normalises Marc\'s inputs', () => {
    const v = validatePrep({ week_start: '2026-11-30', asset: 'btc', pro_trend: 'Long', supply: "65,000-64000; 70'500 to 71200", demand: '', swing_highs: '66200', swing_lows: '57000; 55000',
      setups: [{ dir: 'long', level: '57,000', tier: 'b', note: 'B-tier' }, { dir: '', level: '', tier: '', note: '' }] });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.asset).toBe('BTC');
    expect(v.data.pro_trend).toBe('long');
    expect(v.data.supply).toEqual([{ lo: 64000, hi: 65000 }, { lo: 70500, hi: 71200 }]);
    expect(v.data.swing_lows).toEqual([55000, 57000]);
    expect(v.data.setups).toEqual([{ dir: 'long', level: 57000, tier: 'B', note: 'B-tier' }]);
  });

  it('names the fields that need fixing', () => {
    const v = validatePrep({ week_start: '2026-12-01', asset: 'SPX', supply: '64000', swing_highs: 'abc', setups: [{ dir: 'up', level: 'x' }] });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.errors.map(e => e.field).sort()).toEqual(['asset', 'setups.0.dir', 'setups.0.level', 'supply', 'swing_highs', 'week_start']);
  });

  it('weekly EMA12/21 use completed Sunday closes only', () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ date: new Date(Date.UTC(2026, 4, 1) + i * 864e5).toISOString().slice(0, 10), price: 100 + i }));
    const now = new Date('2026-11-16T10:00:00Z'); // Monday: the week to Sunday 15 Nov is complete
    const w = weeklyEmas(rows, now)!;
    const sundays = rows.filter(x => new Date(x.date + 'T00:00:00Z').getUTCDay() === 0 && x.date < '2026-11-16');
    expect(w.week).toBe(sundays[sundays.length - 1].date);
    expect(w.side).toBe('above both'); // rising series closes above its EMAs
    const c = sundays.map(x => x.price); let e = c.slice(0, 12).reduce((a, b) => a + b) / 12;
    for (let i = 12; i < c.length; i++) e = c[i] * 2 / 13 + e * 11 / 13;
    expect(w.ema12).toBeCloseTo(e, 9);
  });

  it('monthly open is the open of the first UTC day of the month', () => {
    expect(monthlyOpen([{ date: '2026-11-02', open: 2 }, { date: '2026-11-01', open: 77459.59 }], new Date('2026-11-30T12:00:00Z'))).toEqual({ date: '2026-11-01', open: 77459.59 });
    expect(monthlyOpen([{ date: '2026-11-01', open: 1 }], new Date('2026-12-01T00:30:00Z'))).toBeNull();
  });

  const rules = {
    crypto_trend: [{ asset: 'BTC', day: '2026-11-29', close: 61000, state: 'Range', confirmed: 'Range', pending: '', ema12: 61500, ema21: 63000, ema50: 70000, ema200: 75000 }],
    macro_cycle: [{ asset: 'BTC', cycle: 'Uptrend weak' }],
    range_watch: [{ asset: 'BTC', range_low: 59888, mid: 71032.1, range_high: 81503, position: 0.05, zone: 'Lower third', day: '2026-11-29', close: 61000 }],
  };
  const extra = { weekly: { week: '2026-11-29', close: 61000, ema12: 68000, ema21: 71600, side: 'below both' }, monthly_open: { date: '2026-11-01', open: 77459.59 } };

  it('builds the automatic part and the pro-trend suggestion', () => {
    const au = buildAuto('BTC', rules as never, extra, '57767;57296.9;48185');
    expect(au.bias).toEqual({ weekly: 'Bearish', daily: 'Neutral' });
    expect(au.pro_trend.dir).toBe('long');
    expect(au.pro_trend.why).toMatch(/lower third.*Against the weekly bias/);
    expect(au.range?.watch).toEqual([57767, 57296.9, 48185]);
  });

  it('suggests the tier from confluences within 1%', () => {
    const au = buildAuto('BTC', rules as never, extra, '57767;57296.9;48185');
    const d: PrepData = { pro_trend: 'long', pro_trend_note: '', supply: [{ lo: 64000, hi: 65000 }], demand: [{ lo: 56500, hi: 57500 }], swing_highs: [66200], swing_lows: [57000, 55000], setups: [], notes: '' };
    const a = suggestTier({ dir: 'long', level: 57000, tier: '', note: '' }, d, au);
    // 57,767 (the 300-week SMA) is 1.3% away, outside the 1% tolerance.
    expect(a.matches).toEqual(['watch level 57,297', 'swing low 57,000', 'demand 56,500-57,500']);
    expect(a.tier).toBe('A');
    expect(suggestTier({ dir: 'short', level: 57000, tier: '', note: '' }, d, au).tier).toBe('B'); // against the pro-trend call
    expect(suggestTier({ dir: 'long', level: 55000, tier: '', note: '' }, d, au)).toEqual({ tier: 'C', matches: ['swing low 55,000'] });
    expect(suggestTier({ dir: 'long', level: 61500, tier: '', note: '' }, d, au).matches).toEqual(['daily EMA12 61,500']);
  });
});

describe('open prep slot (13 Dec 2026)', () => {
  it('needs a symbol, keeps the market, and suggests tiers from Marc\'s own zones and swings only', async () => {
    const { validatePrep, buildAuto, suggestTier } = await import('../src');
    const bad = validatePrep({ week_start: '2026-12-14', asset: 'idea', setups: [] });
    expect(bad.ok ? [] : bad.errors.map(e => e.field)).toEqual(['symbol']);
    const v = validatePrep({ week_start: '2026-12-14', asset: 'IDEA', symbol: ' sol ', market: 'crypto', demand: '118-122', swing_lows: '120.5',
      setups: [{ dir: 'long', level: '120', tier: 'B', note: 'demand retest' }] });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.data).toMatchObject({ symbol: 'SOL', market: 'Crypto' });
    const auto = buildAuto('IDEA', null, null, null);
    expect(auto.range).toBeNull();
    expect(suggestTier(v.data.setups[0], v.data, auto)).toEqual({ tier: 'B', matches: ['swing low 120.5', 'demand 118-122'] });
    // BTC prep has no symbol field.
    const btc = validatePrep({ week_start: '2026-12-14', asset: 'BTC', symbol: 'X', setups: [] });
    expect(btc.ok && btc.data.symbol).toBeFalsy();
  });
});
