import type { SongAnalysis } from '../analysis'

/** Start time of a bar; the bar after the last one ends at `bars.end`. */
export function barTime(a: SongAnalysis, bar: number): number {
  const starts = a.bars.start
  if (bar < starts.length) return starts[Math.max(0, bar)]
  const last = starts.length - 1
  const len = starts.length > 1 ? (starts[last] - starts[0]) / last : 2
  return a.bars.end + (bar - starts.length) * len
}

/** Index of the first beat at or after `t`, allowing a little detection slop. */
export function beatIndexAt(a: SongAnalysis, t: number): number {
  const i = a.beats.findIndex((b) => b >= t - 0.03)
  return i < 0 ? a.beats.length : i
}

/**
 * A straight tempo line fitted to a run of beats. Songs drift over their whole
 * length, but over the few bars of one transition a line is close enough, and
 * `maxErrMs` says how close.
 */
export interface LocalGrid {
  /** Seconds per beat. */
  period: number
  /** Time of the first beat on the fitted line. */
  start: number
  /** Worst gap between a detected beat and the line, in milliseconds. */
  maxErrMs: number
  count: number
}

export function localGrid(a: SongAnalysis, from: number, count: number): LocalGrid {
  const i0 = beatIndexAt(a, from)
  const ys = a.beats.slice(i0, i0 + count)
  const n = ys.length
  if (n < 2) {
    const period = 60 / a.tempo.bpm
    return { period, start: ys[0] ?? from, maxErrMs: Infinity, count: n }
  }
  const mx = (n - 1) / 2
  const my = ys.reduce((s, y) => s + y, 0) / n
  let sxy = 0
  let sxx = 0
  ys.forEach((y, x) => {
    sxy += (x - mx) * (y - my)
    sxx += (x - mx) ** 2
  })
  const period = sxy / sxx
  const start = my - period * mx
  const maxErrMs = Math.max(...ys.map((y, x) => Math.abs(y - (start + period * x)))) * 1000
  return { period, start, maxErrMs, count: n }
}

/** The bar the song starts from: its entry cue, or the start of the playable range. */
export function entryBar(a: SongAnalysis): number {
  return a.cues.find((c) => c.type === 'entry')?.bar ?? a.playable.startBar
}

export const isSung = (a: SongAnalysis, bar: number): boolean => (a.bars.vocal[bar] ?? 0) >= 0.5
