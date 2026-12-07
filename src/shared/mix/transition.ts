import type { SongAnalysis } from '../analysis'
import { barTime, entryBar, isSung, localGrid, type LocalGrid } from './grid'
import { isFriendly, keyRelation, type KeyRelation } from './keys'

export type MoveKind =
  'bass-swap' | 'intro-loop' | 'cut' | 'echo-out' | 'roll' | 'brake' | 'backspin'

export const MOVE_NAMES: Record<MoveKind, string> = {
  'bass-swap': 'EQ blend with bass swap',
  'intro-loop': 'Intro loop blend',
  cut: 'Cut on the one',
  'echo-out': 'Echo out',
  roll: 'Loop roll into reverb wash',
  brake: 'Brake',
  backspin: 'Backspin'
}

/** Largest tempo change allowed on the incoming song, as a fraction. */
export const MAX_STRETCH = 0.08
/** Bars B takes to glide back to its own tempo after A is gone. */
export const GLIDE_BARS = 8
/** Both beat trackers must agree this well for a beat-synced move. */
export const GOOD_AGREEMENT = 0.8
/** Worst gap between detected beats and a straight tempo line inside the overlap. */
export const MAX_FIT_MS = 25
const GLIDE_STEPS = 32
const BRAKE_STEPS = 8
/** A deck is stopped this long after it falls silent. */
const STOP_AFTER = 0.05
/** Bars of B's own tempo over which B fades in under an echo or reverb tail. */
export const TAIL_FADE_BARS = 2
/** Bars of A the loop roll takes, from a full-bar loop down to an eighth. */
export const ROLL_BARS = 4

export type DeckId = 'a' | 'b'
export type DeckParam = 'volume' | 'low' | 'echo' | 'wash'

/**
 * One mixer change. Times are seconds on A's clock (A's own song time, as if
 * it played at its real speed), which maps to real time by a constant offset.
 */
export interface Automation {
  at: number
  deck: DeckId
  param: DeckParam
  value: number
  /** Jump at `at`, or ramp from the previous point of the same parameter. */
  curve: 'step' | 'ramp'
}

/** A change to how a deck reads its song. Fields left out keep their value. */
export interface Motion {
  at: number
  deck: DeckId
  active?: boolean
  /** Jump to this song time. */
  input?: number
  rate?: number
  /** Pitch shift; only the brake uses it. */
  semitones?: number
  /** Loop this stretch of the song; equal values switch looping off. */
  loopStart?: number
  loopEnd?: number
}

export interface Checks {
  /** How much B is sped up (+) or slowed down (-), in percent. */
  tempoGapPct: number
  /** 1 normally, 2 or 0.5 when B is matched at half or double time. */
  timeFactor: number
  key: KeyRelation
  aFitMs: number
  bFitMs: number
  /** Both trackers agree on both songs' beats, and the beats are steady here. */
  gridOk: boolean
  /** Both trackers agree on both songs' downbeats. */
  downbeatOk: boolean
  vocalOverlapBars: number
  /** Vocal-free bars just before A's exit. */
  aRoomBars: number
  /** Vocal-free bars from B's entry. */
  bRoomBars: number
  /** Hard rules this plan breaks. The planner only uses plans with none. */
  broken: string[]
}

export interface Transition {
  move: MoveKind
  exitBar: number
  /** Overlap in A's bars; 0 when the songs never play together. */
  bars: number
  /** A time where the move begins. */
  aStart: number
  /** A time where A falls silent. */
  aEnd: number
  /** A time when B starts playing. */
  bStartAt: number
  /** B song time it starts from. */
  bEntry: number
  /** B's speed while it is locked to A; 1 for moves that do not sync. */
  rate: number
  /** A time from which B plays alone, at its own speed, with no loop. */
  settled: number
  /** Echo delay in seconds (one of A's beats). */
  echoDelay: number
  motion: Motion[]
  automation: Automation[]
  /** Backspin only: A time when A's record is pulled back, and how long it spins. */
  spin?: { at: number; seconds: number }
  checks: Checks
}

function vocalRoom(a: SongAnalysis, from: number, step: 1 | -1): number {
  let n = 0
  for (let bar = from; bar >= 0 && bar < a.bars.vocal.length && !isSung(a, bar); bar += step) n++
  return n
}

const agree = (
  a: SongAnalysis,
  b: SongAnalysis,
  k: 'beatAgreement' | 'downbeatAgreement'
): boolean => Math.min(a.confidence[k], b.confidence[k]) >= GOOD_AGREEMENT

/** Checks for moves where the songs never play in sync. */
function looseChecks(a: SongAnalysis, b: SongAnalysis, exitBar: number, period: number): Checks {
  return {
    tempoGapPct: (60 / b.tempo.bpm / period - 1) * 100,
    timeFactor: 1,
    key: keyRelation(a.key.camelot, b.key.camelot),
    aFitMs: 0,
    bFitMs: 0,
    gridOk: agree(a, b, 'beatAgreement'),
    downbeatOk: agree(a, b, 'downbeatAgreement'),
    vocalOverlapBars: 0,
    aRoomBars: vocalRoom(a, exitBar - 1, -1),
    bRoomBars: vocalRoom(b, entryBar(b), 1),
    broken: []
  }
}

/** A's local grid over its last `bars` bars before the exit. */
function exitGrid(a: SongAnalysis, exitBar: number, bars: number): LocalGrid {
  return localGrid(a, barTime(a, exitBar - bars), bars * 4 + 1)
}

/** One bar of a song at its own tempo, in seconds. */
const barSeconds = (s: SongAnalysis): number => (4 * 60) / s.tempo.bpm

/** B starts at its own speed at `at` (A's exit downbeat by default); A stops at `aEnd`. */
function startBAlone(b: SongAnalysis, aEnd: number, at = aEnd): Motion[] {
  return [
    {
      at,
      deck: 'b',
      active: true,
      input: barTime(b, entryBar(b)),
      rate: 1,
      semitones: 0,
      loopStart: 0,
      loopEnd: 0
    },
    { at: aEnd + STOP_AFTER, deck: 'a', active: false }
  ]
}

interface Lock {
  gridA: LocalGrid
  gridB: LocalGrid
  timeFactor: number
  rate: number
  /** A time of A's beat `n` after the blend starts. */
  at: (n: number) => number
}

/**
 * Locks B's beats onto A's over `bars` of A, starting at B's bar `bFrom`.
 * Picks half or double time when that brings the tempos closer.
 */
function lock(
  a: SongAnalysis,
  b: SongAnalysis,
  startBar: number,
  bars: number,
  bFrom: number,
  bBeats?: number
): Lock {
  const gridA = localGrid(a, barTime(a, startBar), bars * 4 + 1)
  const rough = localGrid(b, barTime(b, bFrom), 16).period
  const timeFactor = [1, 2, 0.5].reduce((best, f) =>
    Math.abs(rough / (f * gridA.period) - 1) < Math.abs(rough / (best * gridA.period) - 1)
      ? f
      : best
  )
  const gridB = localGrid(b, barTime(b, bFrom), bBeats ?? Math.round((bars * 4) / timeFactor) + 1)
  return {
    gridA,
    gridB,
    timeFactor,
    rate: gridB.period / (timeFactor * gridA.period),
    at: (n) => gridA.start + n * gridA.period
  }
}

/** B glides from `rate` back to 1 over GLIDE_BARS of its bars after A is gone. */
function glide(l: Lock, from: number): { motion: Motion[]; to: number } {
  const to = from + GLIDE_BARS * 4 * l.timeFactor * l.gridA.period
  const motion: Motion[] = []
  for (let i = 1; i <= GLIDE_STEPS; i++)
    motion.push({
      at: from + ((to - from) * i) / GLIDE_STEPS,
      deck: 'b',
      rate: l.rate + ((1 - l.rate) * i) / GLIDE_STEPS
    })
  return { motion, to }
}

/** B fades in with its bass off, the basses swap halfway on a downbeat, then A fades out. */
function blendAutomation(l: Lock, bars: number, aEnd: number): Automation[] {
  const fadeBars = Math.max(1, bars / 4)
  const swapAt = l.at((bars / 2) * 4)
  return [
    { at: l.at(0), deck: 'b', param: 'volume', value: 0, curve: 'step' },
    { at: l.at(0), deck: 'b', param: 'low', value: 0, curve: 'step' },
    { at: l.at(fadeBars * 4), deck: 'b', param: 'volume', value: 1, curve: 'ramp' },
    { at: swapAt, deck: 'a', param: 'low', value: 0, curve: 'step' },
    { at: swapAt, deck: 'b', param: 'low', value: 1, curve: 'step' },
    { at: swapAt, deck: 'a', param: 'volume', value: 1, curve: 'step' },
    { at: aEnd, deck: 'a', param: 'volume', value: 0, curve: 'ramp' }
  ]
}

/** Hard rules shared by the beat-synced blends. */
function blendChecks(
  a: SongAnalysis,
  b: SongAnalysis,
  l: Lock,
  exitBar: number,
  bars: number,
  bBarUnder: (offset: number) => number
): Checks {
  const startBar = exitBar - bars
  let vocalOverlapBars = 0
  for (let i = 0; i < bars; i++) {
    // B's bars that sound under A's bar i (two of them at double time).
    let bSung = false
    for (let k = Math.floor(i / l.timeFactor); k <= Math.ceil((i + 1) / l.timeFactor) - 1; k++)
      bSung ||= isSung(b, bBarUnder(k))
    if (isSung(a, startBar + i) && bSung) vocalOverlapBars++
  }
  const key = keyRelation(a.key.camelot, b.key.camelot)
  const gridOk =
    agree(a, b, 'beatAgreement') && l.gridA.maxErrMs <= MAX_FIT_MS && l.gridB.maxErrMs <= MAX_FIT_MS
  const tempoGapPct = (l.rate - 1) * 100
  const broken: string[] = []
  if (!agree(a, b, 'beatAgreement')) broken.push('The beat trackers disagree on one of the songs')
  if (l.gridA.maxErrMs > MAX_FIT_MS)
    broken.push(`A's beats are unsteady here (${l.gridA.maxErrMs.toFixed(0)} ms)`)
  if (l.gridB.maxErrMs > MAX_FIT_MS)
    broken.push(`B's beats are unsteady here (${l.gridB.maxErrMs.toFixed(0)} ms)`)
  if (Math.abs(l.rate - 1) > MAX_STRETCH)
    broken.push(`Tempo gap ${tempoGapPct.toFixed(1)}% is over ${MAX_STRETCH * 100}%`)
  if (bars >= 8 && !isFriendly(key))
    broken.push(`Keys ${a.key.camelot} and ${b.key.camelot} clash for a long blend`)
  if (vocalOverlapBars > 1) broken.push(`Vocals overlap for ${vocalOverlapBars} bars`)
  if (startBar < 0) broken.push('A is too short for this blend')
  return {
    tempoGapPct,
    timeFactor: l.timeFactor,
    key,
    aFitMs: l.gridA.maxErrMs,
    bFitMs: l.gridB.maxErrMs,
    gridOk,
    downbeatOk: agree(a, b, 'downbeatAgreement'),
    vocalOverlapBars,
    aRoomBars: vocalRoom(a, exitBar - 1, -1),
    bRoomBars: vocalRoom(b, entryBar(b), 1),
    broken
  }
}

/**
 * EQ blend with a bass swap, ending on A's exit bar. B enters at its entry cue
 * locked to A's beats; after A is gone B glides back to its own tempo.
 */
export function planBassSwap(
  a: SongAnalysis,
  b: SongAnalysis,
  exitBar: number,
  bars: number
): Transition {
  const bFrom = entryBar(b)
  const l = lock(a, b, exitBar - bars, bars, bFrom)
  const aEnd = barTime(a, exitBar)
  const g = glide(l, aEnd)
  return {
    move: 'bass-swap',
    exitBar,
    bars,
    aStart: barTime(a, exitBar - bars),
    aEnd,
    bStartAt: l.at(0),
    bEntry: l.gridB.start,
    rate: l.rate,
    settled: g.to,
    echoDelay: l.gridA.period,
    motion: [
      {
        at: l.at(0),
        deck: 'b',
        active: true,
        input: l.gridB.start,
        rate: l.rate,
        semitones: 0,
        loopStart: 0,
        loopEnd: 0
      },
      { at: aEnd + STOP_AFTER, deck: 'a', active: false },
      ...g.motion
    ],
    automation: blendAutomation(l, bars, aEnd),
    checks: blendChecks(a, b, l, exitBar, bars, (k) => bFrom + k)
  }
}

/** The loop cue of B: where its beat-only intro starts and how many bars to loop. */
export function loopCue(b: SongAnalysis): { bar: number; bars: number } | null {
  const cue = b.cues.find((c) => c.type === 'loop')
  return cue ? { bar: cue.bar, bars: cue.bars ?? 4 } : null
}

/**
 * Intro loop blend: B's beat-only intro repeats under A for as long as the
 * blend needs, then is let go on its last pass and plays on.
 */
export function planIntroLoop(
  a: SongAnalysis,
  b: SongAnalysis,
  exitBar: number,
  bars: number
): Transition {
  const cue = loopCue(b) ?? { bar: entryBar(b), bars: 4 }
  const l = lock(a, b, exitBar - bars, bars, cue.bar, cue.bars * 4 + 1)
  const loopStart = l.gridB.start
  const loopEnd = loopStart + cue.bars * 4 * l.gridB.period
  // One pass of the loop, in A's bars, and how many fit in the blend.
  const passBars = cue.bars * l.timeFactor
  const passes = Math.max(1, Math.floor(bars / passBars))
  const releaseAt = l.at((passes - 1) * passBars * 4)
  const aEnd = barTime(a, exitBar)
  const g = glide(l, aEnd)
  const released = (passes - 1) * cue.bars
  const checks = blendChecks(a, b, l, exitBar, bars, (k) =>
    k < released ? cue.bar + (k % cue.bars) : cue.bar + k - released
  )
  if (!loopCue(b)) checks.broken.push('B has no beat-only intro to loop')
  if (!checks.downbeatOk) checks.broken.push('The downbeats are not reliable enough to loop on')
  if (passes < 2) checks.broken.push('The blend is too short to loop the intro')
  return {
    move: 'intro-loop',
    exitBar,
    bars,
    aStart: barTime(a, exitBar - bars),
    aEnd,
    bStartAt: l.at(0),
    bEntry: loopStart,
    rate: l.rate,
    settled: g.to,
    echoDelay: l.gridA.period,
    motion: [
      {
        at: l.at(0),
        deck: 'b',
        active: true,
        input: loopStart,
        rate: l.rate,
        semitones: 0,
        loopStart,
        loopEnd
      },
      { at: releaseAt, deck: 'b', loopStart: 0, loopEnd: 0 },
      { at: aEnd + STOP_AFTER, deck: 'a', active: false },
      ...g.motion
    ],
    automation: blendAutomation(l, bars, aEnd),
    checks
  }
}

/** Cut on the one: A stops and B starts on the same downbeat. */
export function planCut(a: SongAnalysis, b: SongAnalysis, exitBar: number): Transition {
  const aEnd = barTime(a, exitBar)
  const period = exitGrid(a, exitBar, 2).period
  return {
    move: 'cut',
    exitBar,
    bars: 0,
    aStart: aEnd,
    aEnd,
    bStartAt: aEnd,
    bEntry: barTime(b, entryBar(b)),
    rate: 1,
    settled: aEnd,
    echoDelay: period,
    motion: startBAlone(b, aEnd),
    automation: [
      { at: aEnd, deck: 'a', param: 'volume', value: 0, curve: 'step' },
      { at: aEnd, deck: 'b', param: 'volume', value: 1, curve: 'step' },
      { at: aEnd, deck: 'b', param: 'low', value: 1, curve: 'step' }
    ],
    checks: looseChecks(a, b, exitBar, period)
  }
}

/**
 * Echo out: A's last beat feeds a delay, the dry signal is cut on the exit
 * downbeat, and B starts at its own tempo under the repeats, fading in with
 * its bass held back for TAIL_FADE_BARS so the echo has room to ring out.
 */
export function planEchoOut(a: SongAnalysis, b: SongAnalysis, exitBar: number): Transition {
  const aEnd = barTime(a, exitBar)
  const period = exitGrid(a, exitBar, 2).period
  const full = aEnd + TAIL_FADE_BARS * barSeconds(b)
  return {
    move: 'echo-out',
    exitBar,
    bars: 0,
    aStart: aEnd - period,
    aEnd,
    bStartAt: aEnd,
    bEntry: barTime(b, entryBar(b)),
    rate: 1,
    settled: full,
    echoDelay: period,
    motion: startBAlone(b, aEnd),
    automation: [
      { at: aEnd - period, deck: 'a', param: 'echo', value: 1, curve: 'step' },
      { at: aEnd, deck: 'a', param: 'echo', value: 0, curve: 'step' },
      { at: aEnd, deck: 'a', param: 'volume', value: 0, curve: 'step' },
      { at: aEnd, deck: 'b', param: 'volume', value: 0.3, curve: 'step' },
      { at: aEnd, deck: 'b', param: 'low', value: 0, curve: 'step' },
      { at: full, deck: 'b', param: 'volume', value: 1, curve: 'ramp' },
      { at: full, deck: 'b', param: 'low', value: 1, curve: 'step' }
    ],
    checks: looseChecks(a, b, exitBar, period)
  }
}

/**
 * Loop roll into reverb wash: over A's last ROLL_BARS bars the loop shrinks
 * from a bar to a half, a quarter and an eighth while a reverb swallows it.
 * B comes in a bar before A ends, under the wash, and fades up with its bass
 * held back for TAIL_FADE_BARS. With an unreliable grid only the wash is used.
 */
export function planRoll(a: SongAnalysis, b: SongAnalysis, exitBar: number): Transition {
  const grid = exitGrid(a, exitBar, ROLL_BARS)
  const bar = grid.period * 4
  const r = grid.start
  const aEnd = r + ROLL_BARS * bar
  const checks = looseChecks(a, b, exitBar, grid.period)
  const roll = checks.gridOk && grid.maxErrMs <= MAX_FIT_MS
  // Bars into the roll where each loop length starts: half the time on a full
  // bar, then a bar of halves, then quarters and eighths.
  const h = ROLL_BARS / 2
  const loops: [number, number][] = [
    [0, 1],
    [h, 1 / 2],
    [h + 1, 1 / 4],
    [h + 1.5, 1 / 8]
  ]
  const bBar = barSeconds(b)
  const bIn = aEnd - bBar
  const full = bIn + TAIL_FADE_BARS * bBar
  return {
    move: 'roll',
    exitBar,
    bars: 0,
    aStart: r,
    aEnd,
    bStartAt: bIn,
    bEntry: barTime(b, entryBar(b)),
    rate: 1,
    settled: full,
    echoDelay: grid.period,
    motion: [
      ...(roll
        ? loops.map(([at, len], i): Motion => ({
            at: r + at * bar,
            deck: 'a',
            ...(i > 0 && { input: r }),
            loopStart: r,
            loopEnd: r + len * bar
          }))
        : []),
      ...startBAlone(b, aEnd, bIn)
    ],
    automation: [
      { at: r + h * bar, deck: 'a', param: 'wash', value: 0, curve: 'step' },
      { at: aEnd - bar / 4, deck: 'a', param: 'wash', value: 1, curve: 'ramp' },
      { at: r + (h + 1) * bar, deck: 'a', param: 'volume', value: 1, curve: 'step' },
      { at: aEnd, deck: 'a', param: 'volume', value: 0, curve: 'ramp' },
      { at: aEnd + 0.1, deck: 'a', param: 'wash', value: 0, curve: 'step' },
      { at: bIn, deck: 'b', param: 'volume', value: 0, curve: 'step' },
      { at: bIn, deck: 'b', param: 'low', value: 0, curve: 'step' },
      { at: full, deck: 'b', param: 'volume', value: 1, curve: 'ramp' },
      { at: full, deck: 'b', param: 'low', value: 1, curve: 'step' }
    ],
    checks
  }
}

/** Brake: A slows to a stop over its last bar like a turntable losing power. */
export function planBrake(a: SongAnalysis, b: SongAnalysis, exitBar: number): Transition {
  const grid = exitGrid(a, exitBar, 1)
  const bar = grid.period * 4
  const aEnd = barTime(a, exitBar)
  const from = aEnd - bar
  const steps: Motion[] = []
  for (let i = 1; i < BRAKE_STEPS; i++) {
    const rate = (1 - i / BRAKE_STEPS) ** 1.3
    steps.push({
      at: from + (i * bar) / BRAKE_STEPS,
      deck: 'a',
      rate,
      semitones: 12 * Math.log2(rate)
    })
  }
  return {
    move: 'brake',
    exitBar,
    bars: 0,
    aStart: from,
    aEnd,
    bStartAt: aEnd,
    bEntry: barTime(b, entryBar(b)),
    rate: 1,
    settled: aEnd,
    echoDelay: grid.period,
    motion: [...steps, ...startBAlone(b, aEnd)],
    automation: [
      { at: aEnd - bar / 4, deck: 'a', param: 'volume', value: 1, curve: 'step' },
      { at: aEnd, deck: 'a', param: 'volume', value: 0, curve: 'ramp' },
      { at: aEnd, deck: 'b', param: 'volume', value: 1, curve: 'step' },
      { at: aEnd, deck: 'b', param: 'low', value: 1, curve: 'step' }
    ],
    checks: looseChecks(a, b, exitBar, grid.period)
  }
}

/**
 * Backspin: on the downbeat a bar before the exit, A's record is yanked
 * backwards and spins down; B drops in on the exit downbeat.
 */
export function planBackspin(a: SongAnalysis, b: SongAnalysis, exitBar: number): Transition {
  const grid = exitGrid(a, exitBar, 1)
  const bar = grid.period * 4
  const aEnd = barTime(a, exitBar)
  const from = aEnd - bar
  return {
    move: 'backspin',
    exitBar,
    bars: 0,
    aStart: from,
    aEnd,
    bStartAt: aEnd,
    bEntry: barTime(b, entryBar(b)),
    rate: 1,
    settled: aEnd,
    echoDelay: grid.period,
    motion: [{ at: from, deck: 'a', active: false }, ...startBAlone(b, aEnd)],
    automation: [
      { at: aEnd, deck: 'a', param: 'volume', value: 0, curve: 'step' },
      { at: aEnd, deck: 'b', param: 'volume', value: 1, curve: 'step' },
      { at: aEnd, deck: 'b', param: 'low', value: 1, curve: 'step' }
    ],
    spin: { at: from, seconds: bar * 0.75 },
    checks: looseChecks(a, b, exitBar, grid.period)
  }
}

/** The first bar of A that starts at or after `t`. */
export function nextBar(a: SongAnalysis, t: number): number {
  const i = a.bars.start.findIndex((s) => s >= t)
  return i < 0 ? a.bars.start.length : i
}

/** Seconds between pressing a button and the move starting, at the least. */
const REACTION_SECONDS = 0.8

/**
 * Skip (section 10): acts at the next bar line. A 4-bar blend when the pair
 * allows it, otherwise an echo out.
 */
export function planSkip(a: SongAnalysis, b: SongAnalysis, now: number): Transition {
  const bar = nextBar(a, now + REACTION_SECONDS)
  const blend = planBassSwap(a, b, bar + 4, 4)
  return blend.checks.broken.length ? planEchoOut(a, b, bar) : blend
}

/** Shuffle: a brake or a backspin into a random song, over the next bar. */
export function planShuffle(
  a: SongAnalysis,
  b: SongAnalysis,
  now: number,
  rng: () => number
): Transition {
  const bar = nextBar(a, now + REACTION_SECONDS)
  return rng() < 0.5 ? planBrake(a, b, bar + 1) : planBackspin(a, b, bar + 1)
}

/**
 * Where a deck is in its song at A time `at`, following the plan's motion
 * exactly as the stretch node does. Null while the deck is stopped.
 */
export function deckPosition(t: Transition, deck: DeckId, at: number): number | null {
  interface Seg {
    at: number
    input: number
    rate: number
    loopStart: number
    loopEnd: number
    active: boolean
  }
  const pos = (s: Seg, x: number): number => {
    let p = s.input + (x - s.at) * (s.active ? s.rate : 0)
    const len = s.loopEnd - s.loopStart
    if (len > 0 && p >= s.loopEnd) p = s.loopStart + ((p - s.loopStart) % len)
    return p
  }
  // A is already playing at its own speed, so A's song time is A's clock.
  let seg: Seg | null =
    deck === 'a' ? { at: 0, input: 0, rate: 1, loopStart: 0, loopEnd: 0, active: true } : null
  for (const m of t.motion
    .filter((m) => m.deck === deck && m.at <= at)
    .sort((x, y) => x.at - y.at)) {
    seg = {
      at: m.at,
      input: m.input ?? (seg ? pos(seg, m.at) : 0),
      rate: m.rate ?? seg?.rate ?? 1,
      loopStart: m.loopStart ?? seg?.loopStart ?? 0,
      loopEnd: m.loopEnd ?? seg?.loopEnd ?? 0,
      active: m.active ?? seg?.active ?? false
    }
  }
  return seg?.active ? pos(seg, at) : null
}
