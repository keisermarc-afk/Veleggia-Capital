// Export for the dashboard sync (30 Nov 2026, cutover): the app's range levels and weekly plan as the
// dashboard's exact CSV files (the same bytes as /api/export/*.csv) plus the latest app alerts, printed
// as one JSON line between markers so Claude's scheduled task can read it from the Actions log.
// Usage: npx vite-node tools/export-csv.ts <levels.json> <plan.json> <alerts.json> [onchain.json]
// onchain.json (4 Dec 2026): the BTC on-chain levels, printed as the dashboard's onchain_levels.csv (last 400 days).
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { toCsv, sortLevels, onchainCsvRows, LEVEL_COLUMNS, PLAN_COLUMNS, ONCHAIN_COLUMNS, type LevelRow } from '../packages/data/src';

const rows = (f: string) => (JSON.parse(readFileSync(f, 'utf8'))[0]?.results ?? []) as Record<string, string>[];
// ANT (13 Dec 2026) lives in the app only: the dashboard's range calc knows BTC, ETH, SPX, NDX and INJ.
const levels = toCsv(LEVEL_COLUMNS, sortLevels((rows(process.argv[2]) as LevelRow[]).filter(r => r.asset !== 'ANT')));
const plan = toCsv(PLAN_COLUMNS, rows(process.argv[3]).map(({ pos: _p, ...r }) => r));
const onchain = process.argv[5] ? toCsv(ONCHAIN_COLUMNS, onchainCsvRows(rows(process.argv[5]))) : null;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
console.log('=== EXPORT BEGIN');
console.log(JSON.stringify({
  at: new Date().toISOString(),
  range_levels_csv: levels, range_levels_sha256: sha(levels),
  weekly_plan_csv: plan, weekly_plan_sha256: sha(plan),
  alerts: rows(process.argv[4]),
  ...(onchain ? { onchain_levels_csv: onchain, onchain_levels_sha256: sha(onchain) } : {}),
}));
console.log('=== EXPORT END');
