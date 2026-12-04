// BTC on-chain value levels (4 Dec 2026): realized price, long-term holder (LTH) cost basis and balanced price.
//
// Realized price and LTH realized price come straight from BGeometrics (bitcoin-data.com). Balanced price is
// worked out here, because the source has no balanced price series:
//   Transferred price = cumulative sum of (coin days destroyed x BTC price) / (circulating supply x days since genesis)
//   Balanced price    = realized price - transferred price          (David Puell's definition, as Glassnode uses it)
// With the full history (paid plan) the cumulative sum starts at the genesis block and needs nothing else.
// The free plan only serves 4 years, so the sum is anchored once: the transferred price on an anchor day is set
// from published figures (realized price minus balanced price), and every other day is rolled from it with
// BGeometrics' daily coin days destroyed and price.

export const GENESIS = '2009-01-03';

/** Anchor for the free plan: 2 Dec 2026, realized price 52,890 (MacroMicro) minus balanced price 38,223.24 (CoinGlass). */
export const ANCHOR = { day: '2026-12-02', transferred: 52890 - 38223.2368, source: 'Realized price 52,890 (MacroMicro) minus balanced price 38,223.24 (CoinGlass), 2 Dec 2026' };

export type Point = { d: string; v: number };
export type OnchainRow = {
  day: string;
  btc_close: number | null;
  realized_price: number | null;
  lth_realized_price: number | null;
  cdd: number | null;
  supply: number | null;
  cum_value_destroyed: number | null;
  transferred_price: number | null;
  balanced_price: number | null;
};

const DAY = 864e5;
export const daysSinceGenesis = (d: string) => Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(GENESIS + 'T00:00:00Z')) / DAY);
export const addDaysUtc = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

/**
 * One BGeometrics answer as points. Rows look like {"d":"2026-12-03","unixTs":...,"cdd":9.78e7}; the value sits
 * under the metric's own name and may be a number or text. Anything else (an error object, a delayed notice) gives [].
 */
export function parseSeries(json: unknown): Point[] {
  const rows = Array.isArray(json) ? json : json && typeof json === 'object' && Array.isArray((json as { data?: unknown }).data) ? (json as { data: unknown[] }).data : [];
  const out: Point[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const d = typeof o.d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.d) ? o.d : null;
    if (!d) continue;
    const key = Object.keys(o).find(k => !['d', 'unixTs', 'delayed', 'message'].includes(k));
    const v = key == null || o[key] === null || o[key] === '' ? NaN : Number(o[key]);
    if (Number.isFinite(v)) out.push({ d, v });
  }
  return out.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
}

export type Series = { price: Point[]; cdd: Point[]; supply: Point[]; realized: Point[]; lth: Point[] };

/**
 * Merge new points into the stored rows and work out the transferred and balanced price.
 * - `stored`: rows already kept (any order). New values win; a value the new answer does not have is kept.
 * - `mode`: "exact" when the series start at the genesis block (paid plan, first fill), else "anchor".
 * The cumulative sum is continued from the last stored row before the first new day that has one; without one,
 * "exact" starts from zero at the first day and "anchor" sets it from ANCHOR (the anchor day must then be in range).
 */
export function computeOnchain(stored: OnchainRow[], s: Series, mode: 'exact' | 'anchor', anchor = ANCHOR): { rows: OnchainRow[]; changed: string[]; error?: string } {
  const byDay = new Map<string, OnchainRow>();
  for (const r of stored) byDay.set(r.day, { ...r });
  const blank = (day: string): OnchainRow => ({ day, btc_close: null, realized_price: null, lth_realized_price: null, cdd: null, supply: null, cum_value_destroyed: null, transferred_price: null, balanced_price: null });
  const put = (pts: Point[], f: keyof OnchainRow) => { for (const p of pts) { const r = byDay.get(p.d) ?? blank(p.d); (r as Record<string, unknown>)[f] = p.v; byDay.set(p.d, r); } };
  put(s.price, 'btc_close'); put(s.cdd, 'cdd'); put(s.supply, 'supply'); put(s.realized, 'realized_price'); put(s.lth, 'lth_realized_price');
  const days = [...byDay.keys()].sort();
  const firstNew = [s.price, s.cdd, s.supply].map(p => p[0]?.d).filter(Boolean).sort()[0];
  const changed = new Set<string>([...s.price, ...s.cdd, ...s.supply, ...s.realized, ...s.lth].map(p => p.d));
  let error: string | undefined;
  if (firstNew) {
    const iFirst = days.indexOf(firstNew);
    // The last stored row before the new range with a cumulative sum.
    let base = -1;
    for (let i = iFirst - 1; i >= 0; i--) if (byDay.get(days[i])!.cum_value_destroyed != null) { base = i; break; }
    const step = (r: OnchainRow) => (r.cdd != null && r.btc_close != null ? r.cdd * r.btc_close : null);
    if (base >= 0 || mode === 'exact') {
      let cum = base >= 0 ? byDay.get(days[base])!.cum_value_destroyed! : 0;
      let gap = false;
      for (let i = base >= 0 ? base + 1 : iFirst; i < days.length; i++) {
        const r = byDay.get(days[i])!, v = step(r);
        // A gap: this day and every later one stay open until the gap fills on a later run.
        if (gap || v == null) { gap = true; if (r.cum_value_destroyed != null) changed.add(r.day); r.cum_value_destroyed = null; continue; }
        cum += v; r.cum_value_destroyed = cum; changed.add(r.day);
      }
    } else {
      const a = byDay.get(anchor.day);
      if (!a || a.supply == null) error = `Anchor day ${anchor.day} is not in the data yet.`;
      else {
        const ia = days.indexOf(anchor.day);
        a.cum_value_destroyed = anchor.transferred * a.supply * daysSinceGenesis(anchor.day); changed.add(a.day);
        let cum = a.cum_value_destroyed;
        for (let i = ia + 1; i < days.length; i++) { const r = byDay.get(days[i])!, v = step(r); if (v == null) { r.cum_value_destroyed = null; break; } cum += v; r.cum_value_destroyed = cum; changed.add(r.day); }
        cum = a.cum_value_destroyed;
        for (let i = ia - 1; i >= 0; i--) { const next = byDay.get(days[i + 1])!, v = step(next); if (v == null) break; cum -= v; byDay.get(days[i])!.cum_value_destroyed = cum; changed.add(days[i]); }
      }
    }
  }
  for (const d of days) {
    const r = byDay.get(d)!;
    const tp = r.cum_value_destroyed != null && r.supply ? r.cum_value_destroyed / (r.supply * daysSinceGenesis(d)) : null;
    const bp = tp != null && r.realized_price != null ? r.realized_price - tp : null;
    if (tp !== r.transferred_price || bp !== r.balanced_price) changed.add(d);
    r.transferred_price = tp; r.balanced_price = bp;
  }
  return { rows: days.map(d => byDay.get(d)!), changed: [...changed].sort(), error };
}

/** The newest value of each level with its own date (the free plan's realized prices run about a week behind). */
export function latestLevels(rows: OnchainRow[]) {
  const last = (f: keyof OnchainRow) => { for (let i = rows.length - 1; i >= 0; i--) { const v = rows[i][f]; if (typeof v === 'number') return { day: rows[i].day, value: v }; } return null; };
  return {
    realized_price: last('realized_price'), lth_realized_price: last('lth_realized_price'), balanced_price: last('balanced_price'),
    transferred_price: last('transferred_price'), btc_close: last('btc_close'),
  };
}

export const ONCHAIN_COLUMNS = ['day', 'btc_close', 'realized_price', 'lth_realized_price', 'balanced_price', 'transferred_price', 'cdd', 'supply'] as const;

/** The dashboard's onchain_levels.csv: oldest first, prices in dollars with 2 decimals, blank where a value is missing. */
export function onchainCsvRows(rows: Partial<Record<string, unknown>>[]): Record<string, string>[] {
  const f = (v: unknown, dp: number) => v == null || v === '' || !Number.isFinite(Number(v)) ? '' : Number(v).toFixed(dp);
  return rows.map(r => ({
    day: String(r.day ?? ''), btc_close: f(r.btc_close, 2), realized_price: f(r.realized_price, 2), lth_realized_price: f(r.lth_realized_price, 2),
    balanced_price: f(r.balanced_price, 2), transferred_price: f(r.transferred_price, 2), cdd: f(r.cdd, 0), supply: f(r.supply, 2),
  })).sort((a, b) => a.day < b.day ? -1 : 1);
}
