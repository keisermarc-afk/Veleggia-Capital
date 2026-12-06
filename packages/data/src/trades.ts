// Trade journal (3 Dec 2026): the Track Record Journal moved into the app. Same fields as the journal
// artifact (framework Sections 10.3, 10.9, 10.10), plus the prep tier, so tiers can be tested against results.
import type { FieldError } from './levels';

export const MARKETS = ['Crypto', 'Index', 'Stock', 'Commodity', 'FX'] as const;
export const SETUP_TYPES = ['Range Rejection', 'Deviation', 'Swing Failure', 'Diagonal Retest', 'EMA Breakout', 'Distribution Short'] as const;
export const CONVICTIONS = ['Setup Only', 'Setup + Catalyst'] as const;
export const MACRO_CHOICES = ['Uptrend intact', 'Exhaustion warning', 'Uptrend weak'] as const;
export const PROCESSES = ['On-process', 'Off-process'] as const;

export interface Trade {
  id: string;
  opened: string; closed: string;
  market: string; asset: string; direction: 'long' | 'short'; trade_type: 'swing' | 'day';
  setup_type: string; setup: string; tier: '' | 'A' | 'B' | 'C';
  conviction: string; macro_choice: string; process: string; focus: string;
  // stop = the stop at entry: it defines 1R and is never trailed. stop_now = the current (trailed) stop, which may sit
  // in profit (below the entry for a short, above it for a long). Empty = still at the entry stop. (4 Dec 2026)
  entry: number; stop: number | null; stop_now: number | null; exit: number | null; qty: number | null; fees: number | null;
  notes: string;
  rule_state?: string; align?: string; tilt?: string; tilt_fit?: string; // tilt: ETH/BTC tilt at entry (6 Dec 2026) // tagged at entry from the app's rule snapshot (BTC, ETH, S&P, Nasdaq only)
  created?: string; updated?: string;
}

const s = (v: unknown, max = 200) => String(v ?? '').trim().replace(/\s*\n\s*/g, max > 1000 ? '\n' : ' ').slice(0, max);
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z'));
function n(v: unknown): number | null | 'bad' {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const x = Number(String(v).replace(/[\s,'’]/g, ''));
  return isFinite(x) ? x : 'bad';
}
const pick = <T extends readonly string[]>(v: unknown, opts: T) => (opts as readonly string[]).find(o => o.toLowerCase() === s(v).toLowerCase()) || '';

export function validateTrade(input: Record<string, unknown>, id: string): { ok: true; trade: Trade } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const num = (f: string, req = false) => {
    const x = n(input[f]);
    if (x === 'bad') { errors.push({ field: f, message: 'Not a number.' }); return null; }
    if (req && x === null) errors.push({ field: f, message: 'Required.' });
    if (x !== null && x < 0) { errors.push({ field: f, message: 'Cannot be negative.' }); return null; }
    return x;
  };
  const t: Trade = {
    id,
    opened: s(input.opened, 10), closed: s(input.closed, 10),
    market: pick(input.market, MARKETS) || 'Crypto',
    asset: s(input.asset, 20).toUpperCase(),
    direction: s(input.direction).toLowerCase().startsWith('s') ? 'short' : 'long',
    trade_type: s(input.trade_type).toLowerCase().startsWith('d') ? 'day' : 'swing',
    setup_type: pick(input.setup_type, SETUP_TYPES), setup: s(input.setup, 200),
    tier: (['A', 'B', 'C'].includes(s(input.tier).toUpperCase()) ? s(input.tier).toUpperCase() : '') as Trade['tier'],
    conviction: pick(input.conviction, CONVICTIONS), macro_choice: pick(input.macro_choice, MACRO_CHOICES),
    process: pick(input.process, PROCESSES), focus: /^[1-5]$/.test(s(input.focus)) ? s(input.focus) : '',
    entry: num('entry', true) ?? 0, stop: num('stop'), stop_now: num('stop_now'), exit: num('exit'), qty: num('qty'), fees: num('fees'),
    notes: s(input.notes, 3000),
  };
  if (!isDay(t.opened)) errors.push({ field: 'opened', message: 'Pick the date you opened it.' });
  if (t.closed && !isDay(t.closed)) errors.push({ field: 'closed', message: 'Not a date.' });
  if (t.closed && isDay(t.opened) && t.closed < t.opened) errors.push({ field: 'closed', message: 'Closed is before opened.' });
  if (!t.asset) errors.push({ field: 'asset', message: 'Required.' });
  if (t.exit !== null && !t.closed) errors.push({ field: 'closed', message: 'Add the date you closed it.' });
  if (t.closed && t.exit === null) errors.push({ field: 'exit', message: 'Add the exit price.' });
  if (t.stop !== null && t.entry > 0 && (t.entry - t.stop) * (t.direction === 'short' ? -1 : 1) <= 0)
    errors.push({ field: 'stop', message: `The stop at entry must be ${t.direction === 'short' ? 'above' : 'below'} the entry for a ${t.direction}: it sets 1R. To move the stop into profit, use Current stop.` });
  if (t.stop_now !== null && t.stop === null) errors.push({ field: 'stop', message: 'Add the stop at entry too, so R can be measured.' });
  return errors.length ? { ok: false, errors } : { ok: true, trade: t };
}

/** R (against the stop at entry), % move, P&L in USD (size x price difference, minus fees), and the open risk at the
 *  current stop: USD still at risk, or, once the stop is in profit, the R and USD locked in. */
export function calcTrade(t: Pick<Trade, 'entry' | 'stop' | 'exit' | 'qty' | 'fees' | 'direction'> & { stop_now?: number | null }) {
  const dir = t.direction === 'short' ? -1 : 1;
  const closed = t.exit != null;
  const risk = t.stop != null ? (t.entry - t.stop) * dir : null;
  const r = closed && risk && risk > 0 ? ((t.exit! - t.entry) * dir) / risk : null;
  const move = closed && t.entry ? dir * (t.exit! / t.entry - 1) : null;
  const pnl = closed && t.qty != null ? dir * (t.exit! - t.entry) * t.qty - (t.fees || 0) : null;
  const cur = t.stop_now ?? t.stop;
  const riskNow = cur != null ? (t.entry - cur) * dir : null; // > 0 at risk, < 0 profit locked, 0 break-even
  const risk_usd = riskNow != null && t.qty != null ? Math.max(0, riskNow) * t.qty : null;
  const locked_r = riskNow != null && riskNow < 0 && risk && risk > 0 ? -riskNow / risk : null;
  const locked_usd = riskNow != null && riskNow < 0 && t.qty != null ? -riskNow * t.qty : null;
  return { closed, r, move, pnl, risk_usd, locked_r, locked_usd };
}

export interface Stats { n: number; withR: number; win: number | null; avg: number | null; pf: number | null; total: number; dd: number;
  sharpe: number | null; sharpeAnn: number | null; tradesPerYear: number | null }

/** Per-trade Sharpe = mean R / sample standard deviation of R (no risk-free rate: R is already a return on risk).
 *  Annualised = per-trade Sharpe x sqrt(trades per year), shown only once the trades span 90 days or more,
 *  because a few weeks of trades extrapolate to a meaningless yearly figure. */
export function sharpeOf(rs: number[], firstOpen: string, lastClose: string) {
  if (rs.length < 2) return { sharpe: null, sharpeAnn: null, tradesPerYear: null };
  const m = rs.reduce((a, b) => a + b, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / (rs.length - 1));
  const sharpe = sd > 0 ? m / sd : null;
  const days = (Date.parse(lastClose + 'T00:00:00Z') - Date.parse(firstOpen + 'T00:00:00Z')) / 864e5;
  const tradesPerYear = days >= 90 ? rs.length / (days / 365) : null;
  return { sharpe, sharpeAnn: sharpe != null && tradesPerYear != null ? sharpe * Math.sqrt(tradesPerYear) : null, tradesPerYear };
}

/** Closed-trade statistics in R, in order of close. Profit factor = gross win R / gross loss R. */
export function journalStats(trades: Trade[]): Stats {
  const closed = trades.filter(t => t.exit != null).sort((a, b) => (a.closed || a.opened).localeCompare(b.closed || b.opened));
  const withR = closed.filter(t => calcTrade(t).r != null);
  const rs = withR.map(t => calcTrade(t).r as number);
  const sh = withR.length ? sharpeOf(rs, withR.map(t => t.opened).sort()[0], withR.map(t => t.closed || t.opened).sort().slice(-1)[0]) : sharpeOf([], '', '');
  const w = rs.filter(v => v > 0), l = rs.filter(v => v < 0);
  const gw = w.reduce((a, b) => a + b, 0), gl = -l.reduce((a, b) => a + b, 0);
  let cum = 0, peak = 0, dd = 0;
  for (const r of rs) { cum += r; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); }
  return { n: closed.length, withR: rs.length, win: rs.length ? w.length / rs.length : null, avg: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null,
    pf: gl > 0 ? gw / gl : gw > 0 ? Infinity : null, total: rs.reduce((a, b) => a + b, 0), dd, ...sh };
}

/** Results by group (setup type, tier, conviction, process, asset, direction, rule alignment). */
export function groupStats(trades: Trade[], key: keyof Trade): { group: string; stats: Stats }[] {
  const by = new Map<string, Trade[]>();
  for (const t of trades.filter(x => x.exit != null)) {
    const g = String(t[key] || '') || '(none)';
    by.set(g, [...(by.get(g) || []), t]);
  }
  return [...by.entries()].map(([group, ts]) => ({ group, stats: journalStats(ts) })).sort((a, b) => b.stats.n - a.stats.n);
}

/** The app's rule market for a journal asset, if it has one (same mapping as the old journal). */
export function ruleMarket(asset: string): 'BTC' | 'ETH' | 'SPX' | 'NAS100' | null {
  const a = asset.toUpperCase().replace(/[\s\/-]/g, '');
  if (['BTC', 'BTCUSD', 'BTCUSDT', 'XBT', 'XBTUSD', 'BTCPERP'].includes(a)) return 'BTC';
  if (['ETH', 'ETHUSD', 'ETHUSDT', 'ETHPERP'].includes(a)) return 'ETH';
  if (['US500', 'SPX', 'SP500', 'ES', 'ES1!', 'MES', 'MES1!', 'GSPC', 'SPX500'].includes(a)) return 'SPX';
  if (['NAS100', 'US100', 'NDX', 'NQ', 'NQ1!', 'MNQ', 'MNQ1!', 'NASDAQ', 'NASDAQ100', 'USTEC'].includes(a)) return 'NAS100';
  return null;
}
