// Export for the dashboard sync (30 Nov 2026, cutover): the app's range levels and weekly plan as the
// dashboard's exact CSV files (the same bytes as /api/export/*.csv) plus the latest app alerts, printed
// as one JSON line between markers so Claude's scheduled task can read it from the Actions log.
// Usage: npx vite-node tools/export-csv.ts <levels.json> <plan.json> <alerts.json>
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { toCsv, sortLevels, LEVEL_COLUMNS, PLAN_COLUMNS, type LevelRow } from '../packages/data/src';

const rows = (f: string) => (JSON.parse(readFileSync(f, 'utf8'))[0]?.results ?? []) as Record<string, string>[];
const levels = toCsv(LEVEL_COLUMNS, sortLevels(rows(process.argv[2]) as LevelRow[]));
const plan = toCsv(PLAN_COLUMNS, rows(process.argv[3]).map(({ pos: _p, ...r }) => r));
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
console.log('=== EXPORT BEGIN');
console.log(JSON.stringify({
  at: new Date().toISOString(),
  range_levels_csv: levels, range_levels_sha256: sha(levels),
  weekly_plan_csv: plan, weekly_plan_sha256: sha(plan),
  alerts: rows(process.argv[4]),
}));
console.log('=== EXPORT END');
