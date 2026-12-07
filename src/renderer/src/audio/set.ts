import { useSyncExternalStore } from 'react'
import type { SongAnalysis } from '@shared/analysis'
import type { LibrarySong, SetCounts } from '@shared/ipc'
import { barTime, entryBar } from '@shared/mix/grid'
import {
  deckPosition,
  planShuffle,
  planSkip,
  type MoveKind,
  type Transition
} from '@shared/mix/transition'
import { getEngine, loadTrack, type Engine } from './engine'
import { LEAD_SECONDS, scheduleTransition } from './play'

// The set loop of section 7: play a song from its entry cue, ask the planner
// for the next move early, load the next song, run the move on the beat, and
// repeat with the new song. Skip and shuffle (section 10) replace the planned
// move with one that starts at the next bar line.

/** Ask for the next move this far ahead, so the next song has time to load. */
const PREP_SECONDS = 20
/** Fade at the end of the set, when every song has played. */
const FINAL_FADE = 3
/** Skip and shuffle are ignored this close to a move, and during it. */
const BUSY_BEFORE_MOVE = 1.5

export interface SetView {
  status: 'idle' | 'loading' | 'playing' | 'ending'
  now: LibrarySong | null
  next: LibrarySong | null
  move: MoveKind | null
  /** When the next move starts, as a Date.now() timestamp. */
  moveAt: number | null
  /** Skip or shuffle is preparing its move. */
  busy: boolean
  /** A move is about to start or under way; skip and shuffle wait for it. */
  mixing: boolean
  counts: SetCounts | null
  /** Songs this set has played, most recent first, not counting the one playing. */
  history: LibrarySong[]
  /** The audio is held; resume carries on from the same spot. */
  paused: boolean
  error: string | null
}

const IDLE: SetView = {
  status: 'idle',
  now: null,
  next: null,
  move: null,
  moveAt: null,
  busy: false,
  mixing: false,
  counts: null,
  history: [],
  paused: false,
  error: null
}

/** A song on a deck, with its analysis. */
interface Loaded {
  deck: 0 | 1
  song: LibrarySong
  analysis: SongAnalysis
}

/** The song playing now and how its song time maps to AudioContext time. */
interface Current extends Loaded {
  /** Context time at which the song was at `pos0`, playing at its own speed from then on. */
  ctx0: number
  pos0: number
}

/** A move that is scheduled, and the song it leads to. */
interface Scheduled {
  next: Loaded
  t: Transition
  toCtx: (aTime: number) => number
}

/** The playing song and the move planned out of it, on the playing song's clock. */
export interface TimelineView {
  song: LibrarySong
  analysis: SongAnalysis
  /** Song time heard now. */
  pos: number
  next: { song: LibrarySong; analysis: SongAnalysis; t: Transition } | null
}

/** One deck's state, for drawing its waveform. */
export interface DeckView {
  song: LibrarySong
  analysis: SongAnalysis
  /** Song time heard now. */
  pos: number
  /** Playback speed now. */
  rate: number
}

class SetPlayer {
  private view: SetView = IDLE
  private readonly listeners = new Set<() => void>()
  /** Bumped whenever the plan changes, so stale async steps and timers give up. */
  private run = 0
  private timers: number[] = []
  private cur: Current | null = null
  private scheduled: Scheduled | null = null
  private engine: Engine | null = null

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  readonly snapshot = (): SetView => this.view

  private update(patch: Partial<SetView>): void {
    this.view = { ...this.view, ...patch }
    this.listeners.forEach((fn) => fn())
  }

  /**
   * Run `fn` at context time `at`, unless the plan changes first. Checks the
   * context clock when it fires, so a pause (which stops that clock) delays it.
   */
  private at(e: Engine, at: number, run: number, fn: () => void): void {
    const arm = (): void => {
      const id = window.setTimeout(
        () => {
          if (run !== this.run) return
          if (e.ctx.currentTime < at - 0.005) arm()
          else fn()
        },
        Math.max(20, (at - e.ctx.currentTime) * 1000)
      )
      this.timers.push(id)
    }
    arm()
  }

  /** Invalidate everything in flight and return the new run number. */
  private newRun(): number {
    this.timers.forEach((id) => window.clearTimeout(id))
    this.timers = []
    this.scheduled = null
    return ++this.run
  }

  private fail(err: unknown): void {
    this.newRun()
    this.cur = null
    this.engine?.stopAll()
    this.update({ ...IDLE, error: err instanceof Error ? err.message : String(err) })
  }

  private async load(
    e: Engine,
    deck: 0 | 1,
    song: LibrarySong,
    run: number
  ): Promise<Loaded | null> {
    const [track, analysis] = await Promise.all([
      loadTrack(song.id),
      window.api.library.analysis(song.id)
    ])
    if (!analysis) throw new Error(`${song.title} has not been analysed`)
    if (run !== this.run) return null
    await e.decks[deck].load(track, analysis.loudness.lufs)
    return run === this.run ? { deck, song, analysis } : null
  }

  async start(song: LibrarySong): Promise<void> {
    const run = this.newRun()
    this.cur = null
    this.update({ ...IDLE, status: 'loading', now: song })
    try {
      const e = (this.engine = await getEngine())
      await e.ctx.resume()
      this.update({ paused: false })
      e.stopAll()
      const loaded = await this.load(e, 0, song, run)
      if (!loaded) return
      const ctx0 = e.ctx.currentTime + LEAD_SECONDS
      const pos0 = barTime(loaded.analysis, entryBar(loaded.analysis))
      const deck = e.decks[0]
      deck.reset({ volume: 1, low: 1, echo: 0, wash: 0 })
      deck.play(ctx0, pos0)
      this.cur = { ...loaded, ctx0, pos0 }
      const counts = await window.api.set.begin(song.id)
      this.update({ status: 'playing', counts })
      await this.prepareNext(e, run)
    } catch (err) {
      if (run === this.run) this.fail(err)
    }
  }

  stop(): void {
    this.newRun()
    this.cur = null
    this.engine?.stopAll()
    void this.engine?.ctx.resume()
    this.update(IDLE)
  }

  /** Hold everything, decks, effects and the set's own clock, until resume. */
  async pause(): Promise<void> {
    if (!this.engine || this.view.status === 'idle' || this.view.paused) return
    await this.engine.ctx.suspend()
    this.update({ paused: true })
  }

  async resume(): Promise<void> {
    if (!this.engine || !this.view.paused) return
    await this.engine.ctx.resume()
    this.update({ paused: false })
  }

  /** Forget the played list, so every song can come back. */
  async resetPlayed(): Promise<void> {
    const counts = await window.api.set.reset()
    if (this.cur) await window.api.set.begin(this.cur.song.id)
    this.update({ counts: this.cur ? { ...counts, played: counts.played + 1 } : counts })
  }

  /** True while a move is about to start or running. */
  private moving(e: Engine): boolean {
    const s = this.scheduled
    if (!s) return false
    return e.ctx.currentTime >= s.toCtx(s.t.aStart) - BUSY_BEFORE_MOVE
  }

  /** A's song time now, on its own clock. */
  private aNow(e: Engine): number {
    const cur = this.cur!
    return cur.pos0 + (e.ctx.currentTime - cur.ctx0)
  }

  /** Skip to the next song at the next bar line. */
  skip(): Promise<void> {
    return this.replace(async (e, cur, run, planned) => {
      // Use the song already loaded for the planned move, or ask for one.
      let next = planned
      if (!next) {
        const plan = await window.api.set.next(cur.song.id, this.aNow(e) + 4)
        if (!plan || run !== this.run) return null
        next = await this.load(e, other(cur.deck), plan.song, run)
      }
      return next && { next, t: planSkip(cur.analysis, next.analysis, this.aNow(e)) }
    })
  }

  /** Jump to a random song now, with a brake or a backspin. */
  shuffle(): Promise<void> {
    return this.replace(async (e, cur, run) => {
      const song = await window.api.set.random(cur.song.id)
      if (!song || run !== this.run) return null
      const next = await this.load(e, other(cur.deck), song, run)
      return (
        next && { next, t: planShuffle(cur.analysis, next.analysis, this.aNow(e), Math.random) }
      )
    })
  }

  /** Swap the planned move for another one, unless a move is already under way. */
  private async replace(
    make: (
      e: Engine,
      cur: Current,
      run: number,
      planned: Loaded | null
    ) => Promise<{ next: Loaded; t: Transition } | null>
  ): Promise<void> {
    const e = this.engine
    const cur = this.cur
    if (!e || !cur || this.view.status !== 'playing' || this.view.busy || this.view.paused) return
    if (this.moving(e)) return
    const planned = this.scheduled?.next ?? null
    const run = this.newRun()
    this.update({ busy: true })
    try {
      // Freeze both decks: the old plan's changes that have not happened are dropped.
      e.decks[cur.deck].cancelPending()
      const b = e.decks[other(cur.deck)]
      b.stop()
      b.reset({ volume: 0, low: 1, echo: 0, wash: 0 })
      const made = await make(e, cur, run, planned)
      if (made && run === this.run) await this.runTransition(e, run, made.next, made.t)
    } catch (err) {
      if (run === this.run) this.fail(err)
    } finally {
      if (run === this.run) this.update({ busy: false })
    }
  }

  private async prepareNext(e: Engine, run: number): Promise<void> {
    const cur = this.cur!
    const plan = await window.api.set.next(cur.song.id, this.aNow(e) + PREP_SECONDS)
    if (run !== this.run) return

    if (!plan) {
      // Every song has played: let this one reach its end, fade, and stop.
      const toCtx = (aTime: number): number => cur.ctx0 + (aTime - cur.pos0)
      const end = toCtx(cur.analysis.playable.end)
      const deck = e.decks[cur.deck]
      deck.set('volume', 1, end - FINAL_FADE, 'step')
      deck.set('volume', 0, end, 'ramp')
      deck.move(end + 0.05, { at: 0, deck: 'a', active: false })
      this.update({ status: 'ending', next: null, move: null, moveAt: null })
      this.at(e, end, run, () => this.stop())
      return
    }

    this.update({ next: plan.song, move: plan.transition.move })
    const next = await this.load(e, other(cur.deck), plan.song, run)
    if (!next) return
    await this.runTransition(e, run, next, plan.transition)
  }

  private async runTransition(e: Engine, run: number, next: Loaded, t: Transition): Promise<void> {
    const cur = this.cur!
    const toCtx = (aTime: number): number => cur.ctx0 + (aTime - cur.pos0)
    if (toCtx(t.aStart) < e.ctx.currentTime + 0.3) {
      // Loading ran late and the move would start in the past: plan again.
      return this.prepareNext(e, run)
    }
    scheduleTransition(e, e.decks[cur.deck], e.decks[next.deck], t, toCtx)
    this.scheduled = { next, t, toCtx }
    this.update({
      next: next.song,
      move: t.move,
      moveAt: Date.now() + (toCtx(t.aStart) - e.ctx.currentTime) * 1000
    })

    this.at(e, toCtx(t.aStart) - BUSY_BEFORE_MOVE, run, () => this.update({ mixing: true }))
    this.at(e, toCtx(t.bStartAt), run, () => {
      void window.api.set.begin(next.song.id).then((counts) => this.update({ counts }))
    })
    this.at(e, toCtx(t.aEnd), run, () =>
      this.update({
        now: next.song,
        next: null,
        move: null,
        moveAt: null,
        history: [cur.song, ...this.view.history]
      })
    )
    // Once B is alone at its own speed it becomes the song playing now.
    this.at(e, toCtx(t.settled) + 0.05, run, () => {
      this.scheduled = null
      this.update({ mixing: false })
      this.cur = {
        ...next,
        ctx0: toCtx(t.settled),
        pos0: deckPosition(t, 'b', t.settled) ?? t.bEntry
      }
      this.prepareNext(e, run).catch((err) => run === this.run && this.fail(err))
    })
  }

  /** Where each sounding deck is right now, for the waveforms. Outgoing first. */
  decks(): DeckView[] {
    const e = this.engine
    const cur = this.cur
    if (!e || !cur) return []
    const aTime = this.aNow(e)
    const s = this.scheduled
    if (!s || e.ctx.currentTime < s.toCtx(s.t.aStart) - 30) {
      return [{ song: cur.song, analysis: cur.analysis, pos: aTime, rate: 1 }]
    }
    const view = (deck: 'a' | 'b', l: Loaded): DeckView | null => {
      const pos = deckPosition(s.t, deck, aTime)
      if (pos === null) return null
      const ahead = deckPosition(s.t, deck, aTime + 0.05)
      const rate = ahead === null ? 1 : Math.max(0, (ahead - pos) / 0.05)
      return { song: l.song, analysis: l.analysis, pos, rate }
    }
    const out: DeckView[] = []
    const a = view('a', cur)
    if (a) out.push(a)
    // Before B starts, show where it will come in.
    const b = view('b', s.next) ?? {
      song: s.next.song,
      analysis: s.next.analysis,
      pos: s.t.bEntry - (s.t.bStartAt - aTime) * s.t.rate,
      rate: s.t.rate
    }
    out.push(b)
    return out
  }

  /** Seconds until the planned move starts, on the audio clock (so it holds while paused). */
  timeToMove(): number | null {
    const e = this.engine
    const s = this.scheduled
    if (!e || !s) return null
    return s.toCtx(s.t.aStart) - e.ctx.currentTime
  }

  /** The playing song, where it is, and the move planned out of it. */
  timeline(): TimelineView | null {
    const e = this.engine
    const cur = this.cur
    if (!e || !cur) return null
    const s = this.scheduled
    return {
      song: cur.song,
      analysis: cur.analysis,
      pos: this.aNow(e),
      next: s ? { song: s.next.song, analysis: s.next.analysis, t: s.t } : null
    }
  }

  /** Output level in dB, or -Infinity before the engine exists. */
  level(): number {
    return this.engine?.level() ?? -Infinity
  }

  /** The planned move in A's time, for marking it on the waveform. */
  plannedMove(): { t: Transition; aNow: number } | null {
    const e = this.engine
    if (!e || !this.cur || !this.scheduled) return null
    return { t: this.scheduled.t, aNow: this.aNow(e) }
  }
}

const other = (deck: 0 | 1): 0 | 1 => (deck === 0 ? 1 : 0)

export const setPlayer = new SetPlayer()

export function useSet(): SetView {
  return useSyncExternalStore(setPlayer.subscribe, setPlayer.snapshot)
}
