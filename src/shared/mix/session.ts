import type { LibrarySong, SongStyle } from '../ipc'
import type { MoveKind } from './transition'
import {
  bangerness,
  blends,
  pairMoves,
  pickExit,
  pickMove,
  shareArtist,
  weightedPick,
  type Candidate,
  type Choice
} from './planner'

// The set session: which song comes next. Songs are dealt from a shuffled
// queue, so every song is about as likely to land early as late. The planner
// only ever chooses among the next `window` unplayed songs of that queue, by
// how well each fits an energy wave (build, peak, breather), by variety
// against the last two songs, and by how long it has waited. Only about 2% of
// pairs can blend cleanly, so a song further down the queue (up to
// `lookahead`) may jump in too, but only when it blends and fits the wave.
// Blends never steer the set: after a few in a row the next move must be a jump.

export interface SessionOptions {
  /** Unplayed songs from the front of the queue the planner may choose among. */
  window: number
  /** Songs at the top of each energy wave. Keep it to about window / 4. */
  peak: number
  /** How far down the queue a song that blends may jump in from. */
  lookahead: number
  rng?: () => number
}

export const DEFAULT_SESSION: SessionOptions = { window: 24, peak: 6, lookahead: 120 }

const PEAK_LEVEL = 0.86
/** How sharply a song's energy level must match the target (spread of the bell). */
const FIT_WIDTH = 0.22
/** Beat-synced blends in a row before the set must jump. */
export const MAX_BLEND_RUN = 3
/** A pair that can blend is this much more likely, while blends are allowed. */
const BLEND_BONUS = 8
const SAME_STYLE = [0.35, 0.7]
const SAME_TEMPO_BAND = 0.5
const SAME_DECADE = 0.8
/** A song that has waited this many windows in the window plays next, wave or not. */
const OVERDUE_WINDOWS = 2

/** A song's tempo band; half- and double-time are folded into 75-150 BPM first. */
export function tempoBand(bpm: number): number {
  let b = bpm
  while (b < 75) b *= 2
  while (b >= 150) b /= 2
  return b < 95 ? 0 : b < 115 ? 1 : b < 130 ? 2 : 3
}

const styleOf = (s: LibrarySong): SongStyle => s.style ?? 'bollywood'

/**
 * The queue: a random order in which each style is spread evenly, so the set
 * does not deal three Punjabi songs in a row by chance.
 */
export function spreadShuffle(songs: LibrarySong[], rng: () => number): string[] {
  const groups = new Map<SongStyle, LibrarySong[]>()
  for (const s of songs) groups.set(styleOf(s), [...(groups.get(styleOf(s)) ?? []), s])
  const placed: { id: string; at: number }[] = []
  for (const g of groups.values()) {
    for (let i = g.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1))
      ;[g[i], g[j]] = [g[j], g[i]]
    }
    const offset = rng() / g.length
    g.forEach((s, i) =>
      placed.push({ id: s.id, at: offset + i / g.length + ((rng() - 0.5) * 0.5) / g.length })
    )
  }
  return placed.sort((x, y) => x.at - y.at).map((p) => p.id)
}

/** Each song's place in the library by bangerness, 0 (softest) to 1 (biggest). */
export function energyLevels(songs: LibrarySong[]): Map<string, number> {
  const sorted = [...songs].sort((x, y) => bangerness(x) - bangerness(y))
  const out = new Map<string, number>()
  let i = 0
  while (i < sorted.length) {
    let j = i
    while (j < sorted.length && bangerness(sorted[j]) === bangerness(sorted[i])) j++
    // Ties share the middle of their run.
    for (let k = i; k < j; k++) out.set(sorted[k].id, (i + j) / 2 / sorted.length)
    i = j
  }
  return out
}

/**
 * The energy the set aims for at song number `step` (0-based). A set opens
 * on a peak, so it has momentum from the first song, then a breather of
 * peak - 1 songs and a build of peak + 1 back up to the next peak. Low, middle
 * and high energy each get about a third of the time, so no level runs out
 * before the others.
 */
export function waveTarget(step: number, peak: number): number {
  const ramp = (n: number, from: number, to: number): number[] =>
    Array.from({ length: n }, (_, i) => from + ((to - from) * i) / Math.max(1, n - 1))
  const cycle = [
    ...Array(peak).fill(PEAK_LEVEL),
    ...ramp(Math.max(1, peak - 1), 0.55, 0.18),
    ...ramp(peak + 1, 0.12, 0.62)
  ]
  return cycle[step % cycle.length]
}

export class SetSession {
  readonly opts: Required<SessionOptions>
  private readonly byId: Map<string, Candidate>
  private readonly levels: Map<string, number>
  private queue: string[] = []
  readonly played = new Set<string>()
  /** Songs played, most recent first. */
  private recent: LibrarySong[] = []
  private waited = new Map<string, number>()
  private blendRun = 0
  private lastMove: MoveKind | null = null

  constructor(pool: Candidate[], opts: SessionOptions = DEFAULT_SESSION) {
    this.opts = { rng: Math.random, ...opts }
    this.byId = new Map(pool.map((c) => [c.song.id, c]))
    this.levels = energyLevels(pool.map((c) => c.song))
    this.reset()
  }

  get size(): number {
    return this.byId.size
  }

  candidate(id: string): Candidate | undefined {
    return this.byId.get(id)
  }

  reset(): void {
    this.queue = spreadShuffle(
      [...this.byId.values()].map((c) => c.song),
      this.opts.rng
    )
    this.played.clear()
    this.recent = []
    this.waited.clear()
    this.blendRun = 0
    this.lastMove = null
  }

  /** A song started playing (from the planner, skip, shuffle or a click). */
  begin(id: string): void {
    if (this.played.has(id)) return
    this.played.add(id)
    const s = this.byId.get(id)?.song
    if (s) this.recent = [s, ...this.recent].slice(0, 2)
  }

  /** The move that actually ran, so the next plan knows how many blends came in a row. */
  moved(move: MoveKind, synced: boolean): void {
    this.lastMove = move
    this.blendRun = synced ? this.blendRun + 1 : 0
  }

  /** The first `size` unplayed songs of the queue (the window by default), oldest first. */
  window(currentId: string, size = this.opts.window): Candidate[] {
    const out: Candidate[] = []
    for (const id of this.queue) {
      if (out.length >= size) break
      if (id !== currentId && !this.played.has(id)) out.push(this.byId.get(id)!)
    }
    return out
  }

  /** How much the set wants this song next, before blending is considered. */
  private weight(c: Candidate, target: number): number {
    const s = c.song
    const level = this.levels.get(s.id) ?? 0.5
    let w = Math.exp(-(((level - target) / FIT_WIDTH) ** 2))
    const [p1, p2] = this.recent
    if (p1 && styleOf(p1) === styleOf(s)) w *= SAME_STYLE[0]
    else if (p2 && styleOf(p2) === styleOf(s)) w *= SAME_STYLE[1]
    const band = tempoBand(c.analysis.tempo.bpm)
    const bandOf = (x: LibrarySong): number => tempoBand(this.byId.get(x.id)!.analysis.tempo.bpm)
    if (p1 && p2 && bandOf(p1) === band && bandOf(p2) === band) w *= SAME_TEMPO_BAND
    if (p1 && Math.floor(p1.year / 10) === Math.floor(s.year / 10)) w *= SAME_DECADE
    const waited = this.waited.get(s.id) ?? 0
    return w * (1 + 2 * (waited / this.opts.window) ** 2)
  }

  /**
   * Choose among the window and any `extra` songs from further down: a song
   * that has waited OVERDUE_WINDOWS goes now; otherwise by weight. Songs by an
   * artist on the current song are left out unless nothing else is there.
   */
  private choose(
    current: LibrarySong | null,
    score: (c: Candidate) => number,
    extra: Candidate[] = []
  ): Candidate | null {
    const win = this.window(current?.id ?? '')
    if (!win.length) return null
    const notSame = (c: Candidate): boolean => !current || !shareArtist(c.song, current)
    const others = win.filter(notSame)
    const options = others.length ? others : win
    for (const c of options) {
      this.waited.set(c.song.id, (this.waited.get(c.song.id) ?? 0) + 1)
    }
    const overdue = options.filter(
      (c) => (this.waited.get(c.song.id) ?? 0) > OVERDUE_WINDOWS * this.opts.window
    )
    const pick = overdue.length
      ? overdue.reduce((x, y) =>
          (this.waited.get(x.song.id) ?? 0) >= (this.waited.get(y.song.id) ?? 0) ? x : y
        )
      : weightedPick([...options, ...extra.filter(notSame)], score, this.opts.rng)
    this.waited.delete(pick.song.id)
    return pick
  }

  /** The energy target for the next song. */
  target(): number {
    return waveTarget(this.played.size, this.opts.peak)
  }

  /** The next song and how to get there, or null when every song has played. */
  next(a: Candidate, notBefore: number): Choice | null {
    const rng = this.opts.rng
    const exitBar = pickExit(a.analysis, notBefore, rng)
    const target = this.target()
    const allowBlend = this.blendRun < MAX_BLEND_RUN
    const moves = new Map<string, ReturnType<typeof pairMoves>>()
    const movesFor = (c: Candidate): ReturnType<typeof pairMoves> => {
      let m = moves.get(c.song.id)
      if (!m) {
        m = pairMoves(a, c, { notBefore, exitBar, lastMove: this.lastMove, allowBlend })
        moves.set(c.song.id, m)
      }
      return m
    }
    const canBlend = (c: Candidate): boolean => allowBlend && blends(movesFor(c))
    const extra = allowBlend
      ? this.window(a.song.id, this.opts.lookahead).slice(this.opts.window).filter(canBlend)
      : []
    const pick = this.choose(
      a.song,
      (c) => (canBlend(c) ? this.weight(c, target) * BLEND_BONUS : this.weight(c, target)),
      extra
    )
    if (!pick) return null
    // A song that jumped the queue to blend gets its blend.
    const options = extra.includes(pick) ? movesFor(pick).filter((t) => t.bars > 0) : movesFor(pick)
    const transition = pickMove(a, pick, options, exitBar, rng)
    this.moved(transition.move, transition.bars > 0)
    return { song: pick.song, transition }
  }

  /** Shuffle's pick: the same choice, without a transition. */
  pickSong(currentId: string): LibrarySong | null {
    const current = this.byId.get(currentId)?.song ?? null
    const target = this.target()
    return this.choose(current, (c) => this.weight(c, target))?.song ?? null
  }
}
