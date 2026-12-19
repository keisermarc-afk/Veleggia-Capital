import { Hono } from 'hono';
import {
  validateLevel, validatePlan, sortLevels, toCsv, LEVEL_COLUMNS, PLAN_COLUMNS, ASSETS,
  validatePrep, buildAuto, suggestTier, PREP_ASSETS, validateTrade, ruleMarket, type Trade, validateMacro, type MacroRow, validateTrendline, tiltFit, TILT_LABEL, type Tilt,
  type LevelRow, type PlanRow, type PrepData, type PrepKey, PREP_IDEA,
} from '../../../packages/data/src';
import { requireAccess, sameOrigin } from './auth';
import { runCheck, kvGet, kvSet, noteFor } from './check';
import { getVapid, sendToAll } from './push';
import { updateOnchain, type OnchainStatus } from './onchain';
import { latestLevels, onchainCsvRows, ONCHAIN_COLUMNS, type OnchainRow } from '../../../packages/data/src';
import type { Env } from './env';

type App = { Bindings: Env; Variables: { email: string } };
const app = new Hono<App>();

/** Today's date in Zurich, which is how Marc dates his levels and plans. */
const zurichToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const nowIso = () => new Date().toISOString();

app.use('/api/*', requireAccess, sameOrigin);
app.use('/api/*', async (c, next) => { await next(); c.header('Cache-Control', 'no-store'); });

app.get('/api/me', c => c.json({ email: c.get('email') }));

// ---------- Range levels ----------
async function loadLevels(db: D1Database): Promise<(LevelRow & { updated_at: string; updated_by: string })[]> {
  const { results } = await db.prepare('SELECT * FROM range_levels').all<LevelRow & { updated_at: string; updated_by: string }>();
  return sortLevels(results) as (LevelRow & { updated_at: string; updated_by: string })[];
}

app.get('/api/levels', async c => {
  // 20 Dec 2026: where price sits in each range (last daily close from the hourly rule check), for the compact Levels list.
  const snap = await kvGet<{ rules: Record<string, Record<string, unknown>[]> }>(c.env.DB, 'rules_snapshot');
  const rw = [...(snap?.rules.range_watch || []), ...(snap?.rules.range_watch_extra || [])];
  const positions = rw.map(r => ({ asset: r.asset, close: r.close, position: r.position, zone: r.zone, day: r.day }));
  return c.json({ rows: await loadLevels(c.env.DB), positions });
});

app.put('/api/levels/:asset', async c => {
  const asset = c.req.param('asset').toUpperCase();
  if (!ASSETS.includes(asset as never)) return c.json({ error: 'Unknown asset.' }, 404);
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'Send the levels as JSON.' }, 400);
  const prev = await c.env.DB.prepare('SELECT * FROM range_levels WHERE asset = ?').bind(asset).first<LevelRow>();
  const v = validateLevel({ ...body, asset }, zurichToday(), prev);
  if (!v.ok) return c.json({ error: 'Some fields need fixing.', errors: v.errors }, 422);
  const r = v.row, at = nowIso(), by = c.get('email');
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO range_levels (asset, range_high, mid, range_low, set_on, note, proxy_ratio, watch_levels, long_trigger_4h, updated_at, updated_by, trigger_tf)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
      ON CONFLICT(asset) DO UPDATE SET range_high = ?2, mid = ?3, range_low = ?4, set_on = ?5, note = ?6, proxy_ratio = ?7, watch_levels = ?8, long_trigger_4h = ?9, updated_at = ?10, updated_by = ?11, trigger_tf = ?12`)
      .bind(r.asset, r.range_high, r.mid, r.range_low, r.set_on, r.note, r.proxy_ratio, r.watch_levels, r.long_trigger_4h, at, by, r.trigger_tf),
    c.env.DB.prepare('INSERT INTO range_levels_history (asset, data, saved_at, saved_by) VALUES (?, ?, ?, ?)').bind(r.asset, JSON.stringify(r), at, by),
  ]);
  return c.json({ row: { ...r, updated_at: at, updated_by: by } });
});

app.get('/api/levels/history', async c => {
  const asset = (c.req.query('asset') || '').toUpperCase();
  const q = asset
    ? c.env.DB.prepare('SELECT id, asset, data, saved_at, saved_by FROM range_levels_history WHERE asset = ? ORDER BY id DESC LIMIT 50').bind(asset)
    : c.env.DB.prepare('SELECT id, asset, data, saved_at, saved_by FROM range_levels_history ORDER BY id DESC LIMIT 50');
  const { results } = await q.all<{ id: number; asset: string; data: string; saved_at: string; saved_by: string }>();
  return c.json({ rows: results.map(h => ({ ...h, data: JSON.parse(h.data) })) });
});

// ---------- Weekly plan ----------
async function loadPlan(db: D1Database): Promise<PlanRow[]> {
  const { results } = await db.prepare('SELECT * FROM weekly_plan ORDER BY pos').all<PlanRow & { pos: number }>();
  return results.map(({ pos: _pos, ...r }) => r as PlanRow);
}

app.get('/api/plan', async c => {
  const rows = await loadPlan(c.env.DB);
  const meta = await c.env.DB.prepare("SELECT saved_at, saved_by FROM weekly_plan_history ORDER BY id DESC LIMIT 1").first<{ saved_at: string; saved_by: string }>();
  return c.json({ rows, saved_at: meta?.saved_at ?? null, saved_by: meta?.saved_by ?? null });
});

app.put('/api/plan', async c => {
  const body = await c.req.json<{ week_start: string; written?: string; rows: Record<string, unknown>[] }>().catch(() => null);
  if (!body) return c.json({ error: 'Send the plan as JSON.' }, 400);
  const v = validatePlan(body, zurichToday());
  if (!v.ok) return c.json({ error: 'Some fields need fixing.', errors: v.errors }, 422);
  const at = nowIso(), by = c.get('email');
  const ins = c.env.DB.prepare(`INSERT INTO weekly_plan (pos, id, week, week_start, week_end, written, section, asset, market, title, "trigger", stop, target, risk_class, level, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  // One batch = one transaction: the plan is replaced completely or not at all.
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM weekly_plan'),
    ...v.rows.map((r, i) => ins.bind(i, r.id, r.week, r.week_start, r.week_end, r.written, r.section, r.asset, r.market, r.title, r.trigger, r.stop, r.target, r.risk_class, r.level, r.note)),
    c.env.DB.prepare('INSERT INTO weekly_plan_history (week, data, saved_at, saved_by) VALUES (?, ?, ?, ?)').bind(v.rows[0].week + ' (' + v.rows[0].week_start + ')', JSON.stringify(v.rows), at, by),
  ]);
  return c.json({ rows: v.rows, saved_at: at, saved_by: by });
});

app.get('/api/plan/history', async c => {
  const { results } = await c.env.DB.prepare('SELECT id, week, saved_at, saved_by, data FROM weekly_plan_history ORDER BY id DESC LIMIT 30').all<{ id: number; week: string; saved_at: string; saved_by: string; data: string }>();
  return c.json({ rows: results.map(h => ({ ...h, rows: JSON.parse(h.data).length, data: undefined })) });
});

// ---------- Weekly prep (30 Nov 2026) ----------
type PrepCtx = { rules: Record<string, unknown[]> | null; extra: Record<string, any> | null; levels: Record<string, string> };
async function prepCtx(db: D1Database): Promise<PrepCtx> {
  const snap = await kvGet<{ rules: Record<string, unknown[]> }>(db, 'rules_snapshot');
  const extra = await kvGet<Record<string, any>>(db, 'prep_extra');
  const { results } = await db.prepare('SELECT asset, watch_levels FROM range_levels').all<{ asset: string; watch_levels: string }>();
  return { rules: snap?.rules ?? null, extra, levels: Object.fromEntries(results.map(r => [r.asset, r.watch_levels])) };
}
const autoFor = (a: PrepKey, ctx: PrepCtx) => a === PREP_IDEA ? buildAuto(a, null, null, null) : buildAuto(a, ctx.rules, ctx.extra?.[a], ctx.levels[a]);
const tiersFor = (d: PrepData, a: PrepKey, ctx: PrepCtx) => { const auto = autoFor(a, ctx); return d.setups.map(s => suggestTier(s, d, auto)); };

app.get('/api/prep', async c => {
  const week = c.req.query('week') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) return c.json({ error: 'Pick the week.' }, 400);
  const db = c.env.DB, ctx = await prepCtx(db);
  const { results } = await db.prepare('SELECT * FROM weekly_prep WHERE week_start = ?').bind(week).all<{ asset: string; data: string; updated_at: string; updated_by: string }>();
  const markets = [];
  for (const a of [...PREP_ASSETS, PREP_IDEA] as PrepKey[]) {
    const row = results.find(r => r.asset === a);
    // An empty week starts from the latest earlier prep (zones and swings usually carry over); not the open slot,
    // which holds a different asset from week to week.
    const prev = row || a === PREP_IDEA ? null : await db.prepare('SELECT week_start, data FROM weekly_prep WHERE asset = ? AND week_start < ? ORDER BY week_start DESC LIMIT 1').bind(a, week).first<{ week_start: string; data: string }>();
    const data = row ? JSON.parse(row.data) as PrepData : null;
    markets.push({ asset: a, data, updated_at: row?.updated_at ?? null, previous: prev ? { week_start: prev.week_start, data: JSON.parse(prev.data) } : null,
      auto: autoFor(a, ctx), suggestions: data ? tiersFor(data, a, ctx) : [] });
  }
  const cal = await kvGet<{ at: string; events: { at: string; event: string }[] }>(db, 'calendar');
  const from = Date.parse(week + 'T00:00:00Z');
  const events = (cal?.events || []).filter(e => Date.parse(e.at) >= Math.min(from, Date.now()) - 864e5 && Date.parse(e.at) < from + 7 * 864e5);
  return c.json({ week_start: week, markets, calendar: { at: cal?.at ?? null, events }, auto_at: ctx.extra?.at ?? null });
});

app.put('/api/prep/:asset', async c => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'Send the prep as JSON.' }, 400);
  const v = validatePrep({ ...body, asset: c.req.param('asset') });
  if (!v.ok) return c.json({ error: 'Some fields need fixing.', errors: v.errors }, 422);
  const db = c.env.DB, ctx = await prepCtx(db);
  // Store the suggested tiers with the setups, so Marc's tier and the suggestion can be compared with results later.
  const sugg = tiersFor(v.data, v.asset, ctx);
  const data = { ...v.data, setups: v.data.setups.map((s, i) => ({ ...s, suggested: sugg[i].tier, confluence: sugg[i].matches })) };
  const at = nowIso(), by = c.get('email'), json = JSON.stringify(data);
  await db.batch([
    db.prepare(`INSERT INTO weekly_prep (week_start, asset, data, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT(week_start, asset) DO UPDATE SET data = ?3, updated_at = ?4, updated_by = ?5`).bind(v.week_start, v.asset, json, at, by),
    db.prepare('INSERT INTO weekly_prep_history (week_start, asset, data, saved_at, saved_by) VALUES (?, ?, ?, ?, ?)').bind(v.week_start, v.asset, json, at, by),
  ]);
  return c.json({ asset: v.asset, data, updated_at: at, suggestions: sugg });
});

// ---------- Macro ranges (6 Dec 2026) ----------
app.get('/api/macro', async c => {
  const { results } = await c.env.DB.prepare('SELECT * FROM macro_ranges ORDER BY asset').all<MacroRow & { updated_at: string; updated_by: string }>();
  const last = await kvGet<{ at: string; prices: Record<string, { date_ny: string; close: number }> }>(c.env.DB, 'last_prices');
  const order = ['BTC', 'ETH', 'ETHBTC', 'SPX', 'NDX', 'INJ'];
  const ethbtc = await kvGet(c.env.DB, 'ethbtc');
  return c.json({ rows: results.sort((a, b) => order.indexOf(a.asset) - order.indexOf(b.asset)), prices: last?.prices || {}, prices_at: last?.at || null, ethbtc });
});
app.put('/api/macro/:asset', async c => {
  const asset = c.req.param('asset').toUpperCase();
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'Send the macro range as JSON.' }, 400);
  const prev = await c.env.DB.prepare('SELECT * FROM macro_ranges WHERE asset = ?').bind(asset).first<MacroRow>();
  const v = validateMacro({ ...body, asset }, zurichToday(), prev);
  if (!v.ok) return c.json({ error: 'Some fields need fixing.', errors: v.errors }, 422);
  const r = v.row, at = nowIso(), by = c.get('email');
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO macro_ranges (asset, timeframe, range_high, mid, range_low, levels, note, set_on, updated_at, updated_by)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(asset) DO UPDATE SET timeframe = ?2, range_high = ?3, mid = ?4, range_low = ?5,
      levels = ?6, note = ?7, set_on = ?8, updated_at = ?9, updated_by = ?10`).bind(r.asset, r.timeframe, r.range_high, r.mid, r.range_low, r.levels, r.note, r.set_on, at, by),
    c.env.DB.prepare('INSERT INTO macro_ranges_history (asset, data, saved_at, saved_by) VALUES (?, ?, ?, ?)').bind(r.asset, JSON.stringify(r), at, by),
  ]);
  return c.json({ row: { ...r, updated_at: at, updated_by: by } });
});

// ---------- Trendline alerts (6 Dec 2026) ----------
app.get('/api/trendlines', async c => {
  const { results } = await c.env.DB.prepare("SELECT * FROM trendlines ORDER BY status DESC, id DESC").all();
  return c.json({ rows: results });
});
app.post('/api/trendlines', async c => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'Send the trendline as JSON.' }, 400);
  const v = validateTrendline(body);
  if (!v.ok) return c.json({ error: 'Some fields need fixing.', errors: v.errors }, 422);
  const l = v.line, at = nowIso();
  const r = await c.env.DB.prepare(`INSERT INTO trendlines (asset, label, p1_date, p1, p2_date, p2, direction, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`).bind(l.asset, l.label, l.p1_date, l.p1, l.p2_date, l.p2, l.direction, l.note, at, at).first();
  return c.json({ row: r });
});
app.delete('/api/trendlines/:id', async c => {
  await c.env.DB.prepare('DELETE FROM trendlines WHERE id = ?').bind(Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

// ---------- Trade journal (3 Dec 2026) ----------
app.get('/api/trades', async c => {
  const { results } = await c.env.DB.prepare('SELECT data FROM trades ORDER BY opened DESC').all<{ data: string }>();
  const settings = await kvGet<{ account_usd: number | null }>(c.env.DB, 'journal_settings');
  return c.json({ rows: results.map(r => JSON.parse(r.data) as Trade), account_usd: settings?.account_usd ?? null });
});
app.put('/api/trades/:id', async c => {
  const id = c.req.param('id');
  if (!/^[a-z0-9-]{4,60}$/.test(id)) return c.json({ error: 'Bad trade id.' }, 400);
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: 'Send the trade as JSON.' }, 400);
  const v = validateTrade(body, id);
  if (!v.ok) return c.json({ error: 'Some fields need fixing.', errors: v.errors }, 422);
  const db = c.env.DB, at = nowIso(), by = c.get('email');
  const prevRow = await db.prepare('SELECT data FROM trades WHERE id = ?').bind(id).first<{ data: string }>();
  const prev = prevRow ? JSON.parse(prevRow.data) as Trade : null;
  const t: Trade = { ...v.trade, created: prev?.created || at, updated: at };
  // Rule tag at entry (BTC, ETH, S&P, Nasdaq): the app's rule state from the hourly check, only for a trade opened
  // in the last 3 days (an older one would get today's state, which is not the state at entry).
  const changed = !prev || prev.opened !== t.opened || prev.asset !== t.asset || prev.direction !== t.direction;
  if (!changed) { t.rule_state = prev!.rule_state; t.align = prev!.align; t.tilt = prev!.tilt; t.tilt_fit = prev!.tilt_fit; }
  else {
    const m = ruleMarket(t.asset);
    const fresh = Date.parse(t.opened + 'T00:00:00Z') >= Date.now() - 3 * 864e5;
    if (!m) { t.rule_state = ''; t.align = 'No rule market'; }
    else if (!fresh) { t.rule_state = ''; t.align = 'Not tagged (older trade)'; }
    else {
      const snap = await kvGet<{ rules: Record<string, Record<string, unknown>[]> }>(db, 'rules_snapshot');
      const row = m === 'BTC' || m === 'ETH' ? snap?.rules.crypto_trend?.find(x => x.asset === m) : snap?.rules.equity_health?.find(x => x.ticker === m);
      const st = String((m === 'BTC' || m === 'ETH' ? row?.confirmed : row?.state) || '');
      const good = st === 'Bullish' || st === 'Healthy', bad = st === 'Bearish' || st === 'Below EMA200', lg = t.direction === 'long';
      t.rule_state = st;
      t.align = !st ? 'Not tagged' : (lg && good) || (!lg && bad) ? 'With rule' : (lg && bad) || (!lg && good) ? 'Against rule' : 'No clear signal';
      // ETH/BTC tilt at entry (6 Dec 2026), BTC and ETH only.
      if (m === 'BTC' || m === 'ETH') {
        const eb = await kvGet<{ tilt: Tilt }>(db, 'ethbtc');
        t.tilt = eb ? TILT_LABEL[eb.tilt] : ''; t.tilt_fit = eb ? tiltFit(m, t.direction, eb.tilt) : '';
      }
    }
  }
  const json = JSON.stringify(t);
  await db.batch([
    db.prepare(`INSERT INTO trades (id, data, opened, updated_at) VALUES (?1, ?2, ?3, ?4)
      ON CONFLICT(id) DO UPDATE SET data = ?2, opened = ?3, updated_at = ?4`).bind(id, json, t.opened, at),
    db.prepare('INSERT INTO trades_history (id, data, saved_at, saved_by) VALUES (?, ?, ?, ?)').bind(id, json, at, by),
  ]);
  return c.json({ trade: t });
});
app.delete('/api/trades/:id', async c => {
  const id = c.req.param('id'), db = c.env.DB;
  const row = await db.prepare('SELECT data FROM trades WHERE id = ?').bind(id).first<{ data: string }>();
  if (!row) return c.json({ error: 'Not found.' }, 404);
  await db.batch([
    db.prepare("INSERT INTO trades_history (id, data, saved_at, saved_by, action) VALUES (?, ?, ?, ?, 'delete')").bind(id, row.data, nowIso(), c.get('email')),
    db.prepare('DELETE FROM trades WHERE id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});
app.put('/api/journal/settings', async c => {
  const b = await c.req.json<{ account_usd?: unknown }>().catch(() => null);
  const v = b?.account_usd === '' || b?.account_usd == null ? null : Number(String(b.account_usd).replace(/[\s,']/g, ''));
  if (v !== null && !(v > 0)) return c.json({ error: 'Account size must be a positive number.' }, 422);
  await kvSet(c.env.DB, 'journal_settings', { account_usd: v });
  return c.json({ account_usd: v });
});
app.get('/api/export/trades.csv', async c => {
  const { results } = await c.env.DB.prepare('SELECT data FROM trades ORDER BY opened').all<{ data: string }>();
  const cols = ['id', 'opened', 'closed', 'market', 'asset', 'direction', 'trade_type', 'setup_type', 'setup', 'tier', 'conviction', 'macro_choice', 'process', 'focus', 'entry', 'stop', 'stop_now', 'exit', 'qty', 'fees', 'rule_state', 'align', 'tilt', 'tilt_fit', 'notes'];
  return csvResponse(toCsv(cols, results.map(r => JSON.parse(r.data))), 'trades.csv');
});

// ---------- Daily routine (2 Dec 2026) ----------
const DAILY_ITEM = /^[a-z0-9_-]{1,40}$/;
app.get('/api/daily', async c => {
  const day = c.req.query('day') || zurichToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return c.json({ error: 'Pick the day.' }, 400);
  const { results } = await c.env.DB.prepare('SELECT item FROM daily_checks WHERE day = ? AND done = 1').bind(day).all<{ item: string }>();
  const cal = await kvGet<{ at: string; events: { at: string; event: string }[] }>(c.env.DB, 'calendar');
  // The day's high-impact US events, in Zurich time (the routine says: no new entries in the hour around them).
  const zDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date(iso));
  const events = (cal?.events || []).filter(e => zDay(e.at) === day);
  return c.json({ day, done: results.map(r => r.item), events, calendar_at: cal?.at ?? null });
});
app.put('/api/daily', async c => {
  const b = await c.req.json<{ day?: string; item?: string; done?: boolean }>().catch(() => null);
  if (!b || !/^\d{4}-\d{2}-\d{2}$/.test(b.day || '') || !DAILY_ITEM.test(b.item || '')) return c.json({ error: 'Send day, item and done.' }, 400);
  if (b.done) await c.env.DB.prepare('INSERT INTO daily_checks (day, item, done, at) VALUES (?1, ?2, 1, ?3) ON CONFLICT(day, item) DO UPDATE SET done = 1, at = ?3').bind(b.day, b.item, nowIso()).run();
  else await c.env.DB.prepare('DELETE FROM daily_checks WHERE day = ? AND item = ?').bind(b.day, b.item).run();
  return c.json({ ok: true });
});

// ---------- BTC on-chain levels (4 Dec 2026) ----------
app.get('/api/onchain', async c => {
  const db = c.env.DB;
  const { results } = await db.prepare('SELECT * FROM (SELECT * FROM onchain_daily ORDER BY day DESC LIMIT 400) ORDER BY day').all<OnchainRow & { method: string }>();
  const btc = await kvGet<{ date_ny: string; close: number }>(db, 'btc_last');
  const status = await kvGet<OnchainStatus>(db, 'onchain_status');
  return c.json({ latest: latestLevels(results), btc_last: btc, status, method: results[results.length - 1]?.method ?? null,
    rows: results.slice(-120).map(r => ({ day: r.day, btc_close: r.btc_close, realized_price: r.realized_price, lth_realized_price: r.lth_realized_price, balanced_price: r.balanced_price })) });
});
/** Fetch now instead of waiting for the next daily run (counts against the source's daily request limit). */
app.post('/api/onchain/run', async c => {
  const r = await updateOnchain(c.env, new Date(), { force: true });
  return c.json(r ?? { ok: false, error: 'Not run.' }, r?.ok ? 200 : 502);
});
app.get('/api/export/onchain_levels.csv', async c => {
  const { results } = await c.env.DB.prepare('SELECT * FROM onchain_daily ORDER BY day').all<Record<string, string>>();
  return csvResponse(toCsv(ONCHAIN_COLUMNS, onchainCsvRows(results)), 'onchain_levels.csv');
});

// ---------- Exports in the dashboard's file format ----------
const csvResponse = (body: string, name: string) => new Response(body, {
  headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' },
});
app.get('/api/export/range_levels.csv', async c => csvResponse(toCsv(LEVEL_COLUMNS, await loadLevels(c.env.DB)), 'range_levels.csv'));
app.get('/api/export/weekly_plan.csv', async c => csvResponse(toCsv(PLAN_COLUMNS, await loadPlan(c.env.DB)), 'weekly_plan.csv'));

// ---------- Alerts and push ----------
app.get('/api/alerts', async c => {
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit')) || 60));
  const { results } = await c.env.DB.prepare('SELECT id, at, key, asset, type, level, message FROM alerts ORDER BY id DESC LIMIT ?').bind(limit).all();
  return c.json({ rows: results });
});

app.get('/api/status', async c => {
  const { results: runs } = await c.env.DB.prepare('SELECT at, ok, n_alerts, error, ms FROM runs ORDER BY id DESC LIMIT 12').all();
  const subs = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').first<{ n: number }>();
  const snap = await kvGet<{ at: string; rules: Record<string, unknown> }>(c.env.DB, 'rules_snapshot');
  return c.json({ runs, subscriptions: subs?.n ?? 0, fmp_key_set: !!c.env.FMP_API_KEY, snapshot: snap });
});

app.get('/api/push/key', async c => c.json({ publicKey: (await getVapid(c.env.DB, new URL(c.req.url).origin)).publicKey }));

app.post('/api/push/subscribe', async c => {
  const body = await c.req.json<{ subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } } }>().catch(() => null);
  const sub = body?.subscription;
  if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) return c.json({ error: 'Not a valid push subscription.' }, 400);
  await c.env.DB.prepare(`INSERT INTO push_subscriptions (endpoint, data, created_at, user_agent) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(endpoint) DO UPDATE SET data = ?2`).bind(sub.endpoint, JSON.stringify({ endpoint: sub.endpoint, expirationTime: null, keys: sub.keys }), new Date().toISOString(), (c.req.header('User-Agent') || '').slice(0, 200)).run();
  return c.json({ ok: true });
});

app.post('/api/push/unsubscribe', async c => {
  const body = await c.req.json<{ endpoint?: string }>().catch(() => null);
  if (body?.endpoint) await c.env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(body.endpoint).run();
  return c.json({ ok: true });
});

app.post('/api/push/test', async c => {
  const vapid = await getVapid(c.env.DB, new URL(c.req.url).origin);
  const r = await sendToAll(c.env.DB, vapid, [noteFor({ key: 'test-' + Date.now(), asset: 'AFK Capital', type: 'Test', level: 'info', message: 'Push alerts work. Range and rule signals will arrive like this.' })]);
  return c.json(r);
});

/** Run the rule check now (same as the schedule). Pushes only when ?send=1. */
app.post('/api/check', async c => {
  const r = await runCheck(c.env, new Date(), { send: c.req.query('send') === '1', origin: new URL(c.req.url).origin });
  return c.json(r, r.ok ? 200 : 502);
});

app.get('/api/export/alerts.csv', async c => {
  const { results } = await c.env.DB.prepare('SELECT at, asset, type, level, message, key FROM alerts ORDER BY id DESC LIMIT 500').all<Record<string, string>>();
  return csvResponse(toCsv(['at', 'asset', 'type', 'level', 'message', 'key'], results), 'app_alerts.csv');
});

app.notFound(c => c.req.path.startsWith('/api/') ? c.json({ error: 'Not found.' }, 404) : c.env.ASSETS.fetch(c.req.raw));
app.onError((err, c) => { console.error(err); return c.json({ error: 'Something went wrong on the server.' }, 500); });

export default {
  fetch: app.fetch,
  // The schedule (wrangler.jsonc "triggers"): run the rule check and push new alerts.
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const now = new Date(event.scheduledTime);
    ctx.waitUntil(runCheck(env, now, { send: true, origin: 'https://afk-capital.keiser-marc.workers.dev' }).then(() => undefined));
    // BTC on-chain levels: at most once a day once the source has the day's data; separate from the rule check.
    ctx.waitUntil(updateOnchain(env, now).then(() => undefined, e => console.error('onchain: ' + (e as Error).message)));
  },
};
