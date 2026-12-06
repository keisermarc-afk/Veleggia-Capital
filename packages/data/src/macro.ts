// Macro ranges (6 Dec 2026): high-timeframe ranges kept for macro context, apart from the active trading ranges.
import { ASSETS, normNumber, type FieldError } from './levels';

export const MACRO_TFS = ['1M', '1W', '3D', '1D'] as const;
export const MACRO_ASSETS = [...ASSETS, 'ETHBTC'] as const; // ETHBTC: the ratio, for the ETH/BTC tilt (6 Dec 2026)
export interface MacroRow { asset: string; timeframe: string; range_high: string; mid: string; range_low: string; levels: string; note: string; set_on: string }

export function validateMacro(input: Record<string, unknown>, today: string, previous?: MacroRow | null):
  { ok: true; row: MacroRow } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const asset = String(input.asset ?? '').trim().toUpperCase();
  if (!(MACRO_ASSETS as readonly string[]).includes(asset)) errors.push({ field: 'asset', message: 'Unknown asset.' });
  const tf = String(input.timeframe ?? '1M').trim().toUpperCase();
  if (!(MACRO_TFS as readonly string[]).includes(tf)) errors.push({ field: 'timeframe', message: 'Timeframe must be 1M, 1W, 3D or 1D.' });
  const num = (f: string, label: string, required: boolean) => {
    const v = normNumber(input[f]);
    if (v === null) { errors.push({ field: f, message: `${label} is not a number.` }); return ''; }
    if (required && v === '') { errors.push({ field: f, message: `${label} is required.` }); return ''; }
    if (v !== '' && !(Number(v) > 0)) { errors.push({ field: f, message: `${label} must be above zero.` }); return ''; }
    return v;
  };
  const range_high = num('range_high', 'Range high', true), range_low = num('range_low', 'Range low', true), mid = num('mid', 'Mid', false);
  if (range_high && range_low && !(Number(range_high) > Number(range_low))) errors.push({ field: 'range_high', message: 'Range high must be above range low.' });
  if (mid && range_high && range_low && !(Number(mid) > Number(range_low) && Number(mid) < Number(range_high))) errors.push({ field: 'mid', message: 'Mid must sit between range low and range high.' });
  const levels: string[] = [];
  for (const p of String(input.levels ?? '').split(/[;\s]+/).map(s => s.trim()).filter(Boolean)) {
    const v = normNumber(p);
    if (v === null || v === '' || !(Number(v) > 0)) { errors.push({ field: 'levels', message: `Level "${p}" is not a number.` }); continue; }
    levels.push(v);
  }
  if (levels.length > 20) errors.push({ field: 'levels', message: 'At most 20 levels.' });
  const note = String(input.note ?? '').trim().replace(/\s*\n\s*/g, ' ');
  if (note.length > 500) errors.push({ field: 'note', message: 'Note is longer than 500 characters.' });
  if (errors.length) return { ok: false, errors };
  levels.sort((a, b) => Number(b) - Number(a));
  const row: MacroRow = { asset, timeframe: tf, range_high, mid, range_low, levels: levels.join(';'), note, set_on: today };
  const same = previous && (['timeframe', 'range_high', 'mid', 'range_low', 'levels'] as const).every(f => previous[f] === row[f]);
  if (same && previous?.set_on) row.set_on = previous.set_on;
  return { ok: true, row };
}

export interface MacroLevel { price: number; kind: 'high' | 'mid' | 'low' | 'level' }

/** All levels of a macro range, highest first. */
export function macroLadder(r: MacroRow): MacroLevel[] {
  const out: MacroLevel[] = [{ price: Number(r.range_high), kind: 'high' }, { price: Number(r.range_low), kind: 'low' }];
  if (r.mid) out.push({ price: Number(r.mid), kind: 'mid' });
  for (const l of r.levels.split(';').filter(Boolean)) if (!out.some(o => o.price === Number(l))) out.push({ price: Number(l), kind: 'level' });
  return out.sort((a, b) => b.price - a.price);
}

/** Where a price sits in a macro range: 0 = range low, 1 = range high (outside the range below 0 or above 1),
 *  which half, and the nearest levels above and below. */
export function macroPosition(price: number, r: MacroRow) {
  const hi = Number(r.range_high), lo = Number(r.range_low), mid = r.mid ? Number(r.mid) : (hi + lo) / 2;
  const ladder = macroLadder(r);
  const above = ladder.filter(l => l.price > price).pop() || null;
  const below = ladder.find(l => l.price <= price) || null;
  return {
    pct: (price - lo) / (hi - lo),
    where: price > hi ? 'above the range' : price < lo ? 'below the range' : price >= mid ? 'upper half' : 'lower half',
    above, below,
  };
}
