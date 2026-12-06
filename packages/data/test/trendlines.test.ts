import { describe, it, expect } from 'vitest';
import { validateTrendline, lineValue, lineSlopePerDay, checkTrendline, type Trendline } from '../src';

// Marc's INJ weekly downtrend line (6 Dec 2026): from the 21 Oct high, through the 11 Nov lower high.
const inj = { asset: 'inj', label: 'Weekly downtrend', p1_date: '2026-10-21', p1: '9.415', p2_date: '2026-11-11', p2: '8.4535', direction: 'break_up', note: '' };
const ms = (d: string) => Date.parse(d + 'T00:00:00Z');

describe('trendline alerts', () => {
  it('validates; a break-up line must fall, a break-down line must rise', () => {
    const v = validateTrendline(inj);
    expect(v.ok).toBe(true);
    const bad = validateTrendline({ ...inj, direction: 'break_down' });
    expect(bad.ok ? [] : bad.errors.map(e => e.field)).toEqual(['p2']);
    const order = validateTrendline({ ...inj, p2_date: '2026-10-01' });
    expect(order.ok ? [] : order.errors.map(e => e.field)).toEqual(['p2_date']);
    expect(validateTrendline({ ...inj, asset: 'NDX' }).ok).toBe(false);
  });
  it('line value: about -0.0458 a day, about 7.30 on 6 Dec, about 5.5 in mid-January', () => {
    const l = (validateTrendline(inj) as { line: Trendline }).line;
    expect(lineSlopePerDay(l)).toBeCloseTo(-0.0458, 4);
    expect(lineValue(l, ms('2026-12-06'))).toBeCloseTo(7.307, 2);
    expect(lineValue(l, ms('2027-01-14'))).toBeCloseTo(5.52, 1);
  });
  it('alerts on the first completed daily close above the line, never on the running day', () => {
    const l = (validateTrendline(inj) as { line: Trendline }).line;
    const bars = [
      { date: '2026-12-04', close: 5.11 }, { date: '2026-12-05', close: 4.87 },
      { date: '2026-12-20', close: 6.70 },  // line at 21 Dec 00:00 ~ 6.62 -> break
      { date: '2026-12-21', close: 6.90 },
      { date: '2026-12-22', close: 9.00 },  // running day: ignored
    ];
    const r = checkTrendline(l, bars, '2026-12-22');
    expect(r.broken?.day).toBe('2026-12-20');
    expect(r.broken?.line).toBeCloseTo(6.619, 2);
    expect(r.lastChecked).toBe('2026-12-20');
    // Already checked up to 20 Dec: nothing new before the 21st.
    expect(checkTrendline({ ...l, last_checked: '2026-12-21' }, bars, '2026-12-22').broken).toBeNull();
    // Below the line: no break, but the days count as checked.
    expect(checkTrendline(l, bars.slice(0, 2), '2026-12-06')).toEqual({ broken: null, lastChecked: '2026-12-05' });
  });
});
