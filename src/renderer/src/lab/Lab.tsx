import { useEffect, useMemo, useRef, useState } from 'react'
import type { SongAnalysis } from '@shared/analysis'
import type { LibrarySong } from '@shared/ipc'
import { exitCandidates } from '@shared/mix/exits'
import { barTime, entryBar } from '@shared/mix/grid'
import {
  deckPosition,
  planBackspin,
  planBassSwap,
  planBrake,
  planCut,
  planEchoOut,
  planIntroLoop,
  planRoll,
  type Transition
} from '@shared/mix/transition'
import { getEngine, loadTrack, type Engine, type Track } from '../audio/engine'
import { setPlayer } from '../audio/set'
import { playTransition, type Playback } from '../audio/play'
import { AppBar } from '../ui/AppBar'

// A test bench for transitions: pick two songs, an exit and a move, and listen.

type Move =
  'swap16' | 'swap8' | 'swap4' | 'loop16' | 'loop8' | 'cut' | 'echo' | 'roll' | 'brake' | 'backspin'
const MOVES: { id: Move; label: string }[] = [
  { id: 'swap16', label: 'Bass swap · 16 bars' },
  { id: 'swap8', label: 'Bass swap · 8 bars' },
  { id: 'swap4', label: 'Bass swap · 4 bars' },
  { id: 'loop16', label: 'Intro loop · 16 bars' },
  { id: 'loop8', label: 'Intro loop · 8 bars' },
  { id: 'cut', label: 'Cut on the one' },
  { id: 'echo', label: 'Echo out' },
  { id: 'roll', label: 'Loop roll into reverb wash' },
  { id: 'brake', label: 'Brake' },
  { id: 'backspin', label: 'Backspin' }
]
const PREROLL_BARS = [4, 8, 16]
const GOOD = 0.8

function time(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Bar index (from 1, like a DJ counts) of song time `t`. */
function barAt(a: SongAnalysis, t: number): number {
  let i = 0
  while (i + 1 < a.bars.start.length && a.bars.start[i + 1] <= t) i++
  return i + 1
}

function sectionAt(a: SongAnalysis, bar: number): string {
  return a.sections.find((s) => bar >= s.startBar && bar < s.endBar)?.label ?? ''
}

function plan(a: SongAnalysis, b: SongAnalysis, exit: number, move: Move): Transition {
  switch (move) {
    case 'swap16':
      return planBassSwap(a, b, exit, 16)
    case 'swap8':
      return planBassSwap(a, b, exit, 8)
    case 'swap4':
      return planBassSwap(a, b, exit, 4)
    case 'loop16':
      return planIntroLoop(a, b, exit, 16)
    case 'loop8':
      return planIntroLoop(a, b, exit, 8)
    case 'cut':
      return planCut(a, b, exit)
    case 'echo':
      return planEchoOut(a, b, exit)
    case 'roll':
      return planRoll(a, b, exit)
    case 'brake':
      return planBrake(a, b, exit)
    case 'backspin':
      return planBackspin(a, b, exit)
  }
}

const tracks = new Map<string, Promise<Track>>()
function track(id: string): Promise<Track> {
  if (!tracks.has(id)) {
    // Each decoded song is about 80 MB, so keep only the last few.
    if (tracks.size >= 4) tracks.delete(tracks.keys().next().value!)
    const p = loadTrack(id)
    p.catch(() => tracks.delete(id))
    tracks.set(id, p)
  }
  return tracks.get(id)!
}

function Picker(props: {
  label: string
  songs: LibrarySong[]
  value: LibrarySong | null
  onChange: (s: LibrarySong) => void
}): React.JSX.Element {
  const [q, setQ] = useState('')
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const hits = needle
      ? props.songs.filter((s) => `${s.title} ${s.artist}`.toLowerCase().includes(needle))
      : props.songs
    return hits.slice(0, 200)
  }, [q, props.songs])
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="text-xs tracking-wide uppercase opacity-50">{props.label}</div>
      <input
        className="rounded-md border border-white/15 bg-white/5 px-3 py-2 outline-none focus:border-white/40"
        placeholder="Search title or artist"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <ul className="m-0 h-56 list-none overflow-y-auto rounded-md border border-white/10 p-0">
        {shown.map((s) => (
          <li key={s.id}>
            <button
              className={`flex w-full items-baseline justify-between gap-3 px-3 py-1.5 text-left hover:bg-white/10 ${
                props.value?.id === s.id ? 'bg-white/15' : ''
              }`}
              onClick={() => props.onChange(s)}
            >
              <span className="truncate">
                {s.title} <span className="opacity-50">· {s.artist}</span>
              </span>
              <span className="shrink-0 text-xs tabular-nums opacity-60">
                {s.bpm?.toFixed(0)} · {s.camelot}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SongFacts({ s }: { s: SongAnalysis | null }): React.JSX.Element {
  if (!s) return <div className="h-14 opacity-40">Pick a song</div>
  const c = s.confidence
  const tone = (v: number): string =>
    v >= GOOD ? '' : v >= 0.5 ? 'text-amber-300' : 'text-red-400'
  return (
    <div className="grid h-14 grid-cols-5 gap-2 text-sm tabular-nums">
      <Fact label="BPM" value={s.tempo.bpm.toFixed(1)} />
      <Fact label="Key" value={s.key.camelot} />
      <Fact label="Beats" value={c.beats.toFixed(2)} className={tone(c.beats)} />
      <Fact label="Downbeat" value={c.downbeat.toFixed(2)} className={tone(c.downbeat)} />
      <Fact label="Entry" value={`bar ${entryBar(s) + 1}`} />
    </div>
  )
}

function Fact(props: { label: string; value: string; className?: string }): React.JSX.Element {
  return (
    <div className="flex flex-col">
      <span className="text-[11px] tracking-wide uppercase opacity-50">{props.label}</span>
      <span className={props.className}>{props.value}</span>
    </div>
  )
}

function Lab({ songs }: { songs: LibrarySong[] }): React.JSX.Element {
  const ready = useMemo(() => songs.filter((s) => s.status === 'ready'), [songs])
  const [pick, setPick] = useState<{ a: LibrarySong | null; b: LibrarySong | null }>({
    a: null,
    b: null
  })
  const [an, setAn] = useState<{ a: SongAnalysis | null; b: SongAnalysis | null }>({
    a: null,
    b: null
  })
  const [exit, setExit] = useState<number | null>(null)
  const [move, setMove] = useState<Move>('swap16')
  const [preroll, setPreroll] = useState(8)
  const [status, setStatus] = useState('')
  const [live, setLive] = useState<string>('')
  const engine = useRef<Engine | null>(null)
  const playback = useRef<Playback | null>(null)

  const choose = async (side: 'a' | 'b', s: LibrarySong): Promise<void> => {
    setPick((p) => ({ ...p, [side]: s }))
    setAn((p) => ({ ...p, [side]: null }))
    try {
      const x = await window.api.library.analysis(s.id)
      setAn((p) => ({ ...p, [side]: x }))
      if (side === 'a') setExit(null)
      setStatus(x ? '' : `No analysis found for ${s.title}`)
      track(s.id).catch(() => {}) // start decoding early; play() reports failures
    } catch (err) {
      // Usually the main process is older than this screen: restart `npm run dev`.
      setStatus(`Could not load ${s.title}: ${err instanceof Error ? err.message : err}`)
    }
  }

  const exits = useMemo(() => (an.a ? exitCandidates(an.a) : []), [an.a])
  const exitBar = exit ?? exits[0] ?? null
  const t = useMemo(
    () => (an.a && an.b && exitBar !== null ? plan(an.a, an.b, exitBar, move) : null),
    [an.a, an.b, exitBar, move]
  )

  const randomPair = (): void => {
    const good = ready.filter((s) => s.bpm)
    const a = good[Math.floor(Math.random() * good.length)]
    const near = good.filter(
      (s) => s.id !== a.id && s.artist !== a.artist && Math.abs(s.bpm! / a.bpm! - 1) < 0.05
    )
    const b = near[Math.floor(Math.random() * near.length)] ?? good[0]
    void choose('a', a)
    void choose('b', b)
  }

  // Bumped by every play and stop, so a play still loading knows it was cancelled.
  const attempt = useRef(0)

  const stop = (): void => {
    attempt.current++
    engine.current?.stopAll()
    playback.current = null
    setStatus('')
  }

  const play = async (): Promise<void> => {
    if (!t || !an.a || !an.b || !pick.a || !pick.b) return
    setPlayer.stop()
    stop()
    const mine = attempt.current
    setStatus('Loading audio…')
    try {
      const e = await getEngine()
      engine.current = e
      await e.ctx.resume()
      const [ta, tb] = await Promise.all([track(pick.a.id), track(pick.b.id)])
      const [da, db] = e.decks
      await Promise.all([da.load(ta, an.a.loudness.lufs), db.load(tb, an.b.loudness.lufs)])
      if (mine !== attempt.current) return
      const bar = 240 / an.a.tempo.bpm
      playback.current = playTransition(e, da, db, t, preroll * bar)
      setStatus('')
    } catch (err) {
      setStatus(String(err))
    }
  }

  // Live readout of where both songs are.
  useEffect(() => {
    const tick = (): void => {
      const p = playback.current
      const e = engine.current
      if (e && !p) setLive(`Stopped · ${e.level().toFixed(0)} dB`)
      if (p && t && an.a && an.b && e) {
        {
          const aT = p.aNow()
          const aPos = e.decks[0].position
          const bT = e.decks[1].position
          // How far B is from where the plan says it should be, against A's real position.
          const expected = deckPosition(t, 'b', aPos)
          const err = expected === null ? NaN : ((bT - expected) / t.rate) * 1000
          const locked = t.bars > 0 && aT > t.bStartAt + 0.2 && aT < t.aEnd && Math.abs(err) < 200
          const sync = locked ? ` · sync ${err.toFixed(0)} ms` : ''
          const phase =
            aT < t.aStart
              ? `${time(t.aStart - aT)} to the move`
              : aT < t.aEnd
                ? 'in the move'
                : 'B on its own'
          const bBar =
            aT >= t.bStartAt
              ? `B bar ${barAt(an.b!, bT)} (${sectionAt(an.b!, barAt(an.b!, bT) - 1)})`
              : ''
          setLive(
            `A bar ${barAt(an.a!, aT)} · ${phase} · ${bBar}${sync} · ${e.level().toFixed(0)} dB`
          )
        }
      }
    }
    // Ten times a second is plenty to read, and keeps the song lists from re-rendering every frame.
    const id = window.setInterval(tick, 100)
    return () => window.clearInterval(id)
  }, [t, an.a, an.b])

  useEffect(() => () => stop(), [])

  const c = t?.checks
  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto px-6 pt-6 pb-6">
      <div className="flex items-baseline justify-between">
        <h1 className="m-0 text-xl font-medium">Mixing lab</h1>
        <div className="flex gap-3">
          <button className="rounded-full border border-white/30 px-4 py-1.5" onClick={randomPair}>
            Random pair
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-6">
        <div className="flex flex-col gap-3">
          <Picker
            label="Playing now (A)"
            songs={ready}
            value={pick.a}
            onChange={(s) => void choose('a', s)}
          />
          <SongFacts s={an.a} />
        </div>
        <div className="flex flex-col gap-3">
          <Picker
            label="Coming in (B)"
            songs={ready}
            value={pick.b}
            onChange={(s) => void choose('b', s)}
          />
          <SongFacts s={an.b} />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-6">
        <label className="flex flex-col gap-1">
          <span className="text-xs tracking-wide uppercase opacity-50">Move</span>
          <select
            className="rounded-md border border-white/15 bg-panel px-3 py-2"
            value={move}
            onChange={(e) => setMove(e.target.value as Move)}
          >
            {MOVES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs tracking-wide uppercase opacity-50">A leaves at</span>
          <select
            className="rounded-md border border-white/15 bg-panel px-3 py-2"
            value={exitBar ?? ''}
            onChange={(e) => setExit(Number(e.target.value))}
            disabled={!an.a}
          >
            {an.a &&
              exits.map((bar) => (
                <option key={bar} value={bar}>
                  bar {bar + 1} · {time(barTime(an.a!, bar))} · end of{' '}
                  {sectionAt(an.a!, bar - 1) || 'song'}
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs tracking-wide uppercase opacity-50">
            Start A before the move
          </span>
          <select
            className="rounded-md border border-white/15 bg-panel px-3 py-2"
            value={preroll}
            onChange={(e) => setPreroll(Number(e.target.value))}
          >
            {PREROLL_BARS.map((n) => (
              <option key={n} value={n}>
                {n} bars
              </option>
            ))}
          </select>
        </label>
        <button
          className="rounded-full bg-paper px-6 py-2 font-medium text-ink disabled:opacity-30"
          disabled={!t}
          onClick={() => void play()}
        >
          Play transition
        </button>
        <button className="rounded-full border border-white/30 px-6 py-2" onClick={stop}>
          Stop
        </button>
        <span className="opacity-60">{status}</span>
      </div>

      {t && c && (
        <div className="grid grid-cols-[1fr_1fr] gap-6 rounded-lg border border-white/10 p-4">
          <dl className="m-0 grid grid-cols-3 gap-3 text-sm tabular-nums">
            <Fact
              label="B speed"
              value={`${c.tempoGapPct >= 0 ? '+' : ''}${c.tempoGapPct.toFixed(1)}%${c.timeFactor !== 1 ? ` (×${c.timeFactor})` : ''}`}
            />
            <Fact label="Keys" value={`${an.a!.key.camelot} → ${an.b!.key.camelot} · ${c.key}`} />
            <Fact label="Overlap" value={t.bars ? `${t.bars} bars` : 'none'} />
            <Fact
              label="Beat fit A / B"
              value={t.bars ? `${c.aFitMs.toFixed(0)} / ${c.bFitMs.toFixed(0)} ms` : '—'}
            />
            <Fact label="Both singing" value={t.bars ? `${c.vocalOverlapBars} bars` : '—'} />
            <Fact label="Room A / B" value={`${c.aRoomBars} / ${c.bRoomBars} bars`} />
          </dl>
          <div className="flex flex-col gap-1 text-sm">
            {c.broken.length === 0 ? (
              <span className="opacity-60">No rule broken.</span>
            ) : (
              c.broken.map((w) => (
                <span key={w} className="text-amber-300">
                  {w}
                </span>
              ))
            )}
          </div>
        </div>
      )}

      <div className="min-h-6 tabular-nums opacity-80">{live}</div>
    </div>
  )
}

function LabPage(): React.JSX.Element {
  const [songs, setSongs] = useState<LibrarySong[] | null>(null)
  useEffect(() => {
    void window.api.library.list().then((l) => setSongs(l.songs))
  }, [])
  return (
    <div className="flex h-full flex-col">
      <AppBar current="Lab" />
      <div className="min-h-0 flex-1">
        {songs ? <Lab songs={songs} /> : <div className="p-12 text-dust">Loading library…</div>}
      </div>
    </div>
  )
}

export default LabPage
