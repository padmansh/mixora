import type { SongAnalysis } from '../analysis'
import type { LibrarySong } from '../ipc'
import { exitCandidates } from './exits'
import { barTime } from './grid'
import {
  loopCue,
  planBassSwap,
  planCut,
  planEchoOut,
  planIntroLoop,
  planRoll,
  type MoveKind,
  type Transition
} from './transition'

// How to get from the song playing now into a given next song. Which song
// comes next is the set session's job (session.ts); this file only knows
// pairs. Blends are pass/fail: a pair either passes the tempo, beat and key
// checks or it gets a move that works between any two songs.

export interface Candidate {
  song: LibrarySong
  analysis: SongAnalysis
}

export interface Choice {
  song: LibrarySong
  transition: Transition
}

/** Bangerness for a song nobody has rated yet. */
export const DEFAULT_BANGER = 0.7
/** Moves that must not repeat back to back. */
const HIGHLIGHTS: MoveKind[] = ['roll', 'echo-out', 'brake', 'backspin']
/** Bars of blend the planner tries, longest first. */
const BLEND_BARS = [16, 8, 4]
/** Skip beat-synced plans for songs this far apart in tempo, even at half or double time. */
const SYNC_PREFILTER = 0.12

/**
 * How often each move is used for a pair. Blends are rare (about 2% of pairs
 * pass), so a pair that can blend almost always does; otherwise roll, echo
 * and cut share the rest, the cut least.
 */
const MOVE_PICK: Record<MoveKind, number> = {
  'bass-swap': 50,
  'intro-loop': 50,
  roll: 0.6,
  'echo-out': 0.6,
  cut: 0.3,
  brake: 0,
  backspin: 0
}
/** Within one kind of blend, longer and less stretched is better. */
const LONGER_BLEND: Record<number, number> = { 16: 1, 8: 0.95, 4: 0.85 }

/** Everyone credited on a song, lowercased, so "A & B" and "B" count as the same artist. */
export function artists(s: LibrarySong): Set<string> {
  return new Set(
    s.artist
      .toLowerCase()
      .split(/,|&| feat\.? | ft\.? | x /)
      .map((x) => x.trim())
      .filter(Boolean)
  )
}

export const shareArtist = (x: LibrarySong, y: LibrarySong): boolean => {
  const ys = artists(y)
  return [...artists(x)].some((n) => ys.has(n))
}

/** How hard a song hits, 0-1. */
export const bangerness = (s: LibrarySong): number => s.banger ?? DEFAULT_BANGER

/** Can these tempos be locked within reach, at normal, half or double time? */
function syncable(a: SongAnalysis, b: SongAnalysis): boolean {
  return [1, 2, 0.5].some((f) => Math.abs(b.tempo.bpm / (a.tempo.bpm * f) - 1) <= SYNC_PREFILTER)
}

/**
 * One of A's exits at random, among those leaving room for the longest blend
 * after `notBefore`. Late in a song it falls back to the next bar line.
 */
export function pickExit(a: SongAnalysis, notBefore: number, rng: () => number): number {
  const all = exitCandidates(a)
  for (const lead of [16, 2]) {
    const ok = all.filter((bar) => barTime(a, bar - lead) >= notBefore)
    if (ok.length) return ok[Math.floor(rng() * ok.length)]
  }
  const next = a.bars.start.findIndex((t) => t >= notBefore + 1)
  return next < 0 ? a.bars.start.length : next
}

/** Every move worth trying from A's exit into B. */
function plans(a: SongAnalysis, b: SongAnalysis, exitBar: number): Transition[] {
  const out: Transition[] = []
  if (syncable(a, b)) {
    for (const bars of BLEND_BARS) out.push(planBassSwap(a, b, exitBar, bars))
    if (loopCue(b)) for (const bars of [16, 8]) out.push(planIntroLoop(a, b, exitBar, bars))
  }
  out.push(planCut(a, b, exitBar), planEchoOut(a, b, exitBar), planRoll(a, b, exitBar))
  return out
}

/** Within one kind of move: longer blends and smaller stretches first. */
function rank(t: Transition): number {
  const gap = Math.abs(t.checks.tempoGapPct)
  return t.bars > 0 ? (LONGER_BLEND[t.bars] ?? 0.85) * (1 - 0.5 * Math.min(1, gap / 8)) : 1
}

/** One of `xs` at random, each as likely as its weight. */
export function weightedPick<T>(xs: T[], weight: (x: T) => number, rng: () => number): T {
  const total = xs.reduce((s, x) => s + weight(x), 0)
  let r = rng() * total
  for (const x of xs) if ((r -= weight(x)) <= 0) return x
  return xs[xs.length - 1]
}

export interface PairOptions {
  notBefore: number
  exitBar: number
  lastMove: MoveKind | null
  /** False once the set has blended a few times in a row and needs a jump. */
  allowBlend: boolean
}

/**
 * Every move from A into B that passes its checks, best of each kind first.
 * A beat-synced move also needs keys that do not clash.
 */
export function pairMoves(a: Candidate, b: Candidate, o: PairOptions): Transition[] {
  const valid = plans(a.analysis, b.analysis, o.exitBar).filter(
    (t) =>
      t.aStart >= o.notBefore &&
      !t.checks.broken.length &&
      !(HIGHLIGHTS.includes(t.move) && t.move === o.lastMove) &&
      !(t.bars > 0 && (!o.allowBlend || t.checks.key === 'clash'))
  )
  valid.sort((x, y) => rank(y) - rank(x))
  return valid.filter((v, i) => valid.findIndex((w) => w.move === v.move) === i)
}

/** True when a beat-synced move is among `moves`. */
export const blends = (moves: Transition[]): boolean => moves.some((t) => t.bars > 0)

/** One of the pair's moves by MOVE_PICK, or an echo out when nothing passed. */
export function pickMove(
  a: Candidate,
  b: Candidate,
  moves: Transition[],
  exitBar: number,
  rng: () => number
): Transition {
  if (!moves.length) return planEchoOut(a.analysis, b.analysis, exitBar)
  return weightedPick(moves, (t) => MOVE_PICK[t.move], rng)
}
