// Trendline alerts (6 Dec 2026). A straight line on a linear price chart through two points (date, price), extended
// in time. One alert, once, on the first completed daily close through it; then the line is marked broken.
import { normNumber, type FieldError } from './levels';

export const TREND_ASSETS = ['BTC', 'ETH', 'INJ', 'SPX', 'ANT'] as const; // SPX = ES futures daily bars
export interface Trendline {
  id?: number; asset: string; label: string; p1_date: string; p1: string; p2_date: string; p2: string;
  direction: 'break_up' | 'break_down'; status?: string; last_checked?: string; broken_on?: string; broken_close?: string; note: string;
}
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const dayMs = (d: string) => Date.parse(d + 'T00:00:00Z');

export function validateTrendline(input: Record<string, unknown>): { ok: true; line: Trendline } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const asset = String(input.asset ?? '').trim().toUpperCase();
  if (!(TREND_ASSETS as readonly string[]).includes(asset)) errors.push({ field: 'asset', message: 'Trendline alerts work for BTC, ETH, INJ, ANT and the S&P (ES).' });
  const p = (f: string, label: string) => { const v = normNumber(input[f]); if (!v || !(Number(v) > 0)) { errors.push({ field: f, message: `${label} must be a price above zero.` }); return ''; } return v; };
  const p1 = p('p1', 'Point 1'), p2 = p('p2', 'Point 2');
  const p1_date = String(input.p1_date ?? '').trim(), p2_date = String(input.p2_date ?? '').trim();
  if (!isDay(p1_date)) errors.push({ field: 'p1_date', message: 'Pick the date of point 1.' });
  if (!isDay(p2_date)) errors.push({ field: 'p2_date', message: 'Pick the date of point 2.' });
  if (isDay(p1_date) && isDay(p2_date) && !(p2_date > p1_date)) errors.push({ field: 'p2_date', message: 'Point 2 must be later than point 1.' });
  const direction = String(input.direction ?? '') === 'break_down' ? 'break_down' : 'break_up';
  if (p1 && p2 && direction === 'break_up' && !(Number(p2) < Number(p1))) errors.push({ field: 'p2', message: 'A break-up line is a falling line: point 2 must be lower than point 1.' });
  if (p1 && p2 && direction === 'break_down' && !(Number(p2) > Number(p1))) errors.push({ field: 'p2', message: 'A break-down line is a rising line: point 2 must be higher than point 1.' });
  const label = String(input.label ?? '').trim().slice(0, 80), note = String(input.note ?? '').trim().replace(/\s*\n\s*/g, ' ').slice(0, 300);
  if (errors.length) return { ok: false, errors };
  return { ok: true, line: { asset, label, p1_date, p1, p2_date, p2, direction, note } };
}

/** The line's value at a moment (ms since epoch): linear in time through both points. */
export function lineValue(l: Pick<Trendline, 'p1_date' | 'p1' | 'p2_date' | 'p2'>, atMs: number): number {
  const t1 = dayMs(l.p1_date), t2 = dayMs(l.p2_date), y1 = Number(l.p1), y2 = Number(l.p2);
  return y1 + (y2 - y1) * (atMs - t1) / (t2 - t1);
}
/** Per-day change of the line. */
export const lineSlopePerDay = (l: Pick<Trendline, 'p1_date' | 'p1' | 'p2_date' | 'p2'>) => (Number(l.p2) - Number(l.p1)) / ((dayMs(l.p2_date) - dayMs(l.p1_date)) / 864e5);

/**
 * Check completed daily bars (date < today, UTC) not yet checked. A daily bar dated d closes at the end of d, so it is
 * compared with the line at d + 1 day 00:00 UTC. Returns the first break (if any) and the last day checked.
 */
export function checkTrendline(l: Trendline, bars: { date: string; close: number | string }[], today: string):
  { broken: { day: string; close: number; line: number } | null; lastChecked: string } {
  const from = l.last_checked || '';
  const done = bars.filter(b => b.date.slice(0, 10) < today && b.date.slice(0, 10) > from && b.date.slice(0, 10) >= l.p2_date)
    .sort((a, b) => a.date < b.date ? -1 : 1);
  let lastChecked = from;
  for (const b of done) {
    const d = b.date.slice(0, 10), c = Number(b.close), v = lineValue(l, dayMs(d) + 864e5);
    lastChecked = d;
    if (!Number.isFinite(c)) continue;
    if (l.direction === 'break_up' ? c > v : c < v) return { broken: { day: d, close: c, line: v }, lastChecked };
  }
  return { broken: null, lastChecked };
}
