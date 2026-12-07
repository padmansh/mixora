import type { Transition } from '@shared/mix/transition'
import type { Deck, Engine } from './engine'

/** Head start so the stretch nodes can compensate for their latency. */
export const LEAD_SECONDS = 0.4

/**
 * Schedules a planned transition. Every time in the plan is on A's clock, and
 * `toCtx` turns A time into AudioContext time. A must already be playing.
 */
export function scheduleTransition(
  engine: Engine,
  a: Deck,
  b: Deck,
  t: Transition,
  toCtx: (aTime: number) => number
): void {
  b.reset({ volume: 0, low: 1, echo: 0, wash: 0 })
  engine.setEchoDelay(t.echoDelay)
  for (const m of [...t.motion].sort((x, y) => x.at - y.at))
    (m.deck === 'a' ? a : b).move(toCtx(m.at), m)
  for (const x of t.automation) (x.deck === 'a' ? a : b).set(x.param, x.value, toCtx(x.at), x.curve)
  if (t.spin) a.backspin(toCtx(t.spin.at), t.spin.at, t.spin.seconds)
}

export interface Playback {
  /** Context time that corresponds to A time `t`. */
  toCtx: (t: number) => number
  /** A's song time now, on A's clock. */
  aNow: () => number
}

/**
 * For the lab: plays A from `preroll` seconds before the move, then runs the
 * transition. A plays at its own speed, so A time maps to context time by a
 * constant offset.
 */
export function playTransition(
  engine: Engine,
  a: Deck,
  b: Deck,
  t: Transition,
  preroll: number
): Playback {
  const ctx = engine.ctx
  const aFrom = Math.max(0, t.aStart - preroll)
  const t0 = ctx.currentTime + LEAD_SECONDS
  const toCtx = (time: number): number => t0 + (time - aFrom)
  a.reset({ volume: 1, low: 1, echo: 0, wash: 0 })
  a.play(t0, aFrom)
  scheduleTransition(engine, a, b, t, toCtx)
  return { toCtx, aNow: () => aFrom + (ctx.currentTime - t0) }
}
