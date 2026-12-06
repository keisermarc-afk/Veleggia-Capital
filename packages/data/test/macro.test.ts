import { describe, it, expect } from 'vitest';
import { validateMacro, macroPosition, macroLadder, type MacroRow } from '../src';

const btc = { asset: 'btc', timeframe: '1m', range_high: "123'541.46", mid: '67043.05', range_low: '17602.87', levels: '150356.28;136110.96;107123.04;93462.99;80469.41;55021.57;42337.3;30829.92;15489.03', note: '' };

describe('macro ranges', () => {
  it('validates, normalises and sorts levels highest first', () => {
    const v = validateMacro(btc, '2026-12-06');
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.row).toMatchObject({ asset: 'BTC', timeframe: '1M', range_high: '123541.46', levels: '150356.28;136110.96;107123.04;93462.99;80469.41;55021.57;42337.3;30829.92;15489.03' });
    expect(macroLadder(v.row).map(l => l.kind)).toEqual(['level', 'level', 'high', 'level', 'level', 'level', 'mid', 'level', 'level', 'level', 'low', 'level']);
  });
  it('refuses a mid outside the range and a bad timeframe', () => {
    const v = validateMacro({ ...btc, mid: '130000', timeframe: '4H' }, '2026-12-06');
    expect(v.ok ? [] : v.errors.map(e => e.field).sort()).toEqual(['mid', 'timeframe']);
  });
  it('keeps set_on when only the note changes', () => {
    const prev = { ...(validateMacro(btc, '2026-12-01') as { row: MacroRow }).row };
    expect((validateMacro({ ...btc, note: 'x' }, '2026-12-06', prev) as { row: MacroRow }).row.set_on).toBe('2026-12-01');
    expect((validateMacro({ ...btc, mid: '67000' }, '2026-12-06', prev) as { row: MacroRow }).row.set_on).toBe('2026-12-06');
  });
  it('position: BTC at 46,860 is in the lower half, between 42,337 and 55,022', () => {
    const r = (validateMacro(btc, '2026-12-06') as { row: MacroRow }).row;
    const p = macroPosition(46860.14, r);
    expect(p.pct).toBeCloseTo((46860.14 - 17602.87) / (123541.46 - 17602.87), 10);
    expect(p.where).toBe('lower half');
    expect([p.below?.price, p.above?.price]).toEqual([42337.3, 55021.57]);
    expect(macroPosition(16000, r).where).toBe('below the range');
    expect(macroPosition(14000, r).below).toBeNull();
  });
});
