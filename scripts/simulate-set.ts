// Plays sets on paper: the real session and planner over the real library, no audio.
//   npm run simulate                          one set of up to 200 songs, with the moves it picks
//   npm run simulate -- 454                   a whole library's worth
//   npm run simulate -- --window 16 --peak 4  other session settings
//   npm run simulate -- --runs 40             40 full sets: how evenly songs spread over the set

import { readFileSync } from 'fs'
import { join } from 'path'
import type { LibrarySong } from '../src/shared/ipc'
import { barTime, entryBar } from '../src/shared/mix/grid'
import { bangerness, type Candidate } from '../src/shared/mix/planner'
import {
  DEFAULT_SESSION,
  SetSession,
  energyLevels,
  tempoBand,
  waveTarget
} from '../src/shared/mix/session'
import { MOVE_NAMES } from '../src/shared/mix/transition'

const data = process.env['MIXORA_DATA'] ?? join(process.cwd(), 'data')
const args = process.argv.slice(2)
const flag = (name: string, fallback: number): number => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? Number(args[i + 1]) : fallback
}
const runs = flag('runs', 0)
const window = flag('window', DEFAULT_SESSION.window)
const peak = flag('peak', DEFAULT_SESSION.peak)
const lookahead = flag('lookahead', DEFAULT_SESSION.lookahead)
const limit = Number(
  args.find((x, i) => /^\d+$/.test(x) && !args[i - 1]?.startsWith('--')) ?? (runs ? 1e9 : 200)
)

const lib = JSON.parse(readFileSync(join(data, 'library.json'), 'utf8')) as { songs: LibrarySong[] }
const pool: Candidate[] = lib.songs
  .filter((s) => s.status === 'ready')
  .map((song) => {
    const analysis = JSON.parse(readFileSync(join(data, 'songs', song.id, 'analysis.json'), 'utf8'))
    delete analysis.raw
    return { song, analysis }
  })
const levels = energyLevels(pool.map((c) => c.song))

interface Step {
  c: Candidate
  move: string
  synced: boolean
  stretch: number
  key: string
  seconds: number
}

/** One set from a random first song until `limit` songs or the library runs out. */
function playSet(): { steps: Step[]; planMs: number } {
  const session = new SetSession(pool, { window, peak, lookahead })
  let a = pool[Math.floor(Math.random() * pool.length)]
  const steps: Step[] = []
  let planMs = 0
  while (steps.length < limit) {
    session.begin(a.song.id)
    const start = barTime(a.analysis, entryBar(a.analysis))
    const t0 = performance.now()
    const c = session.next(a, start + 20)
    planMs += performance.now() - t0
    if (!c) {
      steps.push({ c: a, move: '', synced: false, stretch: 0, key: '', seconds: 0 })
      break
    }
    const t = c.transition
    steps.push({
      c: a,
      move: MOVE_NAMES[t.move] + (t.bars ? `, ${t.bars} bars` : ''),
      synced: t.bars > 0,
      stretch: Math.abs(t.checks.tempoGapPct),
      key: t.checks.key,
      seconds: t.aEnd - start
    })
    a = session.candidate(c.song.id)!
  }
  return { steps, planMs }
}

const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length)
const longestRun = (xs: (string | number)[]): number => {
  let best = 0
  let run = 0
  xs.forEach((x, i) => (best = Math.max(best, (run = i && x === xs[i - 1] ? run + 1 : 1))))
  return best
}
const pad = (s: string | number, n: number): string => String(s).padStart(n)

/** Variety, blends and energy for one set. */
function describe(steps: Step[]): string[] {
  const moved = steps.filter((s) => s.move)
  const blends = moved.filter((s) => s.synced)
  const peakSteps = steps.filter((_, i) => waveTarget(i, peak) > 2 / 3)
  const lowSteps = steps.filter((_, i) => waveTarget(i, peak) < 1 / 3)
  const lvl = (s: Step): number => levels.get(s.c.song.id) ?? 0.5
  return [
    `beat-synced blends: ${((100 * blends.length) / moved.length).toFixed(0)}%, average stretch ${mean(blends.map((s) => s.stretch)).toFixed(1)}%, key clashes in blends: ${blends.filter((s) => s.key === 'clash').length}`,
    `longest run: blends ${longestRun(moved.map((s) => (s.synced ? 1 : Math.random())))}, same style ${longestRun(steps.map((s) => s.c.song.style ?? ''))} (other than Bollywood ${longestRun(steps.map((s, i) => (s.c.song.style && s.c.song.style !== 'bollywood' ? s.c.song.style : i)))}), same tempo band ${longestRun(steps.map((s) => tempoBand(s.c.analysis.tempo.bpm)))}`,
    `energy level (0-1, by bangerness rank): ${mean(peakSteps.map(lvl)).toFixed(2)} at peaks, ${mean(lowSteps.map(lvl)).toFixed(2)} at the low points`
  ]
}

if (!runs) {
  const { steps, planMs } = playSet()
  const n = steps.length
  for (const s of steps.slice(0, 18))
    console.log(
      `${pad(waveTarget(steps.indexOf(s), peak).toFixed(2), 4)}  ${pad((levels.get(s.c.song.id) ?? 0).toFixed(2), 4)}  ${(s.c.song.style ?? '').padEnd(9)} ${pad(Math.round(s.c.analysis.tempo.bpm), 3)} BPM  ${s.c.song.title.slice(0, 34).padEnd(34)}  ${s.move}`
    )
  console.log('target level style       tempo    song                                -> move out\n')
  const seconds = steps.reduce((t, s) => t + s.seconds, 0)
  console.log(
    `window ${window}, peak ${peak}, lookahead ${lookahead}: ${n} songs, ${(seconds / 3600).toFixed(1)} h, planning ${(planMs / n).toFixed(1)} ms per move`
  )
  for (const line of describe(steps)) console.log(line)
  const half = Math.ceil(n / 2)
  const avg = (xs: Step[]): string => mean(xs.map((s) => bangerness(s.c.song))).toFixed(2)
  console.log(
    `bangerness: first half ${avg(steps.slice(0, half))}, second half ${avg(steps.slice(half))}`
  )
  const moves = new Map<string, number>()
  for (const s of steps) if (s.move) moves.set(s.move, (moves.get(s.move) ?? 0) + 1)
  console.log('\nmoves:')
  for (const [name, count] of [...moves].sort((x, y) => y[1] - x[1]))
    console.log(`  ${pad(count, 4)}  ${pad(((100 * count) / n).toFixed(0), 3)}%  ${name}`)
} else {
  // Where each song lands, as a fraction of the set (0 = first, 1 = last).
  const where = new Map<string, number[]>(pool.map((c) => [c.song.id, []]))
  const lines: string[][] = []
  for (let r = 0; r < runs; r++) {
    const { steps } = playSet()
    steps.forEach((s, i) => where.get(s.c.song.id)!.push(i / (steps.length - 1)))
    lines.push(describe(steps))
  }
  const means = [...where.values()].map(mean)
  const sd = Math.sqrt(mean(means.map((m) => (m - 0.5) ** 2)))
  // With a perfectly random order a song's average place over `runs` sets still
  // wobbles by about 0.289 / sqrt(runs); 1.0x that is as even as it gets.
  const ideal = 0.289 / Math.sqrt(runs)
  const third = (lo: number, hi: number): string => {
    const ids = pool.filter((c) => {
      const l = levels.get(c.song.id)!
      return l >= lo && l < hi
    })
    const firstQuarter = mean(
      ids.map((c) => mean(where.get(c.song.id)!.map((p) => (p < 0.25 ? 1 : 0))))
    )
    return `${(100 * firstQuarter).toFixed(0)}%`
  }
  console.log(
    `window ${window}, peak ${peak}, lookahead ${lookahead}, ${runs} full sets of ${pool.length} songs`
  )
  console.log(
    `spread of each song's average place: ${(sd / ideal).toFixed(2)}x a perfectly random order (1.00 = as even as possible)`
  )
  console.log(
    `songs whose average place is in the first or last fifth: ${means.filter((m) => m < 0.2 || m > 0.8).length}`
  )
  console.log(
    `share of plays in the first quarter: bottom third ${third(0, 1 / 3)}, middle third ${third(1 / 3, 2 / 3)}, top third ${third(2 / 3, 1.01)} (25% = even)`
  )
  console.log('per set, averaged:')
  const nums = lines[0].map((_, k) => lines.map((l) => l[k]))
  for (const group of nums) {
    // Average every number in the line across runs, keeping the words of the first run.
    const parsed = group.map((l) => (l.match(/[\d.]+/g) ?? []).map(Number))
    let k = 0
    console.log(
      '  ' +
        group[0].replace(/[\d.]+/g, () => {
          const v = mean(parsed.map((p) => p[k]))
          k++
          return Number.isInteger(v) ? String(v) : v.toFixed(2)
        })
    )
  }
}
