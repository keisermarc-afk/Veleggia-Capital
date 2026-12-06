// ETH/BTC directional guide (6 Dec 2026). Marc's view: favour ETH longs while ETH/BTC holds its base. The tilt only
// changes on a MONTHLY close through his levels (0.03659 resistance, 0.02339 support); in between it is a mild ETH
// tilt, to be used as a tie-breaker between BTC and ETH setups. Untested: every BTC/ETH journal trade is tagged with
// the tilt at entry, so the journal can show whether trading with it pays.

export const TILT_LEVELS = { up: 0.03659, down: 0.02339 };
export type Tilt = 'ETH' | 'MILD_ETH' | 'BTC';
export const TILT_LABEL: Record<Tilt, string> = { ETH: 'Favour ETH', MILD_ETH: 'Mild ETH tilt (tie-breaker)', BTC: 'Favour BTC' };

type Daily = { date: string; price: number | string };
const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** ETH/BTC on each day both have a completed close (date < today, UTC). */
export function ratioSeries(btc: Daily[], eth: Daily[], now: Date): { date: string; ratio: number }[] {
  const today = utcDay(now), b = new Map(btc.map(x => [x.date.slice(0, 10), Number(x.price)]));
  return eth.map(x => ({ date: x.date.slice(0, 10), e: Number(x.price) })).filter(x => x.date < today && b.get(x.date))
    .map(x => ({ date: x.date, ratio: x.e / (b.get(x.date) as number) })).filter(x => Number.isFinite(x.ratio)).sort((p, q) => p.date < q.date ? -1 : 1);
}

/** Close of the last completed month (the last daily close dated in a month before the current one). */
export function lastMonthlyClose(series: { date: string; ratio: number }[], now: Date): { month: string; close: number } | null {
  const thisMonth = utcDay(now).slice(0, 7);
  const prior = series.filter(x => x.date.slice(0, 7) < thisMonth);
  const last = prior[prior.length - 1];
  return last ? { month: last.date.slice(0, 7), close: last.ratio } : null;
}

export function ethBtcTilt(monthlyClose: number, levels = TILT_LEVELS): Tilt {
  return monthlyClose > levels.up ? 'ETH' : monthlyClose < levels.down ? 'BTC' : 'MILD_ETH';
}

/** Whether a BTC or ETH trade goes with the tilt: an ETH tilt favours ETH longs and BTC shorts, and the reverse. */
export function tiltFit(asset: string, direction: 'long' | 'short', tilt: Tilt | null | undefined): string {
  if (!tilt) return '';
  const favoured = tilt === 'BTC' ? 'BTC' : 'ETH';
  const longFavoured = (asset === favoured) === (direction === 'long');
  return longFavoured ? 'With tilt' : 'Against tilt';
}
