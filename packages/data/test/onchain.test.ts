import { describe, it, expect } from 'vitest';
import { parseSeries, computeOnchain, latestLevels, daysSinceGenesis, ANCHOR, type OnchainRow } from '../src/onchain';

// Real answers from bitcoin-data.com (probe run, 4 Dec 2026), trimmed.
const cdd = [{ d: '2026-11-30', unixTs: 1795996800, cdd: 1.48930957e7 }, { d: '2026-12-01', unixTs: 1796083200, cdd: 2.36705211e7 }, { d: '2026-12-02', unixTs: 1796169600, cdd: 3.200944456e7 }, { d: '2026-12-03', unixTs: 1796256000, cdd: 9.782549694e7 }];
const price = [{ d: '2026-11-30', unixTs: '1795996800', btcPrice: '59584.4169920164' }, { d: '2026-12-01', unixTs: '1796083200', btcPrice: '59596.6386637873' }, { d: '2026-12-02', unixTs: '1796169600', btcPrice: '58913.2470236148' }, { d: '2026-12-03', unixTs: '1796256000', btcPrice: '52984.7371098889' }];
const supply = [{ d: '2026-11-30', unixTs: 1795996800, supplyCurrent: 2.011932297197385e7 }, { d: '2026-12-01', unixTs: 1796083200, supplyCurrent: 2.011976359601062e7 }, { d: '2026-12-02', unixTs: 1796169600, supplyCurrent: 2.012022297028674e7 }, { d: '2026-12-03', unixTs: 1796256000, supplyCurrent: 2.012064171954795e7 }];

describe('parseSeries', () => {
  it('reads numbers and numbers as text, sorted by day', () => {
    expect(parseSeries([...price].reverse()).map(p => p.d)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
    expect(parseSeries(price)[3].v).toBeCloseTo(52984.737, 2);
    expect(parseSeries(cdd)[0].v).toBe(14893095.7);
  });
  it('gives nothing for an empty answer, an error or the free plan\'s delayed notice', () => {
    expect(parseSeries([])).toEqual([]);
    expect(parseSeries({ d: '2026-11-27', realizedPrice: 52954.51, delayed: true, message: 'subscription' })).toEqual([]);
    expect(parseSeries('Too many requests')).toEqual([]);
  });
});

describe('computeOnchain, free plan (anchored)', () => {
  const s = { price: parseSeries(price), cdd: parseSeries(cdd), supply: parseSeries(supply), realized: [{ d: '2026-12-02', v: 52890 }], lth: [] };
  const { rows, error } = computeOnchain([], s, 'anchor');
  const at = (d: string) => rows.find(r => r.day === d)!;
  it('reproduces the anchor on the anchor day', () => {
    expect(error).toBeUndefined();
    expect(at('2026-12-02').transferred_price!).toBeCloseTo(ANCHOR.transferred, 6);
    expect(at('2026-12-02').balanced_price!).toBeCloseTo(38223.2368, 4);
  });
  it('rolls the cumulative sum forward and back with coin days destroyed x price', () => {
    const a = at('2026-12-02').cum_value_destroyed!;
    expect(at('2026-12-03').cum_value_destroyed! - a).toBeCloseTo(9.782549694e7 * 52984.7371098889, -3);
    expect(a - at('2026-12-01').cum_value_destroyed!).toBeCloseTo(3.200944456e7 * 58913.2470236148, -3);
    // The transferred price moves by tens of dollars a day, not thousands.
    expect(Math.abs(at('2026-12-03').transferred_price! - ANCHOR.transferred)).toBeLessThan(100);
  });
  it('has no balanced price without a realized price that day', () => {
    expect(at('2026-12-03').balanced_price).toBeNull();
  });
  it('continues from the stored rows on the next run, and a late realized price fills the balanced price', () => {
    const next = computeOnchain(rows, { price: [{ d: '2026-12-04', v: 50500 }], cdd: [{ d: '2026-12-04', v: 3e7 }], supply: [{ d: '2026-12-04', v: 20121000 }], realized: [{ d: '2026-12-03', v: 52848 }], lth: [{ d: '2026-12-03', v: 48097 }] }, 'anchor');
    const r3 = next.rows.find(r => r.day === '2026-12-03')!, r4 = next.rows.find(r => r.day === '2026-12-04')!;
    expect(r3.balanced_price!).toBeCloseTo(52848 - r3.transferred_price!, 6);
    expect(r4.cum_value_destroyed! - r3.cum_value_destroyed!).toBeCloseTo(3e7 * 50500, -3);
    expect(latestLevels(next.rows)).toMatchObject({ realized_price: { day: '2026-12-03', value: 52848 }, lth_realized_price: { day: '2026-12-03', value: 48097 }, btc_close: { day: '2026-12-04', value: 50500 } });
  });
  it('says so when the anchor day is missing', () => {
    expect(computeOnchain([], { ...s, price: s.price.slice(3), cdd: s.cdd.slice(3), supply: s.supply.slice(3) }, 'anchor').error).toMatch(/Anchor day/);
  });
});

describe('computeOnchain, full history (exact)', () => {
  it('follows the formula from the genesis block', () => {
    const days = ['2009-01-04', '2009-01-05'];
    const { rows } = computeOnchain([], { price: days.map(d => ({ d, v: 2 })), cdd: days.map(d => ({ d, v: 10 })), supply: days.map(d => ({ d, v: 100 })), realized: days.map(d => ({ d, v: 1 })), lth: [] }, 'exact');
    expect(daysSinceGenesis('2009-01-05')).toBe(2);
    expect(rows[1].transferred_price).toBeCloseTo((20 + 20) / (100 * 2), 12);
    expect(rows[1].balanced_price).toBeCloseTo(1 - 0.2, 12);
  });
  it('leaves a gap open instead of guessing', () => {
    const stored: OnchainRow[] = [];
    const { rows } = computeOnchain(stored, { price: [{ d: '2009-01-04', v: 2 }, { d: '2009-01-06', v: 2 }], cdd: [{ d: '2009-01-04', v: 1 }, { d: '2009-01-05', v: 1 }, { d: '2009-01-06', v: 1 }], supply: [], realized: [], lth: [] }, 'exact');
    expect(rows.find(r => r.day === '2009-01-05')!.cum_value_destroyed).toBeNull();
    expect(rows.find(r => r.day === '2009-01-06')!.cum_value_destroyed).toBeNull();
  });
});
