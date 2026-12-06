import { describe, it, expect } from 'vitest';
import { ratioSeries, lastMonthlyClose, ethBtcTilt, tiltFit } from '../src';

describe('ETH/BTC tilt', () => {
  const btc = [{ date: '2026-11-29', price: 60000 }, { date: '2026-11-30', price: 59000 }, { date: '2026-12-01', price: 50000 }, { date: '2026-12-06', price: 46000 }];
  const eth = [{ date: '2026-11-29', price: 1800 }, { date: '2026-11-30', price: 1770 }, { date: '2026-12-01', price: 1600 }, { date: '2026-12-06', price: 1450 }];
  it('monthly close = last completed daily close of the previous month; the running day is left out', () => {
    const s = ratioSeries(btc, eth, new Date('2026-12-06T17:00:00Z'));
    expect(s.map(x => x.date)).toEqual(['2026-11-29', '2026-11-30', '2026-12-01']);
    expect(lastMonthlyClose(s, new Date('2026-12-06T17:00:00Z'))).toEqual({ month: '2026-11', close: 0.03 });
  });
  it('tilt changes only on a monthly close through 0.03659 or 0.02339', () => {
    expect(ethBtcTilt(0.031)).toBe('MILD_ETH');
    expect(ethBtcTilt(0.0366)).toBe('ETH');
    expect(ethBtcTilt(0.0233)).toBe('BTC');
  });
  it('with or against the tilt', () => {
    expect(tiltFit('ETH', 'long', 'MILD_ETH')).toBe('With tilt');
    expect(tiltFit('BTC', 'short', 'ETH')).toBe('With tilt');
    expect(tiltFit('BTC', 'long', 'MILD_ETH')).toBe('Against tilt');
    expect(tiltFit('BTC', 'long', 'BTC')).toBe('With tilt');
    expect(tiltFit('ETH', 'long', null)).toBe('');
  });
});
