import { describe, it, expect } from 'vitest';
import { validateTrade, calcTrade, journalStats, groupStats, ruleMarket, sharpeOf, type Trade } from '../src';

const base = { opened: '2026-12-03', market: 'Commodity', asset: 'xauusd', direction: 'long', entry: '4,210', stop: '4150', qty: '2' };

describe('trade journal', () => {
  it('validates and normalises a trade', () => {
    const v = validateTrade({ ...base, setup_type: 'swing failure', tier: 'b', process: 'on-process', focus: '4' }, 't-1');
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.trade).toMatchObject({ id: 't-1', asset: 'XAUUSD', entry: 4210, stop: 4150, qty: 2, exit: null, setup_type: 'Swing Failure', tier: 'B', process: 'On-process', focus: '4' });
  });

  it('refuses a stop on the wrong side, an exit without a close date, and a close before the open', () => {
    const fields = (x: Record<string, unknown>) => { const v = validateTrade({ ...base, ...x }, 't'); return v.ok ? [] : v.errors.map(e => e.field); };
    expect(fields({ stop: '4300' })).toEqual(['stop']);
    expect(fields({ direction: 'short', stop: '4150' })).toEqual(['stop']);
    expect(fields({ exit: '4300' })).toEqual(['closed']);
    expect(fields({ closed: '2026-12-01', exit: '4300' })).toEqual(['closed']);
    expect(fields({ entry: '' })).toEqual(['entry']);
  });

  it('computes R, move, P&L and risk in USD', () => {
    const c = calcTrade({ direction: 'long', entry: 100, stop: 95, exit: 110, qty: 10, fees: 2 });
    expect(c.r).toBeCloseTo(2, 10);
    expect(c.move).toBeCloseTo(0.1, 10);
    expect(c.pnl).toBeCloseTo(98, 10);
    expect(c.risk_usd).toBeCloseTo(50, 10);
    const s = calcTrade({ direction: 'short', entry: 100, stop: 104, exit: 98, qty: null, fees: null });
    expect(s.r).toBeCloseTo(0.5, 10);
    expect(s.pnl).toBeNull();
    // The cocoa trade from the old journal: 5 USD a point, stop 188.5 points away = 942.50 USD at risk.
    expect(calcTrade({ direction: 'long', entry: 5192, stop: 5003.5, exit: null, qty: 5, fees: null }).risk_usd).toBeCloseTo(942.5, 10);
  });

  it('a trailed stop in profit: allowed, R still measured from the stop at entry, open risk 0 and profit locked', () => {
    const v = validateTrade({ ...base, direction: 'short', entry: '100', stop: '105', stop_now: '96', qty: '10' }, 's1');
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const open = calcTrade(v.trade);
    expect(open.risk_usd).toBe(0);
    expect(open.locked_r).toBeCloseTo(0.8, 10);   // 4 points locked / 5 points of initial risk
    expect(open.locked_usd).toBeCloseTo(40, 10);
    expect(calcTrade({ ...v.trade, exit: 96 }).r).toBeCloseTo(0.8, 10); // stopped out at the trailed stop = +0.8R
    // Long with the stop moved to break-even: nothing at risk, nothing locked.
    const be = calcTrade({ direction: 'long', entry: 100, stop: 95, stop_now: 100, exit: null, qty: 1, fees: null });
    expect([be.risk_usd, be.locked_r]).toEqual([0, null]);
    // Trailed but still at risk: open risk from the current stop.
    expect(calcTrade({ direction: 'short', entry: 100, stop: 105, stop_now: 102, exit: null, qty: 10, fees: null }).risk_usd).toBeCloseTo(20, 10);
    // The stop at entry itself must still be on the risk side; a current stop needs a stop at entry.
    const bad = validateTrade({ ...base, direction: 'short', entry: '100', stop: '96' }, 's2');
    expect(bad.ok ? [] : bad.errors.map(e => e.field)).toEqual(['stop']);
    const noInit = validateTrade({ ...base, stop: '', stop_now: '4300' }, 's3');
    expect(noInit.ok ? [] : noInit.errors.map(e => e.field)).toEqual(['stop']);
  });

  it('statistics in R: win rate, average, profit factor, total and drawdown, in order of close', () => {
    const mk = (id: string, closed: string, exit: number): Trade => ({ ...(validateTrade({ ...base, entry: 100, stop: 90, closed, exit }, id) as { trade: Trade }).trade });
    const ts = [mk('a', '2026-12-04', 120), mk('b', '2026-12-05', 90), mk('c', '2026-12-06', 90), mk('d', '2026-12-07', 130)]; // +2, -1, -1, +3
    const s = journalStats(ts);
    expect(s).toMatchObject({ n: 4, withR: 4, win: 0.5, total: 3, dd: -2 });
    expect(s.avg).toBeCloseTo(0.75, 10);
    expect(s.pf).toBeCloseTo(2.5, 10);
    const g = groupStats(ts.map((t, i) => ({ ...t, tier: i < 2 ? 'A' : 'B' })), 'tier');
    expect(g.map(x => [x.group, x.stats.total])).toEqual([['A', 1], ['B', 2]]);
  });

  it('Sharpe: mean R over sample standard deviation; annualised only after 90 days', () => {
    // R = +2, -1, -1, +3: mean 0.75, sample sd = sqrt(((1.25)^2 + 2(1.75)^2 + (2.25)^2) / 3) = 2.0616
    expect(sharpeOf([2, -1, -1, 3], '2026-01-01', '2026-01-20').sharpe).toBeCloseTo(0.75 / 2.0616, 3);
    expect(sharpeOf([2, -1, -1, 3], '2026-01-01', '2026-01-20').sharpeAnn).toBeNull();
    const y = sharpeOf([2, -1, -1, 3], '2026-01-01', '2027-01-01'); // 4 trades in 365 days: x sqrt(4)
    expect(y.tradesPerYear).toBeCloseTo(4, 10);
    expect(y.sharpeAnn).toBeCloseTo(2 * 0.75 / 2.0616, 3);
    expect(sharpeOf([1.5], '2026-01-01', '2026-06-01').sharpe).toBeNull();
    // Marc's cocoa and palladium closes on 3 Dec 2026: +1.793R and +0.925R
    expect(sharpeOf([338 / 188.5, 42.76 / 46.24], '2026-11-23', '2026-12-03').sharpe).toBeCloseTo(2.21, 2);
  });

  it('maps journal assets to the app rule markets', () => {
    expect(ruleMarket('BTCUSDT')).toBe('BTC');
    expect(ruleMarket('MNQ1!')).toBe('NAS100');
    expect(ruleMarket('ES1!')).toBe('SPX');
    expect(ruleMarket('XAUUSD')).toBeNull();
  });
});
