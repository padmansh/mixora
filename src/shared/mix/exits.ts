import type { SongAnalysis } from '../analysis'
import { barTime, entryBar } from './grid'

export const MIN_PLAY_SEC = 90
/** Bars of the drop that must play once a buildup has started. */
const DROP_PHRASE_BARS = 8

/**
 * The first bar a song may leave on: 90 seconds after its entry, extended
 * through the first chorus and the phrase after the first drop.
 */
export function earliestExit(a: SongAnalysis): number {
  const entry = entryBar(a)
  const after = barTime(a, entry) + MIN_PLAY_SEC
  let bar = a.bars.start.findIndex((t) => t >= after)
  if (bar < 0) bar = a.playable.endBar
  const chorus = a.sections.find((s) => s.label === 'chorus' && s.startBar >= entry)
  if (chorus) bar = Math.max(bar, chorus.endBar)
  const drop = a.drops.find((d) => d.bar >= entry)
  if (drop) bar = Math.max(bar, drop.bar + DROP_PHRASE_BARS)
  return Math.min(bar, a.playable.endBar)
}

/** True while a buildup has started and its drop phrase has not finished. */
export function insideBuildup(a: SongAnalysis, bar: number): boolean {
  return a.buildups.some((b) => bar > b.startBar && bar < b.dropBar + DROP_PHRASE_BARS)
}

/**
 * Bars where the song may end: section boundaries and breakdown ends between
 * the earliest exit and the playable end, never inside a buildup. The planner
 * picks one of these at random.
 */
export function exitCandidates(a: SongAnalysis): number[] {
  const first = earliestExit(a)
  const last = a.playable.endBar
  const bars = new Set<number>([last])
  for (const s of a.sections) bars.add(s.startBar)
  for (const b of a.breakdowns) bars.add(b.endBar)
  return [...bars]
    .filter((b) => b >= first && b <= last && !insideBuildup(a, b))
    .sort((x, y) => x - y)
}
