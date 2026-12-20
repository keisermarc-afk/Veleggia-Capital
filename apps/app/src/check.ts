// The scheduled rule check: fetch FMP data, run the alert engine on Marc's levels, store the
// alerts and the new state, and push the alerts to his phone.
import { runEngine, type AlertState, type Alert } from '../../../packages/alerts/src';
import { PREP_ASSETS, weeklyEmas, monthlyOpen, checkTrendline, ratioSeries, lastMonthlyClose, ethBtcTilt, TILT_LEVELS, TILT_LABEL, type LevelRow, type PlanRow, type Trendline } from '../../../packages/data/src';
import { fetchMarketData, fetchCalendar, FmpError } from './fmp';
import { getVapid, sendToAll, type Note } from './push';
import type { Env } from './env';

const zurich = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d);

export async function kvGet<T>(db: D1Database, k: string): Promise<T | null> {
  const r = await db.prepare('SELECT v FROM app_kv WHERE k = ?').bind(k).first<{ v: string }>();
  return r ? JSON.parse(r.v) as T : null;
}
export async function kvSet(db: D1Database, k: string, v: unknown) {
  await db.prepare('INSERT INTO app_kv (k, v, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = ?2, updated_at = ?3').bind(k, JSON.stringify(v), new Date().toISOString()).run();
}

export function noteFor(a: Alert): Note {
  const icon = a.level === 'warn' ? '▼' : a.level === 'good' ? '▲' : '•';
  const name = a.asset === 'SPX' ? (a.type === 'Range' ? 'ES' : 'S&P 500') : a.asset === 'NDX' ? 'NQ' : a.asset;
  return { title: `${icon} ${name} · ${a.type}`, body: a.message, tag: a.key, url: '/?tab=alerts' };
}

export async function runCheck(env: Env, now: Date, opts: { send: boolean; origin: string }): Promise<{ ok: boolean; alerts: Alert[]; error?: string; first?: boolean }> {
  const t0 = Date.now();
  const db = env.DB;
  try {
    const { results: levels } = await db.prepare('SELECT * FROM range_levels').all<LevelRow>();
    const { results: plan } = await db.prepare('SELECT * FROM weekly_plan ORDER BY pos').all<PlanRow>();
    // Hourly bars for every crypto range (4H sweeps, 4H triggers).
    const hourlyFor = levels.filter(l => l.asset === 'BTC' || l.asset === 'ETH' || l.asset === 'INJ').map(l => l.asset);
    // Extra crypto range markets (INJ, 15 Nov 2026): daily bars only for the range checks; no EMA rules.
    // ANT (13 Dec 2026): Anthropic stock, daily range and watch-level alerts only (a bar counts once its UTC day is over).
    const extraFor = levels.filter(l => l.asset === 'INJ' || l.asset === 'ANT').map(l => l.asset);
    const market = await fetchMarketData(env.FMP_API_KEY || '', now, hourlyFor, env.DEV_FMP_BASE_URL || undefined, extraFor);
    const prev = await kvGet<AlertState>(db, 'alert_state');
    const { alerts: ruleAlerts, state, rules } = runEngine(prev, { ...market, range_levels: levels, weekly_plan: plan } as never, now);
    const at = zurich(now);
    // Trendline alerts (6 Dec 2026): first completed daily close through a line, once.
    const alerts: Alert[] = [...ruleAlerts];
    const { results: lines } = await db.prepare("SELECT * FROM trendlines WHERE status = 'watching'").all<Trendline & { id: number }>();
    if (lines.length) {
      const mm = market as unknown as Record<string, { date: string; close: number }[]> & { ohlc_extra?: Record<string, { date: string; close: number }[]> };
      const barsFor: Record<string, { date: string; close: number }[]> = { BTC: mm.ohlc_btc || [], ETH: mm.ohlc_eth || [], SPX: mm.ohlc_es || [], INJ: mm.ohlc_extra?.INJ || [], ANT: mm.ohlc_extra?.ANT || [] };
      const today = now.toISOString().slice(0, 10);
      for (const l of lines) {
        const r = checkTrendline(l, barsFor[l.asset] || [], today);
        if (r.broken) {
          const up = l.direction === 'break_up';
          alerts.push({ key: `${l.asset}|trend|${l.id}|${l.direction}|${r.broken.day}`, asset: l.asset, type: 'Trendline', level: up ? 'good' : 'warn',
            message: `${l.label || 'Trendline'}: daily close ${r.broken.close} ${up ? 'above' : 'below'} the line (${r.broken.line.toFixed(r.broken.line < 100 ? 3 : 0)}) on ${r.broken.day}.${up ? ' Breakout: wait for your entry (retest or 4H trigger).' : ''}` });
          await db.prepare("UPDATE trendlines SET status = 'broken', broken_on = ?, broken_close = ?, last_checked = ?, updated_at = ? WHERE id = ?")
            .bind(r.broken.day, String(r.broken.close), r.lastChecked, now.toISOString(), l.id).run();
        } else if (r.lastChecked !== (l.last_checked || '')) {
          await db.prepare('UPDATE trendlines SET last_checked = ? WHERE id = ?').bind(r.lastChecked, l.id).run();
        }
      }
    }
    if (alerts.length) {
      await db.batch(alerts.map(a => db.prepare('INSERT OR IGNORE INTO alerts (at, key, asset, type, level, message) VALUES (?, ?, ?, ?, ?, ?)').bind(at, a.key, a.asset, a.type, a.level, a.message)));
    }
    await kvSet(db, 'alert_state', state);
    await kvSet(db, 'rules_snapshot', { at: now.toISOString(), rules });
    // Weekly prep extras (30 Nov 2026): crypto weekly EMA12/21 and the monthly open.
    const m = market as unknown as Record<string, never[]>;
    const extra: Record<string, unknown> = { at: now.toISOString() };
    for (const a of PREP_ASSETS) {
      const lc = a.toLowerCase();
      // ANT (13 Dec 2026): monthly open from its daily bars; too little history for weekly EMAs yet.
      const ex = (market as unknown as { ohlc_extra?: Record<string, never[]> }).ohlc_extra?.[a] || [];
      extra[a] = { weekly: weeklyEmas(m[lc + '_daily'] || [], now), monthly_open: monthlyOpen(m['ohlc_' + lc] || ex, now) };
    }
    await kvSet(db, 'prep_extra', extra);
    // Latest BTC hourly close (New York time from FMP), for the on-chain levels panel (4 Dec 2026).
    const btcH = ((market as unknown as { hourly?: Record<string, { date: string; close: number | string }[]> }).hourly?.BTC || []).slice()
      .sort((a, b) => a.date < b.date ? 1 : -1)[0];
    if (btcH && Number.isFinite(Number(btcH.close))) await kvSet(db, 'btc_last', { date_ny: btcH.date, close: Number(btcH.close) });
    // Latest hourly close per crypto asset, for the macro ranges panel (6 Dec 2026).
    const hourly = (market as unknown as { hourly?: Record<string, { date: string; close: number | string }[]> }).hourly || {};
    const last: Record<string, { date_ny: string; close: number }> = {};
    for (const [a, bars] of Object.entries(hourly)) {
      const b = (bars || []).slice().sort((x, y) => x.date < y.date ? 1 : -1)[0];
      if (b && Number.isFinite(Number(b.close))) last[a] = { date_ny: b.date, close: Number(b.close) };
    }
    if (last.ETH && last.BTC) last.ETHBTC = { date_ny: last.ETH.date_ny, close: last.ETH.close / last.BTC.close };
    if (Object.keys(last).length) await kvSet(db, 'last_prices', { at: now.toISOString(), prices: last });
    // ETH/BTC tilt (6 Dec 2026): from the last completed monthly close of the ratio.
    const rs = ratioSeries(m['btc_daily'] || [], m['eth_daily'] || [], now), mc = lastMonthlyClose(rs, now);
    if (mc) {
      const tilt = ethBtcTilt(mc.close);
      await kvSet(db, 'ethbtc', { at: now.toISOString(), month: mc.month, monthly_close: mc.close, last_daily: rs[rs.length - 1] || null,
        ratio_now: last.ETHBTC?.close ?? null, tilt, label: TILT_LABEL[tilt], levels: TILT_LEVELS });
    }
    // High-impact US calendar for the prep sheet, refreshed every 6 hours; a failure is only noted.
    const cal = await kvGet<{ at: string }>(db, 'calendar');
    if (!cal || now.getTime() - Date.parse(cal.at) > 6 * 36e5) {
      try { await kvSet(db, 'calendar', { at: now.toISOString(), events: await fetchCalendar(env.FMP_API_KEY || '', now, env.DEV_FMP_BASE_URL || undefined) }); }
      catch (e) { console.error('calendar: ' + (e as Error).message); }
    }
    let pushInfo = '';
    if (opts.send && alerts.length) {
      const vapid = await getVapid(db, opts.origin);
      // Up to 4 separate notifications; more than that are summed up in one.
      const notes = alerts.length <= 4 ? alerts.map(noteFor)
        : [{ title: `${alerts.length} new alerts`, body: alerts.map(a => `${a.asset} ${a.type}`).join(' · '), tag: 'batch-' + at, url: '/?tab=alerts' }];
      const r = await sendToAll(db, vapid, notes);
      pushInfo = `push sent ${r.sent}, failed ${r.failed}`;
    }
    await db.prepare('INSERT INTO runs (at, ok, n_alerts, error, ms) VALUES (?, 1, ?, ?, ?)').bind(now.toISOString(), alerts.length, pushInfo || (prev ? '' : 'first run: baseline stored, no alerts'), Date.now() - t0).run();
    return { ok: true, alerts, first: !prev };
  } catch (e) {
    const msg = e instanceof FmpError ? e.message : 'Rule check failed: ' + (e as Error).message;
    console.error(msg);
    await db.prepare('INSERT INTO runs (at, ok, n_alerts, error, ms) VALUES (?, 0, 0, ?, ?)').bind(now.toISOString(), msg.slice(0, 300), Date.now() - t0).run().catch(() => {});
    // Tell Marc once if the checks keep failing (3 in a row), so silence never means "no signals" by mistake.
    if (opts.send) {
      const { results } = await db.prepare('SELECT ok FROM runs ORDER BY id DESC LIMIT 3').all<{ ok: number }>();
      const warned = await kvGet<string>(db, 'failure_warned');
      if (results.length === 3 && results.every(r => !r.ok) && warned !== 'yes') {
        await kvSet(db, 'failure_warned', 'yes');
        const vapid = await getVapid(db, opts.origin);
        await sendToAll(db, vapid, [{ title: 'AFK Capital checks are failing', body: msg + ' Alerts are paused until this is fixed.', tag: 'check-failing', url: '/?tab=alerts' }]);
      }
    }
    return { ok: false, alerts: [], error: msg };
  } finally {
    // A successful run clears the failure warning, so the next outage is reported again.
    const last = await db.prepare('SELECT ok FROM runs ORDER BY id DESC LIMIT 1').first<{ ok: number }>().catch(() => null);
    if (last?.ok) await kvSet(db, 'failure_warned', 'no').catch(() => {});
  }
}
