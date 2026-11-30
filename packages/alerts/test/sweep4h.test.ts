// The 4H sweep-and-reclaim rule, on BTC's real hourly bars of 6 Nov 2026: the 13:00-17:00 Zurich
// candle traded down to 74,788 (below the 75,000 range low) and closed at 75,746. Marc's Week 45
// plan trigger "4H sweep of 75,000 that closes back above" was met at 17:00 Zurich.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runEngine, type EngineInput } from '../src';
import { parseCsv } from '../../data/src/csv';

const DIR = join(__dirname, '..', '..', '..', 'fixtures', '2026-11-03');
const j = (f: string) => JSON.parse(readFileSync(join(DIR, f + '.json'), 'utf8'));
const btcHourly = j('hourly_btc_2026-11-06').rows;
const base: EngineInput = {
  btc_daily: j('btc_daily').rows, eth_daily: j('eth_daily').rows, spx_daily: j('spx_daily').rows, ndx_daily: j('ndx_daily').rows,
  ohlc_btc: j('ohlc_btc').rows, ohlc_eth: j('ohlc_eth').rows, ohlc_es: j('ohlc_es').rows, ohlc_qqq: j('ohlc_qqq').rows, ohlc_spx: j('ohlc_spx').rows,
  range_levels: parseCsv(readFileSync(join(DIR, 'range_levels.csv'), 'utf8')) as never,
  weekly_plan: parseCsv(readFileSync(join(DIR, 'weekly_plan.csv'), 'utf8')) as never,
};
/** Hourly bars FMP would have returned by `now` (New York timestamps = bar start; only bars that have started). */
const upTo = (now: Date) => btcHourly.filter((r: { date: string }) => Date.parse(r.date.replace(' ', 'T') + '-05:00') <= now.getTime());

describe('4H sweep and reclaim', () => {
  it('alerts the BTC sweep of 75,000 at 17:05 Zurich, not before', () => {
    const t0 = new Date('2026-11-06T13:05:00Z'), t1 = new Date('2026-11-06T15:05:00Z'), t2 = new Date('2026-11-06T16:05:00Z');
    const s0 = runEngine(null, { ...base, hourly: { BTC: upTo(t0) } }, t0).state;          // baseline
    const r1 = runEngine(s0, { ...base, hourly: { BTC: upTo(t1) } }, t1);                    // candle still open
    expect(r1.alerts.filter(a => a.type === '4H sweep')).toEqual([]);
    const r2 = runEngine(r1.state, { ...base, hourly: { BTC: upTo(t2) } }, t2);              // candle closed 16:00 UTC
    const sweep = r2.alerts.filter(a => a.type === '4H sweep');
    expect(sweep).toHaveLength(1);
    expect(sweep[0].key).toBe('BTC|sweep4h|75000|low|2026-11-06T12:00:00.000Z');
    expect(sweep[0].level).toBe('good');
    expect(sweep[0].message).toContain('4H sweep of your range low 75,000 and close back above (06 Nov 13:00–17:00 Zurich candle: low 74,788, close 75,746)');
    console.log(sweep[0].message);
    // The next run does not repeat it.
    const r3 = runEngine(r2.state, { ...base, hourly: { BTC: upTo(new Date('2026-11-06T17:05:00Z')) } }, new Date('2026-11-06T17:05:00Z'));
    expect(r3.alerts.filter(a => a.type === '4H sweep')).toEqual([]);
  });

  it('does not alert a touch that stays above the level', () => {
    const bars = [
      { date: '2026-11-06 07:00:00', open: 75100, high: 75300, low: 75035, close: 75200 },
      { date: '2026-11-06 08:00:00', open: 75200, high: 75400, low: 75100, close: 75300 },
      { date: '2026-11-06 09:00:00', open: 75300, high: 75500, low: 75200, close: 75400 },
      { date: '2026-11-06 10:00:00', open: 75400, high: 75600, low: 75300, close: 75500 },
    ];
    const t0 = new Date('2026-11-06T12:05:00Z'), t1 = new Date('2026-11-06T16:05:00Z');
    const s0 = runEngine(null, { ...base, hourly: { BTC: [] } }, t0).state;
    const r = runEngine(s0, { ...base, hourly: { BTC: bars as never } }, t1);
    expect(r.alerts.filter(a => a.type === '4H sweep')).toEqual([]);
  });

  it('alerts a failed push above the range high as a warning', () => {
    const bars = [0, 1, 2, 3].map(i => ({ date: `2026-11-06 0${7 + i}:00:00`, open: 87000, high: i === 2 ? 87600 : 87200, low: 86800, close: 87000 }));
    const t0 = new Date('2026-11-06T12:05:00Z'), t1 = new Date('2026-11-06T16:05:00Z');
    const s0 = runEngine(null, { ...base, hourly: { BTC: [] } }, t0).state;
    const r = runEngine(s0, { ...base, hourly: { BTC: bars as never } }, t1);
    const sw = r.alerts.filter(a => a.type === '4H sweep');
    expect(sw.map(a => [a.key, a.level])).toEqual([['BTC|sweep4h|87300|high|2026-11-06T12:00:00.000Z', 'warn']]);
  });
  // Hourly bars (New York time, bar start) for the 4H candles 08-12 and 12-16 UTC on 6 Nov.
  const twoCandles = (first: { h: number; l: number; c: number }, second: { h: number; l: number; c: number }) =>
    [3, 4, 5, 6, 7, 8, 9, 10].map(hh => { const k = hh < 7 ? first : second; return { date: `2026-11-06 ${String(hh).padStart(2, '0')}:00:00`, open: k.c, high: k.h, low: k.l, close: k.c }; });

  it('alerts a failed push above the range low when price is under the range (added 30 Nov 2026)', () => {
    const bars = twoCandles({ h: 74900, l: 74500, c: 74800 }, { h: 75300, l: 74700, c: 74900 });
    const t0 = new Date('2026-11-06T12:05:00Z'), t1 = new Date('2026-11-06T16:05:00Z');
    const s0 = runEngine(null, { ...base, hourly: { BTC: [] } }, t0).state;
    const r = runEngine(s0, { ...base, hourly: { BTC: bars as never } }, t1);
    const sw = r.alerts.filter(a => a.type === '4H sweep');
    expect(sw.map(a => [a.key, a.level])).toEqual([['BTC|sweep4h|75000|high|2026-11-06T12:00:00.000Z', 'warn']]);
    expect(sw[0].message).toContain('failed push above your range low 75,000');
    expect(sw[0].message).toContain('the candle before closed below it at 74,800');
  });

  it('does not call a breakdown candle from above the range low a failed push', () => {
    const bars = twoCandles({ h: 75600, l: 75200, c: 75500 }, { h: 75600, l: 74500, c: 74800 });
    const t0 = new Date('2026-11-06T12:05:00Z'), t1 = new Date('2026-11-06T16:05:00Z');
    const s0 = runEngine(null, { ...base, hourly: { BTC: [] } }, t0).state;
    const r = runEngine(s0, { ...base, hourly: { BTC: bars as never } }, t1);
    expect(r.alerts.filter(a => a.type === '4H sweep')).toEqual([]);
  });
});

describe('Index trigger level: daily close back above', () => {
  it('alerts NQ closing back above 27,220 once, not while it stays below', () => {
    const levels = (base.range_levels as never as Record<string, string>[]).map(l => l.asset === 'NDX' ? { ...l, range_low: '27220', mid: '29000', long_trigger_4h: '27220' } : l);
    const qqq = j('ohlc_qqq').rows as { date: string; close: number }[];
    // Fake a next session: QQQ well above the level x premium.
    const next = { ...qqq[0], date: '2026-11-04', open: 690, high: 700, low: 680, close: 695 };
    const prevQ = { ...qqq[0], close: 600, low: 590, high: 610, open: 605 };
    const mk = (rows: unknown[]) => ({ ...base, range_levels: levels as never, ohlc_qqq: rows as never });
    const t0 = new Date('2026-11-03T22:30:00Z'), t1 = new Date('2026-11-04T22:30:00Z');
    const s0 = runEngine(null, mk([prevQ, ...qqq.slice(1)]), t0).state;
    const r1 = runEngine(s0, mk([next, prevQ, ...qqq.slice(1)]), t1);
    const hit = r1.alerts.filter(a => a.key.startsWith('NDX|reclaim1d|27220|'));
    expect(hit).toHaveLength(1);
    expect(hit[0].message).toContain('daily close back above your 27,220 trigger level');
    const r2 = runEngine(r1.state, mk([next, prevQ, ...qqq.slice(1)]), new Date('2026-11-04T23:30:00Z'));
    expect(r2.alerts.filter(a => a.key.startsWith('NDX|reclaim1d'))).toEqual([]);
  });
});

describe('1H trigger timeframe', () => {
  it('alerts ETH two 1H closes above 2,255 when trigger_tf is 1H, and not with the default 4H', () => {
    const lv = (tf: string) => (base.range_levels as never as Record<string, string>[]).map(l => l.asset === 'ETH' ? { ...l, long_trigger_4h: '2255', trigger_tf: tf } : l);
    // NY 09:00-12:00 on 9 Nov = 14:00-17:00 UTC: closes 2240, 2258, 2262.
    const bars = [['09', 2240], ['10', 2258], ['11', 2262]].map(([h, c]) => ({ date: `2026-11-09 ${h}:00:00`, open: 2245, high: 2265, low: 2235, close: c }));
    const t0 = new Date('2026-11-09T14:05:00Z'), t1 = new Date('2026-11-09T17:05:00Z');
    const run = (tf: string) => {
      const inp = (rows: unknown[]) => ({ ...base, range_levels: lv(tf) as never, hourly: { ETH: rows as never } });
      const s0 = runEngine(null, inp([]), t0).state;
      return runEngine(s0, inp(bars), t1).alerts.filter(a => a.key.startsWith('ETH|trigger'));
    };
    const one = run('1H');
    expect(one.map(a => a.key)).toEqual(['ETH|trigger1h|2255|2|2026-11-09T16:00:00.000Z']);
    expect(one[0].message).toContain('two 1H closes above 2,255');
    expect(run('')).toEqual([]); // 4H: only one completed 4H candle, so no trigger yet
  });
});

describe('INJ range market', () => {
  it('alerts a swing failure at the INJ range low on its own bars, without touching BTC', () => {
    const levels = [...(base.range_levels as never as Record<string, string>[]),
      { asset: 'INJ', range_high: '9.409', mid: '8.176', range_low: '6.764', set_on: '2026-11-15', note: '', proxy_ratio: '', watch_levels: '6.068', long_trigger_4h: '', trigger_tf: '' }];
    const inj = [
      { date: '2026-11-14', open: 8.065, high: 8.2392, low: 6.6638, close: 6.8084, volume: 99048509 },
      { date: '2026-11-13', open: 7.4531, high: 8.3577, low: 7.1566, close: 8.0647, volume: 157838692 },
      { date: '2026-11-12', open: 7.5156, high: 7.6017, low: 7.2724, close: 7.4531, volume: 86724584 },
    ];
    const t0 = new Date('2026-11-14T00:05:00Z'), t1 = new Date('2026-11-15T00:05:00Z');
    const s0 = runEngine(null, { ...base, range_levels: levels as never, ohlc_extra: { INJ: inj.slice(1) } }, t0).state;
    const r = runEngine(s0, { ...base, range_levels: levels as never, ohlc_extra: { INJ: inj } }, t1);
    const a = r.alerts.filter(x => x.asset === 'INJ');
    expect(a.map(x => x.key)).toContain('INJ|Swing failure at range low|2026-11-14');
    expect(a.find(x => x.key === 'INJ|Swing failure at range low|2026-11-14')!.message).toContain('Close 6.808, level 6.764');
    expect(r.rules.range_watch.some(x => (x as { asset: string }).asset === 'INJ')).toBe(false);
  });

  it('alerts a break below the INJ range once, not again every day while it continues (fix 30 Nov 2026)', () => {
    const levels = [...(base.range_levels as never as Record<string, string>[]),
      { asset: 'INJ', range_high: '9.409', mid: '8.176', range_low: '6.764', set_on: '2026-11-22', note: '', proxy_ratio: '', watch_levels: '', long_trigger_4h: '', trigger_tf: '' }];
    // Real INJ daily closes (FMP): below 6.764 by more than 1% from 20 Nov.
    const inj = [
      ['2026-11-18', 7.10, 7.20, 6.95, 7.00], ['2026-11-19', 7.00, 7.05, 6.80, 6.90], ['2026-11-20', 6.90, 6.95, 6.40, 6.55],
      ['2026-11-21', 6.55, 6.60, 6.05, 6.20], ['2026-11-22', 6.20, 6.45, 6.10, 6.30], ['2026-11-23', 6.30, 6.40, 6.10, 6.25],
    ].map(([date, open, high, low, close]) => ({ date, open, high, low, close, volume: 1e8 }));
    const at = (d: string) => new Date(d + 'T00:05:00Z');
    let st = runEngine(null, { ...base, range_levels: levels as never, ohlc_extra: { INJ: inj.slice(0, 3) as never } }, at('2026-11-21')).state;
    const keys: string[] = [];
    for (const [k, day] of [[4, '2026-11-22'], [5, '2026-11-23'], [6, '2026-11-24']] as const) {
      const r = runEngine(st, { ...base, range_levels: levels as never, ohlc_extra: { INJ: inj.slice(0, k) as never } }, at(day));
      keys.push(...r.alerts.filter(x => x.asset === 'INJ' && /Broke/.test(x.key)).map(x => x.key)); st = r.state;
    }
    // The second close below (21 Nov) is the break; 22 and 23 Nov only continue it.
    expect(keys).toEqual(['INJ|Broke below the range (2 closes)|2026-11-21']);
  });

  it('INJ 4H sweeps only at the range low and high, not at its watch levels (30 Nov 2026)', () => {
    const levels = [...(base.range_levels as never as Record<string, string>[]),
      { asset: 'INJ', range_high: '9.409', mid: '8.176', range_low: '6.764', set_on: '2026-11-22', note: '', proxy_ratio: '', watch_levels: '6.35;6.11', long_trigger_4h: '', trigger_tf: '' }];
    const inj = [3, 4, 5, 6, 7, 8, 9, 10].map(hh => ({ date: `2026-11-06 ${String(hh).padStart(2, '0')}:00:00`, open: 6.8, high: 6.9, low: hh >= 7 ? 6.05 : 6.78, close: 6.8 }));
    const t0 = new Date('2026-11-06T12:05:00Z'), t1 = new Date('2026-11-06T16:05:00Z');
    const s0 = runEngine(null, { ...base, range_levels: levels as never, hourly: { INJ: [] } }, t0).state;
    const r = runEngine(s0, { ...base, range_levels: levels as never, hourly: { INJ: inj as never }, ohlc_extra: { INJ: [{ date: '2026-11-05', open: 7, high: 7.1, low: 6.9, close: 7, volume: 1 }, { date: '2026-11-04', open: 7, high: 7.1, low: 6.9, close: 7, volume: 1 }] as never } }, t1);
    const keys = r.alerts.filter(a => a.type === '4H sweep').map(a => a.key);
    expect(keys).toEqual(['INJ|sweep4h|6.764|low|2026-11-06T12:00:00.000Z']);
  });
});
