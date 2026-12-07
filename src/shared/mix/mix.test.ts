import { describe, expect, it } from 'vitest'
import type { SongAnalysis } from '../analysis'
import { exitCandidates, earliestExit } from './exits'
import { localGrid } from './grid'
import { keyRelation } from './keys'
import type { LibrarySong } from '../ipc'
import { pairMoves, type Candidate } from './planner'
import { SetSession, energyLevels, spreadShuffle, tempoBand, waveTarget } from './session'
import {
  deckPosition,
  planBackspin,
  planShuffle,
  planSkip,
  planBassSwap,
  planBrake,
  planEchoOut,
  planIntroLoop,
  planRoll
} from './transition'

/** A steady song: `bars` bars at `bpm`, starting at `offset`, vocals on the listed bars. */
function song(over: {
  bpm: number
  bars?: number
  offset?: number
  sung?: (bar: number) => boolean
  camelot?: string
  entry?: number
}): SongAnalysis {
  const { bpm, bars = 100, offset = 1, sung = () => false, camelot = '8A', entry = 4 } = over
  const p = 60 / bpm
  const beats = Array.from({ length: bars * 4 }, (_, i) => offset + i * p)
  const start = Array.from({ length: bars }, (_, i) => offset + i * 4 * p)
  const zeros = start.map(() => 0)
  return {
    version: 2,
    id: 'x',
    durationSec: offset + bars * 4 * p + 2,
    tempo: { bpm, offset, driftPct: 0, residualMs: 0 },
    beats,
    beatPositions: beats.map((_, i) => (i % 4) + 1),
    vocalBeats: beats.map((_, i) => (sung(Math.floor(i / 4)) ? '1' : '0')).join(''),
    bars: {
      start,
      end: offset + bars * 4 * p,
      mixDb: zeros,
      drumsDb: zeros,
      bassDb: zeros,
      vocalsDb: zeros,
      energy: zeros,
      vocal: start.map((_, i) => (sung(i) ? 1 : 0)),
      drums: zeros
    },
    key: { key: 'A', scale: 'minor', camelot, strength: 1 },
    loudness: { lufs: -14, peakDb: -1 },
    sections: [
      { label: 'intro', startBar: 0, endBar: 8, start: 0, end: 0 },
      { label: 'chorus', startBar: 8, endBar: 24, start: 0, end: 0 },
      { label: 'verse', startBar: 24, endBar: 56, start: 0, end: 0 },
      { label: 'chorus', startBar: 56, endBar: 72, start: 0, end: 0 },
      { label: 'outro', startBar: 72, endBar: bars, start: 0, end: 0 }
    ],
    breakdowns: [],
    buildups: [],
    drops: [],
    playable: {
      startBar: entry,
      endBar: bars - 4,
      start: 0,
      end: 0,
      introBars: 0,
      outroBars: 0,
      steadyBeat: true
    },
    cues: [{ type: 'entry', bar: entry, time: start[entry], auto: true }],
    waveform: { file: 'waveform.bin', pointsPerSecond: 172, points: 0, bands: [] },
    confidence: {
      beats: 0.9,
      downbeat: 0.9,
      sections: 0.9,
      beatAgreement: 1,
      downbeatAgreement: 1
    },
    flags: []
  }
}

describe('keyRelation', () => {
  it('knows friendly and clashing keys', () => {
    expect(keyRelation('8A', '8A')).toBe('same')
    expect(keyRelation('8A', '8B')).toBe('relative')
    expect(keyRelation('8A', '9A')).toBe('neighbour')
    expect(keyRelation('12B', '1B')).toBe('neighbour')
    expect(keyRelation('8A', '10A')).toBe('clash')
    expect(keyRelation('8A', '9B')).toBe('clash')
    expect(keyRelation('', '9B')).toBe('unknown')
  })
})

describe('localGrid', () => {
  it('recovers a steady tempo exactly', () => {
    const g = localGrid(song({ bpm: 120 }), 10, 33)
    expect(g.period).toBeCloseTo(0.5, 9)
    expect(g.maxErrMs).toBeLessThan(1e-6)
  })
})

describe('exits', () => {
  it('waits 90 seconds and through the first chorus, then uses section starts', () => {
    // 120 BPM: 2 s per bar. Entry bar 4 at 9 s, so 90 s later is bar 49.
    const a = song({ bpm: 120 })
    expect(earliestExit(a)).toBe(49)
    expect(exitCandidates(a)).toEqual([56, 72, 96])
  })

  it('never leaves inside a buildup or before the drop phrase ends', () => {
    const a = song({ bpm: 120 })
    a.buildups = [{ startBar: 52, dropBar: 56, start: 0, drop: 0 }]
    expect(exitCandidates(a)).toEqual([72, 96])
  })
})

describe('planBassSwap', () => {
  it('locks B to A so their beats land together', () => {
    const a = song({ bpm: 120 })
    const b = song({ bpm: 125, offset: 3 })
    const t = planBassSwap(a, b, 72, 16)
    expect(t.rate).toBeCloseTo(0.96, 6)
    expect(t.checks.tempoGapPct).toBeCloseTo(-4, 4)
    // B's 8th beat after its entry plays at A's 8th beat after the blend starts.
    const bBeat = b.beats[4 * 4 + 8]
    const heardAt = t.bStartAt + (bBeat - t.bEntry) / t.rate
    expect(heardAt).toBeCloseTo(a.beats[(72 - 16) * 4 + 8], 6)
    expect(t.aEnd).toBeCloseTo(a.bars.start[72], 6)
    expect(t.checks.broken).toEqual([])
  })

  it('swaps the basses halfway, on a downbeat', () => {
    const t = planBassSwap(song({ bpm: 120 }), song({ bpm: 120 }), 72, 16)
    const swaps = t.automation.filter((x) => x.param === 'low' && x.at > t.bStartAt)
    expect(swaps.map((x) => [x.deck, x.value])).toEqual([
      ['a', 0],
      ['b', 1]
    ])
    expect(swaps[0].at).toBeCloseTo(song({ bpm: 120 }).bars.start[64], 6)
  })

  it('matches a half-time song at double speed instead of stretching it 50%', () => {
    const t = planBassSwap(song({ bpm: 128 }), song({ bpm: 66 }), 72, 8)
    expect(t.checks.timeFactor).toBe(2)
    expect(Math.abs(t.checks.tempoGapPct)).toBeLessThan(4)
  })

  it('counts bars where both songs sing, and warns on clashing keys', () => {
    const a = song({ bpm: 120, sung: (bar) => bar < 68 })
    const b = song({ bpm: 120, sung: (bar) => bar >= 10, camelot: '3B' })
    const t = planBassSwap(a, b, 72, 16)
    // A sings bars 56-67 and B sings from its bar 10, which plays under A's bar 62.
    expect(t.checks.vocalOverlapBars).toBe(6)
    expect(t.checks.aRoomBars).toBe(4)
    expect(t.checks.bRoomBars).toBe(6)
    expect(t.checks.broken.some((w) => w.includes('clash'))).toBe(true)
    expect(t.checks.broken.some((w) => w.includes('overlap'))).toBe(true)
  })
})

describe('planEchoOut', () => {
  it('echoes A last beat and starts B on the exit downbeat at its own speed', () => {
    const a = song({ bpm: 120 })
    const t = planEchoOut(a, song({ bpm: 90 }), 72)
    expect(t.rate).toBe(1)
    expect(t.echoDelay).toBeCloseTo(0.5, 6)
    expect(t.bStartAt).toBeCloseTo(a.bars.start[72], 6)
    expect(t.automation.find((x) => x.param === 'echo' && x.value === 1)?.at).toBeCloseTo(
      t.aEnd - 0.5,
      6
    )
  })

  it('fades B in under the echo over two of its own bars, bass held back', () => {
    const t = planEchoOut(song({ bpm: 120 }), song({ bpm: 90 }), 72)
    const bLow = t.automation.filter((x) => x.deck === 'b' && x.param === 'low')
    expect(bLow.map((x) => x.value)).toEqual([0, 1])
    expect(bLow[1].at - t.aEnd).toBeCloseTo(2 * (240 / 90), 6)
    expect(t.settled).toBeCloseTo(bLow[1].at, 6)
  })
})

describe('planIntroLoop', () => {
  it('loops B intro under A and lets it go on the last pass', () => {
    const a = song({ bpm: 120 })
    const b = song({ bpm: 120, offset: 3, sung: (bar) => bar >= 8 })
    b.cues.push({ type: 'loop', bar: 4, time: b.bars.start[4], bars: 4, auto: true })
    const t = planIntroLoop(a, b, 72, 16)
    expect(t.checks.broken).toEqual([])
    const loopStart = b.bars.start[4]
    // Five A bars in, B is one bar into its second pass of the loop.
    expect(deckPosition(t, 'b', a.bars.start[56 + 5])).toBeCloseTo(b.bars.start[5], 6)
    // At A's exit the last pass has just played through, so B is past its loop.
    expect(deckPosition(t, 'b', t.aEnd)).toBeCloseTo(loopStart + 8, 6)
  })
})

describe('planRoll and planBrake', () => {
  it('rolls ever-shorter loops of A in its last four bars', () => {
    const a = song({ bpm: 120 })
    const t = planRoll(a, song({ bpm: 90 }), 72)
    const r = a.bars.start[68]
    expect(t.aEnd).toBeCloseTo(a.bars.start[72], 6)
    // In the last eighth-bar loop, A only ever plays the first 0.25 s of bar 70.
    const p = deckPosition(t, 'a', t.aEnd - 0.01)!
    expect(p - r).toBeGreaterThanOrEqual(0)
    expect(p - r).toBeLessThan(0.25)
  })

  it('brings B in a bar before A ends, under the wash', () => {
    const a = song({ bpm: 120 })
    const t = planRoll(a, song({ bpm: 90 }), 72)
    expect(t.bStartAt).toBeCloseTo(t.aEnd - 240 / 90, 6)
    expect(t.motion.find((m) => m.deck === 'a' && m.active === false)?.at).toBeGreaterThan(t.aEnd)
  })

  it('falls back to a plain wash when the beats are unreliable', () => {
    const a = song({ bpm: 120 })
    a.confidence.beatAgreement = 0.5
    expect(
      planRoll(a, song({ bpm: 90 }), 72).motion.filter((m) => m.deck === 'a' && m.loopEnd)
    ).toEqual([])
  })

  it('brakes A to almost nothing with the pitch falling', () => {
    const t = planBrake(song({ bpm: 120 }), song({ bpm: 90 }), 72)
    const last = t.motion.filter((m) => m.deck === 'a' && m.rate !== undefined).at(-1)!
    expect(last.rate).toBeLessThan(0.1)
    expect(last.semitones).toBeLessThan(-36)
  })
})

describe('pairMoves', () => {
  const cand = (id: string, a: SongAnalysis): Candidate => ({
    song: {
      id,
      title: id,
      artist: id,
      album: '',
      year: 2020,
      language: 'bollywood',
      durationSec: 200,
      art: null,
      status: 'ready'
    },
    analysis: a
  })
  const a = cand('a', song({ bpm: 120, sung: (bar) => bar < 70 }))
  const opts = { notBefore: 0, exitBar: 72, lastMove: null, allowBlend: true }

  it('offers a blend when tempo, beats and keys pass', () => {
    const moves = pairMoves(a, cand('b', song({ bpm: 121, sung: (bar) => bar >= 12 })), opts)
    expect(moves.map((t) => t.move)).toContain('bass-swap')
  })

  it('never blends clashing keys', () => {
    const b = cand('b', song({ bpm: 121, camelot: '2B', sung: (bar) => bar >= 12 }))
    expect(pairMoves(a, b, opts).every((t) => t.bars === 0)).toBe(true)
  })

  it('only offers moves that need no sync when the tempos are far apart', () => {
    const moves = pairMoves(a, cand('b', song({ bpm: 160 })), opts)
    expect(moves.map((t) => t.move).sort()).toEqual(['cut', 'echo-out', 'roll'])
  })

  it('leaves out blends when the set needs a jump, and a highlight just used', () => {
    const b = cand('b', song({ bpm: 121, sung: (bar) => bar >= 12 }))
    const moves = pairMoves(a, b, { ...opts, allowBlend: false, lastMove: 'roll' })
    expect(moves.map((t) => t.move).sort()).toEqual(['cut', 'echo-out'])
  })
})

describe('SetSession', () => {
  const STYLES = ['bollywood', 'punjabi', 'south'] as const
  const lib = (i: number): LibrarySong => ({
    id: `s${i}`,
    title: `s${i}`,
    artist: `Artist ${i}`,
    album: '',
    year: 1990 + (i % 30),
    language: 'bollywood',
    durationSec: 200,
    art: null,
    status: 'ready',
    banger: 0.5 + (i % 6) / 10,
    style: STYLES[i % 3]
  })
  const pool = (n: number, bpm = (i: number): number => 100 + (i % 5) * 9): Candidate[] =>
    Array.from({ length: n }, (_, i) => ({ song: lib(i), analysis: song({ bpm: bpm(i) }) }))
  /** A seeded random source, so the tests are repeatable. */
  const seeded = (seed: number) => (): number =>
    ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646

  it('plays every song once, then ends the set', () => {
    const p = pool(30)
    const s = new SetSession(p, { window: 8, peak: 2, lookahead: 8, rng: seeded(1) })
    let a = p[0]
    const seen = new Set<string>()
    for (;;) {
      s.begin(a.song.id)
      seen.add(a.song.id)
      const c = s.next(a, 0)
      if (!c) break
      expect(seen.has(c.song.id)).toBe(false)
      a = s.candidate(c.song.id)!
    }
    expect(seen.size).toBe(30)
  })

  it('only picks from the front of the queue, leaving out the current artist', () => {
    const p = pool(40)
    const s = new SetSession(p, { window: 5, peak: 2, lookahead: 5, rng: seeded(2) })
    s.begin('s0')
    const front = s.window('s0').map((c) => c.song.id)
    expect(front).toHaveLength(5)
    expect(front).not.toContain('s0')
    expect(front).toContain(s.next(p[0], 0)!.song.id)
  })

  it('spreads each style evenly through the queue', () => {
    const songs = pool(60).map((c) => c.song)
    const q = spreadShuffle(songs, seeded(3))
    const style = (id: string): string => songs.find((x) => x.id === id)!.style!
    let run = 1
    let longest = 1
    for (let i = 1; i < q.length; i++)
      longest = Math.max(longest, (run = style(q[i]) === style(q[i - 1]) ? run + 1 : 1))
    expect(longest).toBeLessThanOrEqual(2)
  })

  it('ranks energy by bangerness and opens on a peak, then breathes and builds back', () => {
    const lv = energyLevels(pool(12).map((c) => c.song))
    expect(lv.get('s5')!).toBeGreaterThan(lv.get('s0')!)
    const wave = Array.from({ length: 18 }, (_, i) => waveTarget(i, 6))
    expect(wave.slice(0, 6).every((x) => x === Math.max(...wave))).toBe(true)
    expect(wave[10]).toBeLessThan(wave[6])
    expect(wave[17]).toBeGreaterThan(wave[11])
    expect(waveTarget(18, 6)).toBe(wave[0])
    // About a third of the time at each level.
    const share = (lo: number, hi: number): number =>
      wave.filter((x) => x >= lo && x < hi).length / 18
    for (const [lo, hi] of [
      [0, 1 / 3],
      [1 / 3, 2 / 3],
      [2 / 3, 1]
    ]) {
      expect(share(lo, hi)).toBeGreaterThan(0.25)
      expect(share(lo, hi)).toBeLessThan(0.42)
    }
  })

  it('folds half and double time into the same tempo band', () => {
    expect(tempoBand(64)).toBe(tempoBand(128))
    expect(tempoBand(170)).toBe(tempoBand(85))
  })

  it('jumps after three blends in a row', () => {
    const p = pool(40, () => 120)
    const s = new SetSession(p, { window: 40, peak: 2, lookahead: 40, rng: seeded(4) })
    for (let i = 0; i < 3; i++) s.moved('bass-swap', true)
    s.begin('s0')
    expect(s.next(p[0], 0)!.transition.bars).toBe(0)
  })
})

describe('skip and shuffle', () => {
  it('skips with a 4-bar blend from the next bar line when the pair allows it', () => {
    const a = song({ bpm: 120 })
    // 120 BPM: bar n starts at 1 + 2n s. At 30.5 s the next bar line is bar 15 (31 s).
    const t = planSkip(a, song({ bpm: 121 }), 30.5 - 0.8)
    expect(t.move).toBe('bass-swap')
    expect(t.bars).toBe(4)
    expect(t.aStart).toBeCloseTo(31, 6)
  })

  it('skips with an echo out when a blend would break a rule', () => {
    const t = planSkip(song({ bpm: 120 }), song({ bpm: 150 }), 29.7)
    expect(t.move).toBe('echo-out')
    expect(t.aEnd).toBeCloseTo(31, 6)
  })

  it('shuffles with a brake or a backspin over the next bar', () => {
    const a = song({ bpm: 120 })
    const brake = planShuffle(a, song({ bpm: 90 }), 29.7, () => 0.2)
    const spin = planShuffle(a, song({ bpm: 90 }), 29.7, () => 0.8)
    expect(brake.move).toBe('brake')
    expect(spin.move).toBe('backspin')
    expect(spin.spin?.at).toBeCloseTo(31, 6)
    expect(spin.aEnd).toBeCloseTo(33, 6)
    expect(deckPosition(spin, 'a', 32)).toBeNull()
    expect(planBackspin(a, song({ bpm: 90 }), 16).bStartAt).toBeCloseTo(33, 6)
  })
})
