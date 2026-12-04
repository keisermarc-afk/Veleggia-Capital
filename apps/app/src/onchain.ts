// Daily BTC on-chain levels (4 Dec 2026): realized price, LTH cost basis and balanced price, from BGeometrics
// (bitcoin-data.com). Runs from the hourly schedule but fetches at most once a day once the day's data is in
// (BGeometrics updates about 02:30 UTC). It never touches the rule check: a failure here is only noted.
//
// Free plan (no key): 15 requests a day, 4 years of history, realized prices about 7 days behind; the balanced
// price is anchored (see packages/data/src/onchain.ts). Paid plan: set the Worker secret BGEOMETRICS_TOKEN;
// the next run then fills the full history and works the balanced price out exactly from the genesis block.
import { computeOnchain, addDaysUtc, GENESIS, ANCHOR, parseSeries, type OnchainRow, type Series } from '../../../packages/data/src';
import { kvGet, kvSet } from './check';
import type { Env } from './env';

const BASE = 'https://bitcoin-data.com/v1';
const METRICS = { price: 'btc-price', cdd: 'cdd', supply: 'supply-current', realized: 'realized-price', lth: 'lth-realized-price' } as const;
const COLS = ['day', 'btc_close', 'realized_price', 'lth_realized_price', 'cdd', 'supply', 'cum_value_destroyed', 'transferred_price', 'balanced_price'] as const;

export type OnchainStatus = { at: string; ok: boolean; error?: string; plan: 'free' | 'paid'; method: 'anchor' | 'exact'; requests: number; days_written: number; latest_day?: string };
type Tries = { day: string; n: number };

async function fetchSeries(token: string, path: string, from: string, to: string): Promise<{ pts: ReturnType<typeof parseSeries>; status: number }> {
  const q = new URLSearchParams({ startday: from, endday: to });
  if (token) q.set('token', token);
  const res = await fetch(`${BASE}/${path}?${q}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return { pts: [], status: res.status };
  return { pts: parseSeries(await res.json().catch(() => null)), status: res.status };
}

export async function updateOnchain(env: Env, now: Date, opts: { force?: boolean } = {}): Promise<OnchainStatus | null> {
  const db = env.DB;
  const token = (env.BGEOMETRICS_TOKEN || '').trim();
  const plan = token ? 'paid' : 'free';
  const today = now.toISOString().slice(0, 10), yesterday = addDaysUtc(today, -1);
  const last = await kvGet<OnchainStatus>(db, 'onchain_status');
  const latestStored = await db.prepare('SELECT day FROM onchain_daily WHERE btc_close IS NOT NULL AND cdd IS NOT NULL ORDER BY day DESC LIMIT 1').first<{ day: string }>();
  const methodDone = await kvGet<'anchor' | 'exact'>(db, 'onchain_method');
  const exactNeeded = plan === 'paid' && methodDone !== 'exact';
  // Free plan: fetched by GitHub Actions (.github/workflows/onchain.yml), because BGeometrics counts its free
  // limit per IP address and Cloudflare's shared addresses get HTTP 429. The Worker fetches only with a key.
  if (plan === 'free' && !opts.force) return null;
  if (!opts.force) {
    if (now.getUTCHours() < 3) return null; // the source updates about 02:30 UTC
    if (!exactNeeded && latestStored && latestStored.day >= yesterday && last?.ok) return null; // today's data is in
    // Stay well inside the free limits (10 an hour, 15 a day; 5 requests a try): two tries a day, four on the paid plan.
    const tries = await kvGet<Tries>(db, 'onchain_tries');
    const n = tries?.day === today ? tries.n : 0;
    if (n >= (plan === 'paid' ? 4 : 2)) return null;
    if (last && now.getTime() - Date.parse(last.at) < 50 * 60e3) return null; // at most once an hour
    await kvSet(db, 'onchain_tries', { day: today, n: n + 1 });
  }
  const status: OnchainStatus = { at: now.toISOString(), ok: false, plan, method: plan === 'paid' || methodDone === 'exact' ? 'exact' : 'anchor', requests: 0, days_written: 0 };
  try {
    // The window: two weeks back (fills the free plan's late realized prices), or everything on the first paid run.
    const empty = !latestStored;
    const from = exactNeeded ? GENESIS : empty ? addDaysUtc(ANCHOR.day, -14) : addDaysUtc(today, -14);
    const s = {} as Series;
    for (const [k, path] of Object.entries(METRICS) as [keyof Series, string][]) {
      const r = await fetchSeries(token, path, from, today);
      status.requests++;
      if (r.status === 429) throw new Error('BGeometrics request limit reached (free plan: 15 a day). Next try later.');
      if (r.status === 401 || r.status === 403) throw new Error(`BGeometrics refused the request (HTTP ${r.status})${token ? ': check BGEOMETRICS_TOKEN' : ''}.`);
      if (r.status !== 200) throw new Error(`BGeometrics ${path}: HTTP ${r.status}.`);
      s[k] = r.pts;
    }
    if (!s.price.length || !s.cdd.length) throw new Error('BGeometrics sent no price or coin days destroyed data.');
    // A full rebuild (first paid run) starts from nothing; otherwise continue from what is stored.
    const { results: stored } = exactNeeded ? { results: [] as OnchainRow[] }
      : await db.prepare(`SELECT ${COLS.join(', ')} FROM onchain_daily ORDER BY day`).all<OnchainRow>();
    const out = computeOnchain(stored, s, status.method);
    if (out.error) throw new Error(out.error);
    const write = new Set(out.changed);
    const rows = out.rows.filter(r => write.has(r.day));
    const at = now.toISOString();
    const ins = db.prepare(`INSERT INTO onchain_daily (${COLS.join(', ')}, method, updated_at) VALUES (${COLS.map(() => '?').join(', ')}, ?, ?)
      ON CONFLICT(day) DO UPDATE SET ${COLS.slice(1).map(c => `${c} = excluded.${c}`).join(', ')}, method = excluded.method, updated_at = excluded.updated_at`);
    const stmts = [...(exactNeeded ? [db.prepare('DELETE FROM onchain_daily')] : []), ...rows.map(r => ins.bind(...COLS.map(c => r[c]), status.method, at))];
    for (let i = 0; i < stmts.length; i += 400) await db.batch(stmts.slice(i, i + 400));
    await kvSet(db, 'onchain_method', status.method);
    status.ok = true; status.days_written = rows.length; status.latest_day = out.rows[out.rows.length - 1]?.day;
  } catch (e) {
    status.error = (e as Error).message.slice(0, 300);
    console.error('onchain: ' + status.error);
  }
  await kvSet(db, 'onchain_status', status);
  return status;
}
