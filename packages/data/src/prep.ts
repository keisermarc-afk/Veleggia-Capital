// Weekly prep (30 Nov 2026): Marc's pre-week checklist per market, modelled on his prep template
// without the TPO section. Two parts:
// - his own inputs (pro-trend call, supply and demand zones, swing highs and lows, setups on radar
//   with an A/B/C tier), stored per week and market;
// - the automatic part (bias from his rules, daily and weekly EMA12/21, monthly open, range
//   position), filled from the app's hourly rule check.
// The tier suggestion counts confluences, so it can later be tested against trade results.
import { normNumber, type FieldError } from './levels';

/** Markets with a prep sheet. Start with BTC and ETH (the swing build); add more later. */
export const PREP_ASSETS = ['BTC', 'ETH', 'ANT'] as const;
export type PrepAsset = (typeof PREP_ASSETS)[number];
/** Open slot (13 Dec 2026): one extra idea per week on an asset of Marc's choice, same fields, stored as "IDEA"
 *  with the asset in data.symbol. No automatic part (the app has no data for an arbitrary symbol), so its tier
 *  suggestion counts only Marc's own zones and swings. */
export const PREP_IDEA = 'IDEA';
export type PrepKey = PrepAsset | typeof PREP_IDEA;
export const IDEA_MARKETS = ['Crypto', 'Index', 'Stock', 'Commodity', 'FX'] as const;

export type Dir = 'long' | 'short';
export interface Zone { lo: number; hi: number }
export interface RadarSetup { dir: Dir; level: number; tier: '' | 'A' | 'B' | 'C'; note: string }
export interface PrepData {
  pro_trend: '' | 'long' | 'short' | 'none';
  pro_trend_note: string;
  supply: Zone[];
  demand: Zone[];
  swing_highs: number[];
  swing_lows: number[];
  setups: RadarSetup[];
  notes: string;
  symbol?: string; market?: string; // open slot only
}

const clean = (v: unknown, max = 400) => String(v ?? '').trim().replace(/\s*\n\s*/g, ' ').slice(0, max);
const isMonday = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').getUTCDay() === 1;

/** "64000; 66,200" or [64000, 66200] → numbers, ascending. */
function parseLevels(raw: unknown, field: string, errors: FieldError[]): number[] {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(/[;\n]/);
  const out: number[] = [];
  for (const p of parts.map(s => s.trim()).filter(Boolean)) {
    const n = normNumber(p);
    if (n === null || n === '' || !(Number(n) > 0)) { errors.push({ field, message: `"${p}" is not a number. Separate levels with ;` }); continue; }
    out.push(Number(n));
  }
  if (out.length > 12) errors.push({ field, message: 'At most 12 levels.' });
  return out.sort((a, b) => a - b);
}

/** "64000-65000; 70500 - 71200" or [{lo, hi}] → zones with lo < hi. */
function parseZones(raw: unknown, field: string, errors: FieldError[]): Zone[] {
  const parts: string[] = Array.isArray(raw) ? raw.map(z => typeof z === 'object' && z ? `${(z as Zone).lo}-${(z as Zone).hi}` : String(z)) : String(raw ?? '').split(/[;\n]/);
  const out: Zone[] = [];
  for (const p of parts.map(s => s.trim()).filter(Boolean)) {
    const m = p.split(/\s*(?:-|–|to)\s*/);
    const a = m.length === 2 ? normNumber(m[0]) : null, b = m.length === 2 ? normNumber(m[1]) : null;
    if (!a || !b || !(Number(a) > 0) || !(Number(b) > 0)) { errors.push({ field, message: `"${p}" is not a zone. Write it as low-high, e.g. 64000-65000` }); continue; }
    out.push({ lo: Math.min(Number(a), Number(b)), hi: Math.max(Number(a), Number(b)) });
  }
  if (out.length > 8) errors.push({ field, message: 'At most 8 zones.' });
  return out.sort((x, y) => x.lo - y.lo);
}

export function validatePrep(input: Record<string, unknown>):
  { ok: true; week_start: string; asset: PrepKey; data: PrepData } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const week_start = clean(input.week_start, 10);
  if (!isMonday(week_start)) errors.push({ field: 'week_start', message: 'Pick the Monday the week starts on.' });
  const asset = clean(input.asset, 5).toUpperCase() as PrepKey;
  if (!(PREP_ASSETS as readonly string[]).includes(asset) && asset !== PREP_IDEA) errors.push({ field: 'asset', message: 'Prep is set up for BTC, ETH, ANT and one open idea.' });
  const symbol = clean(input.symbol, 15).toUpperCase().replace(/\s+/g, '');
  const market = IDEA_MARKETS.find(m => m.toLowerCase() === clean(input.market, 12).toLowerCase()) || '';
  if (asset === PREP_IDEA && !/^[A-Z0-9!.\/-]{1,15}$/.test(symbol)) errors.push({ field: 'symbol', message: 'Type the asset, e.g. SOL, XAUUSD or NVDA.' });
  const pt = clean(input.pro_trend, 10).toLowerCase();
  if (!['', 'long', 'short', 'none'].includes(pt)) errors.push({ field: 'pro_trend', message: 'Pick long, short or none.' });
  const setupsIn = Array.isArray(input.setups) ? input.setups as Record<string, unknown>[] : [];
  const setups: RadarSetup[] = [];
  setupsIn.forEach((s, i) => {
    const level = normNumber(s.level), dir = clean(s.dir, 5).toLowerCase(), tier = clean(s.tier, 1).toUpperCase();
    if (String(s.level ?? '').trim() === '' && !clean(s.note) && !dir) return; // an empty row is skipped
    if (level === null || level === '' || !(Number(level) > 0)) errors.push({ field: `setups.${i}.level`, message: 'Level is not a number.' });
    if (dir !== 'long' && dir !== 'short') errors.push({ field: `setups.${i}.dir`, message: 'Pick long or short.' });
    if (!['', 'A', 'B', 'C'].includes(tier)) errors.push({ field: `setups.${i}.tier`, message: 'Tier is A, B or C.' });
    setups.push({ dir: dir as Dir, level: Number(level), tier: tier as RadarSetup['tier'], note: clean(s.note, 200) });
  });
  if (setups.length > 3) errors.push({ field: 'setups', message: 'At most 3 setups on radar.' });
  const data: PrepData = {
    pro_trend: pt as PrepData['pro_trend'],
    pro_trend_note: clean(input.pro_trend_note, 200),
    supply: parseZones(input.supply, 'supply', errors),
    demand: parseZones(input.demand, 'demand', errors),
    swing_highs: parseLevels(input.swing_highs, 'swing_highs', errors),
    swing_lows: parseLevels(input.swing_lows, 'swing_lows', errors),
    setups,
    notes: clean(input.notes, 600),
    ...(asset === PREP_IDEA ? { symbol, market: market || 'Crypto' } : {}),
  };
  return errors.length ? { ok: false, errors } : { ok: true, week_start, asset, data };
}

// ---------- automatic part ----------

const ema = (c: number[], n: number): number | null => {
  if (c.length < n) return null;
  let e = c.slice(0, n).reduce((a, b) => a + b, 0) / n; const k = 2 / (n + 1);
  for (let i = n; i < c.length; i++) e = c[i] * k + e * (1 - k);
  return e;
};
const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Weekly EMA12 and EMA21 on Sunday closes (crypto weeks end with the Sunday UTC close), completed
 * days only, seeded like every EMA in Marc's rules. Uses the 12/21 pair of his tested rules.
 */
export function weeklyEmas(daily: { date: string; price: number | string }[], now: Date) {
  const today = utcDay(now);
  const r = daily.filter(x => x.date < today).sort((a, b) => a.date < b.date ? -1 : 1);
  const w = r.filter(x => new Date(x.date + 'T00:00:00Z').getUTCDay() === 0).map(x => ({ date: x.date, close: Number(x.price) }));
  const c = w.map(x => x.close), last = w[w.length - 1];
  const e12 = ema(c, 12), e21 = ema(c, 21);
  if (!last || e12 == null || e21 == null) return null;
  const side = last.close > e12 && last.close > e21 ? 'above both' : last.close < e12 && last.close < e21 ? 'below both' : 'between';
  return { week: last.date, close: last.close, ema12: e12, ema21: e21, side };
}

/** Open of the first UTC day of the current month (crypto monthly open). */
export function monthlyOpen(bars: { date: string; open: number | string }[], now: Date): { date: string; open: number } | null {
  const first = utcDay(now).slice(0, 8) + '01';
  const b = bars.find(x => String(x.date).slice(0, 10) === first);
  return b && Number(b.open) > 0 ? { date: first, open: Number(b.open) } : null;
}

export interface PrepAuto {
  asset: PrepKey;
  day: string | null; close: number | null;
  daily: { state: string; confirmed: string | null; pending: string; ema12: number; ema21: number; ema50: number; ema200: number } | null;
  weekly: { week: string; close: number; ema12: number; ema21: number; side: string } | null;
  macro_cycle: string | null;
  monthly_open: { date: string; open: number } | null;
  range: { low: number; mid: number | null; high: number; position: number; zone: string; watch: number[] } | null;
  bias: { weekly: 'Bullish' | 'Bearish' | 'Neutral' | '—'; daily: 'Bullish' | 'Bearish' | 'Neutral' | '—' };
  pro_trend: { dir: 'long' | 'short' | 'none'; why: string };
}

/** Build the automatic part from the last rule snapshot and the prep extras (weekly EMAs, monthly open). */
export function buildAuto(asset: PrepKey, rules: Record<string, unknown[]> | null | undefined,
  extra: { weekly?: PrepAuto['weekly']; monthly_open?: PrepAuto['monthly_open'] } | null | undefined,
  watchLevels: string | null | undefined): PrepAuto {
  const ct = (rules?.crypto_trend as Record<string, never>[] | undefined)?.find(x => x.asset === asset) as Record<string, any> | undefined;
  const mc = (rules?.macro_cycle as Record<string, never>[] | undefined)?.find(x => x.asset === asset) as Record<string, any> | undefined;
  // Range markets outside the dashboard calcs (INJ, ANT) come from range_watch_extra (13 Dec 2026).
  const rw = ((rules?.range_watch as Record<string, never>[] | undefined)?.find(x => x.asset === asset)
    ?? (rules?.range_watch_extra as Record<string, never>[] | undefined)?.find(x => x.asset === asset)) as Record<string, any> | undefined;
  const weekly = extra?.weekly ?? null;
  const dailyBias = !ct?.confirmed ? '—' : ct.confirmed === 'Bullish' ? 'Bullish' : ct.confirmed === 'Bearish' ? 'Bearish' : 'Neutral';
  const weeklyBias = !weekly ? '—' : weekly.side === 'above both' ? 'Bullish' : weekly.side === 'below both' ? 'Bearish' : 'Neutral';
  const range = rw ? { low: rw.range_low, mid: rw.mid, high: rw.range_high, position: rw.position, zone: rw.zone,
    watch: String(watchLevels || '').split(';').map(Number).filter(n => n > 0) } : null;
  // Pro-trend suggestion from where price sits in Marc's range (range mode), with the biases as context.
  let pro: PrepAuto['pro_trend'] = { dir: 'none', why: asset === PREP_IDEA ? 'No automatic data for this asset: the tier suggestion counts only your zones and swings.' : 'No range levels yet.' };
  if (range) {
    const p = range.position;
    if (p < 0) pro = { dir: 'none', why: 'Below the range: longs only after a reclaim of the range low.' };
    else if (p > 1) pro = { dir: 'none', why: 'Above the range: shorts only after a failed breakout back into the range.' };
    else if (p <= 1 / 3) pro = { dir: 'long', why: 'Price is in the lower third of the range, so longs are the priority.' };
    else if (p >= 2 / 3) pro = { dir: 'short', why: 'Price is in the upper third of the range, so shorts are the priority.' };
    else pro = { dir: 'none', why: 'Price is mid-range: wait for the edges.' };
    const against = (pro.dir === 'long' && weeklyBias === 'Bearish') || (pro.dir === 'short' && weeklyBias === 'Bullish');
    if (against) pro.why += ` Against the weekly bias (${weeklyBias.toLowerCase()}), so counter-trend: Setup Only.`;
  }
  return {
    asset, day: ct?.day ?? rw?.day ?? null, close: ct?.close ?? rw?.close ?? null,
    daily: ct ? { state: ct.state, confirmed: ct.confirmed, pending: ct.pending, ema12: ct.ema12, ema21: ct.ema21, ema50: ct.ema50, ema200: ct.ema200 } : null,
    weekly, macro_cycle: mc?.cycle ?? null, monthly_open: extra?.monthly_open ?? null, range,
    bias: { weekly: weeklyBias, daily: dailyBias }, pro_trend: pro,
  };
}

/** Within 1% of a setup level counts as confluence. */
export const CONFLUENCE_TOLERANCE = 0.01;

/**
 * Tier suggestion for a setup on radar: count the other mapped items within 1% of its level
 * (or a zone containing it). A = 3 or more and in the pro-trend direction; B = 2 or more
 * (or 3+ against the pro-trend direction); C = otherwise. Marc's own tier always wins; the
 * suggestion is stored next to it so the two can be compared with results later.
 */
export function suggestTier(s: RadarSetup, data: PrepData, auto: PrepAuto): { tier: 'A' | 'B' | 'C'; matches: string[] } {
  const L = s.level, near = (x: number | null | undefined) => x != null && x > 0 && Math.abs(x - L) / L <= CONFLUENCE_TOLERANCE;
  const m: string[] = [];
  const f = (x: number) => x >= 1000 ? Math.round(x).toLocaleString('en-US') : String(+x.toFixed(3));
  if (auto.range) {
    if (near(auto.range.low)) m.push(`range low ${f(auto.range.low)}`);
    if (near(auto.range.mid)) m.push(`range mid ${f(auto.range.mid as number)}`);
    if (near(auto.range.high)) m.push(`range high ${f(auto.range.high)}`);
    auto.range.watch.filter(near).forEach(w => m.push(`watch level ${f(w)}`));
  }
  data.swing_lows.filter(near).forEach(x => m.push(`swing low ${f(x)}`));
  data.swing_highs.filter(near).forEach(x => m.push(`swing high ${f(x)}`));
  const inZone = (z: Zone) => (L >= z.lo && L <= z.hi) || near(z.lo) || near(z.hi);
  data.demand.filter(inZone).forEach(z => m.push(`demand ${f(z.lo)}-${f(z.hi)}`));
  data.supply.filter(inZone).forEach(z => m.push(`supply ${f(z.lo)}-${f(z.hi)}`));
  if (auto.monthly_open && near(auto.monthly_open.open)) m.push(`monthly open ${f(auto.monthly_open.open)}`);
  if (auto.daily) for (const [k, v] of [['daily EMA12', auto.daily.ema12], ['daily EMA21', auto.daily.ema21], ['daily EMA50', auto.daily.ema50], ['daily EMA200', auto.daily.ema200]] as const) if (near(v)) m.push(`${k} ${f(v)}`);
  if (auto.weekly) for (const [k, v] of [['weekly EMA12', auto.weekly.ema12], ['weekly EMA21', auto.weekly.ema21]] as const) if (near(v)) m.push(`${k} ${f(v)}`);
  const pro = data.pro_trend || auto.pro_trend.dir;
  const withTrend = pro === s.dir;
  const tier = m.length >= 3 && withTrend ? 'A' : m.length >= 2 ? 'B' : 'C';
  return { tier, matches: m };
}
