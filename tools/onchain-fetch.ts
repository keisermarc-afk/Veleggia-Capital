// Daily BTC on-chain levels on the free plan (4 Dec 2026). BGeometrics' free limit is counted per IP address, and
// the Worker shares Cloudflare's outgoing addresses with many other sites, so the free requests are refused there
// (HTTP 429 on the first request). This script runs in GitHub Actions instead (.github/workflows/onchain.yml):
// it fetches the last two weeks, continues the stored series with the same code the app uses, and writes an SQL
// file that the workflow applies to D1. With a paid key (Worker secret BGEOMETRICS_TOKEN) the Worker fetches itself.
// Usage: vite-node tools/onchain-fetch.ts <stored.json from wrangler> <out.sql>
import { readFileSync, writeFileSync } from 'node:fs';
import { computeOnchain, addDaysUtc, ANCHOR, parseSeries, type OnchainRow, type Series } from '../packages/data/src';

const BASE = 'https://bitcoin-data.com/v1';
const METRICS = { price: 'btc-price', cdd: 'cdd', supply: 'supply-current', realized: 'realized-price', lth: 'lth-realized-price' } as const;
const COLS = ['day', 'btc_close', 'realized_price', 'lth_realized_price', 'cdd', 'supply', 'cum_value_destroyed', 'transferred_price', 'balanced_price'] as const;

const [storedPath, outPath] = process.argv.slice(2);
const stored = ((JSON.parse(readFileSync(storedPath, 'utf8'))[0]?.results ?? []) as OnchainRow[]).sort((a, b) => a.day.localeCompare(b.day));
const now = new Date(), at = now.toISOString(), today = at.slice(0, 10);
const from = stored.length ? addDaysUtc(today, -14) : addDaysUtc(ANCHOR.day, -14);
const sq = (v: unknown) => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'NULL') : `'${String(v).replace(/'/g, "''")}'`;
const status: Record<string, unknown> = { at, ok: false, plan: 'free', method: 'anchor', requests: 0, days_written: 0, via: 'github' };
const sql: string[] = [];
try {
  const s = {} as Series;
  for (const [k, path] of Object.entries(METRICS) as [keyof Series, string][]) {
    const res = await fetch(`${BASE}/${path}?startday=${from}&endday=${today}`, { headers: { Accept: 'application/json' } });
    status.requests = (status.requests as number) + 1;
    if (!res.ok) throw new Error(`BGeometrics ${path}: HTTP ${res.status}${res.status === 429 ? ' (free request limit reached)' : ''}.`);
    s[k] = parseSeries(await res.json().catch(() => null));
    console.log(`${path}: ${s[k].length} days, last ${s[k].at(-1)?.day ?? '-'}`);
  }
  if (!s.price.length || !s.cdd.length) throw new Error('BGeometrics sent no price or coin days destroyed data.');
  const out = computeOnchain(stored, s, 'anchor');
  if (out.error) throw new Error(out.error);
  const write = new Set(out.changed);
  for (const r of out.rows.filter(r => write.has(r.day))) {
    sql.push(`INSERT INTO onchain_daily (${COLS.join(', ')}, method, updated_at) VALUES (${COLS.map(c => sq(r[c])).join(', ')}, 'anchor', ${sq(at)}) ON CONFLICT(day) DO UPDATE SET ${COLS.slice(1).map(c => `${c} = excluded.${c}`).join(', ')}, method = excluded.method, updated_at = excluded.updated_at;`);
  }
  status.ok = true; status.days_written = write.size; status.latest_day = out.rows.at(-1)?.day;
  sql.push(`INSERT INTO app_kv (k, v, updated_at) VALUES ('onchain_method', '"anchor"', ${sq(at)}) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at;`);
  const last = out.rows.at(-1);
  console.log(`rows written: ${write.size}; latest ${last?.day}: realized ${last?.realized_price ?? '-'}, LTH ${last?.lth_realized_price ?? '-'}, balanced ${last?.balanced_price ?? '-'}`);
} catch (e) {
  status.error = (e as Error).message.slice(0, 300);
  console.error('onchain: ' + status.error);
}
sql.push(`INSERT INTO app_kv (k, v, updated_at) VALUES ('onchain_status', ${sq(JSON.stringify(status))}, ${sq(at)}) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at;`);
writeFileSync(outPath, sql.join('\n') + '\n');
if (!status.ok) process.exitCode = 1;
