import { useEffect, useState } from 'react'
import type { SongAnalysis } from '@shared/analysis'
import { djUrl, type LibrarySong } from '@shared/ipc'
import { barTime, entryBar } from '@shared/mix/grid'
import type { KeyRelation } from '@shared/mix/keys'
import { bangerness } from '@shared/mix/planner'
import { MOVE_NAMES } from '@shared/mix/transition'
import { setPlayer, useSet, type SetView } from '../audio/set'
import { Search } from '../home/Search'
import { AppBar } from '../ui/AppBar'
import { Icon, type IconName } from '../ui/Icon'
import { useClock } from '../useClock'
import { Timeline } from './Timeline'
import { useAnalysis } from './useAnalysis'

// The mix screen: transport in the bar; the queue, the two decks with the
// move between them, and an inspector with everything the analysis and the
// planner know; the timeline along the bottom. With no set, the decks are quiet.

const iconBtn =
  'grid h-11 w-11 cursor-pointer place-items-center rounded-[10px] border-0 bg-transparent text-stardust hover:bg-white/5 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent'
const RUNWAY = 24

const KEY_TEXT: Record<KeyRelation, string> = {
  same: 'Same key',
  neighbour: 'Neighbour key',
  relative: 'Relative key',
  clash: 'Key clash',
  unknown: 'Unknown'
}

type Analysis = SongAnalysis | null

function mmss(sec: number, pad = false): string {
  const s = Math.max(0, Math.round(sec))
  const m = String(Math.floor(s / 60))
  return `${pad ? m.padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`
}

const pct = (v: number): string => `${Math.round(v * 100)}%`
const mean = (xs: number[]): number => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0)
const keyName = (a: Analysis): string =>
  a ? `${a.key.key} ${a.key.scale === 'major' ? 'MAJ' : 'MIN'}` : 'KEY'

/** A random analysed song to start from, bangers more likely. */
function randomStart(songs: LibrarySong[]): LibrarySong | null {
  const ready = songs.filter((s) => s.status === 'ready')
  let r = Math.random() * ready.reduce((sum, s) => sum + bangerness(s), 0)
  return ready.find((s) => (r -= bangerness(s)) <= 0) ?? ready[0] ?? null
}

function PanelHead({
  title,
  children
}: {
  title: string
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-orbit px-4">
      <h2 className="m-0 text-[11px] font-semibold tracking-[0.2em] text-dust">{title}</h2>
      {children}
    </div>
  )
}

// ---------------- the bar ----------------

/** Elapsed, length and time left of the playing song. */
function SongClock(): React.JSX.Element {
  useClock(250)
  const tl = setPlayer.timeline()
  return (
    <div className="flex items-baseline gap-2 rounded-[10px] border border-orbit bg-deck px-3.5 py-2.5 tabular-nums">
      <span className="text-xl leading-none font-semibold">{mmss(tl?.pos ?? 0, true)}</span>
      <span className="text-[13px] text-dust">/ {mmss(tl?.analysis.durationSec ?? 0, true)}</span>
      <span className="text-[13px] text-halo">
        −{mmss(tl ? tl.analysis.playable.end - tl.pos : 0)}
      </span>
    </div>
  )
}

/** Output level as a row of segments; the last few light in the accent. */
function Meter(): React.JSX.Element {
  useClock(100)
  const db = Math.max(-60, setPlayer.level())
  const lit = Math.round(((db + 60) / 60) * 14)
  return (
    <div className="flex items-center gap-2.5" title={`Output ${db.toFixed(0)} dB`}>
      <Icon name="output" className="h-[18px] w-[18px] text-dust" />
      <div role="img" aria-label="Output level" className="flex items-center gap-0.5">
        {Array.from({ length: 14 }, (_, i) => (
          <span
            key={i}
            className={`h-3.5 w-1 rounded-[1px] ${i < 11 ? 'bg-stardust' : 'bg-halo'}`}
            style={{ opacity: i < lit ? 1 : 0.2 }}
          />
        ))}
      </div>
    </div>
  )
}

function Transport({ set }: { set: SetView }): React.JSX.Element {
  const blocked = set.status !== 'playing' || set.busy || set.mixing || set.paused
  return (
    <div role="group" aria-label="Transport" className="flex items-center gap-1.5">
      <button type="button" aria-label="Stop" className={iconBtn} onClick={() => setPlayer.stop()}>
        <Icon name="stop" />
      </button>
      <button
        type="button"
        aria-label={set.paused ? 'Play' : 'Pause'}
        disabled={set.status === 'loading'}
        onClick={() => void (set.paused ? setPlayer.resume() : setPlayer.pause())}
        className="grid h-12 w-12 cursor-pointer place-items-center rounded-full border-0 bg-stardust text-void disabled:opacity-40"
      >
        <Icon name={set.paused ? 'play' : 'pause'} className="h-5 w-5" strokeWidth={2.4} />
      </button>
      <button
        type="button"
        aria-label="Skip to next track"
        className={iconBtn}
        disabled={blocked}
        onClick={() => void setPlayer.skip()}
      >
        <Icon name="skip" />
      </button>
      <button
        type="button"
        aria-label="Shuffle"
        className={iconBtn}
        disabled={blocked}
        onClick={() => void setPlayer.shuffle()}
      >
        <Icon name="shuffle" />
      </button>
      <div className="ml-2">
        <SongClock />
      </div>
    </div>
  )
}

// ---------------- queue ----------------

function QueueRow(props: {
  song: LibrarySong
  icon: IconName
  iconClass: string
  selected?: boolean
  dim?: boolean
}): React.JSX.Element {
  const s = props.song
  return (
    <div
      className={`grid min-h-[52px] grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-1.5 ${props.selected ? 'bg-stardust/[0.08]' : ''} ${props.dim ? 'opacity-60' : ''}`}
    >
      <Icon
        name={props.icon}
        className={`h-[18px] w-[18px] ${props.iconClass}`}
        strokeWidth={props.icon === 'playing' ? 2 : undefined}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-semibold">{s.title}</span>
        <span className="truncate text-xs text-mist">{s.artist}</span>
      </div>
      <div className="flex flex-col items-end gap-0.5 text-xs tabular-nums">
        <span>{s.bpm?.toFixed(1) ?? '—'}</span>
        <span className="text-dust">{s.camelot ?? '—'}</span>
      </div>
    </div>
  )
}

const groupLabel = 'px-4 pt-3 pb-1.5 text-[11px] font-semibold tracking-[0.16em] text-dust'

function Queue({ set, total }: { set: SetView; total: number }): React.JSX.Element {
  const counts = set.counts
  return (
    <aside
      aria-label="Queue"
      className="flex min-w-0 flex-[1_1_260px] flex-col border-r border-orbit bg-nebula"
    >
      <PanelHead title="QUEUE">
        <span className="text-xs text-dust tabular-nums">{total} songs</span>
      </PanelHead>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className={groupLabel}>{set.status === 'loading' ? 'LOADING' : 'NOW PLAYING'}</div>
        {set.now && <QueueRow song={set.now} icon="playing" iconClass="text-halo" />}
        <div className={groupLabel}>UP NEXT</div>
        {set.next ? (
          <QueueRow song={set.next} icon="vinyl" iconClass="text-mist" selected />
        ) : (
          <div className="px-4 py-2 text-xs text-dust">
            {set.status === 'ending' ? 'Nothing: every song has played.' : 'Planning…'}
          </div>
        )}
        {set.history.length > 0 && (
          <>
            <div className={groupLabel}>PLAYED</div>
            {set.history.map((s, i) => (
              <QueueRow key={`${s.id}-${i}`} song={s} icon="vinyl" iconClass="text-dust" dim />
            ))}
          </>
        )}
      </div>
      <div className="flex items-center gap-3 border-t border-orbit px-4 py-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-xs text-mist">
            <span className="text-stardust tabular-nums">
              {counts ? `${counts.played} / ${counts.total}` : '—'}
            </span>{' '}
            played
          </span>
          <span aria-hidden="true" className="block h-[3px] rounded-[3px] bg-orbit">
            <span
              className="block h-full min-w-[3px] rounded-[3px] bg-stardust"
              style={{ width: counts ? pct(counts.played / Math.max(1, counts.total)) : 0 }}
            />
          </span>
        </div>
        <button
          type="button"
          aria-label="Reset played list"
          title="Reset played list"
          onClick={() => void setPlayer.resetPlayed()}
          className="grid h-11 w-11 cursor-pointer place-items-center rounded-[10px] border border-orbit bg-transparent text-stardust hover:bg-white/5"
        >
          <Icon name="reset" />
        </button>
      </div>
    </aside>
  )
}

// ---------------- decks ----------------

/** A record on a deck: fine grooves, a fixed glint, and the cover as its turning label. */
function DeckRecord({
  song,
  spinning
}: {
  song: LibrarySong | null
  spinning: boolean
}): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      className="relative grid h-[clamp(168px,24vh,300px)] w-[clamp(168px,24vh,300px)] shrink-0 place-items-center overflow-hidden rounded-full border border-[#2E2E34] bg-[repeating-radial-gradient(circle_at_50%_50%,#1A1A1E_0,#1A1A1E_2px,#0C0C0E_2px,#0C0C0E_4px)]"
    >
      <div className="absolute inset-0 rounded-full bg-[conic-gradient(from_20deg,rgba(237,232,223,0)_0deg,rgba(237,232,223,0.14)_30deg,rgba(237,232,223,0)_60deg,rgba(237,232,223,0)_180deg,rgba(237,232,223,0.14)_210deg,rgba(237,232,223,0)_240deg)]" />
      <div
        className={`animate-spin-record relative h-[38%] w-[38%] overflow-hidden rounded-full bg-orbit shadow-[0_0_0_3px_#0A0A0C] [animation-duration:3.2s] ${spinning ? '' : '[animation-play-state:paused]'}`}
      >
        {song && (
          <img
            key={song.id}
            src={djUrl.art(song.id)}
            alt=""
            className="h-full w-full object-cover"
          />
        )}
        <span className="absolute top-1/2 left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-void" />
      </div>
    </div>
  )
}

function Deck(props: {
  tag: string
  tagClass: string
  song: LibrarySong | null
  analysis: Analysis
  spinning: boolean
  order: string
}): React.JSX.Element {
  const { song: s, analysis: a } = props
  const stats = [
    { v: (a?.tempo.bpm ?? s?.bpm)?.toFixed(1) ?? '—', l: 'BPM' },
    { v: a?.key.camelot ?? s?.camelot ?? '—', l: keyName(a) },
    { v: s?.durationSec ? mmss(a?.durationSec ?? s.durationSec) : '—', l: 'LENGTH' }
  ]
  return (
    <div className={`flex min-w-0 flex-col items-center gap-3.5 text-center ${props.order}`}>
      <DeckRecord song={s} spinning={props.spinning} />
      <div className="flex max-w-full min-w-0 flex-col items-center gap-1">
        <span className={`text-[11px] font-semibold tracking-[0.18em] ${props.tagClass}`}>
          {props.tag}
        </span>
        <span className="font-display max-w-full truncate text-[22px] leading-tight font-semibold">
          {s?.title ?? '—'}
        </span>
        <span className="max-w-full truncate text-[13px] text-mist">{s?.artist ?? ' '}</span>
      </div>
      <div className="flex gap-[22px] tabular-nums">
        {stats.map((st) => (
          <div key={st.l} className="flex flex-col items-center gap-0.5">
            <span className="text-xl leading-tight font-medium">{st.v}</span>
            <span className="text-[11px] tracking-[0.12em] text-dust">{st.l}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Between the decks: the countdown, and a runway that fills from A's entry to the move. */
function NextMove({
  set,
  nowA,
  nextA
}: {
  set: SetView
  nowA: Analysis
  nextA: Analysis
}): React.JSX.Element {
  const tl = setPlayer.timeline()
  const t = tl?.next?.t
  const wait = setPlayer.timeToMove()
  const bar = (4 * 60) / (nowA?.tempo.bpm ?? 120)
  const barsLeft = wait !== null ? Math.max(0, Math.ceil(wait / bar)) : null
  const from = nowA ? barTime(nowA, entryBar(nowA)) : 0
  const progress =
    tl && t ? Math.min(1, Math.max(0, (tl.pos - from) / Math.max(1, t.aStart - from))) : 0
  const lit = Math.round(progress * RUNWAY)
  const mixing = set.mixing && wait !== null && wait <= 0
  const label = 'text-[11px] font-semibold tracking-[0.2em] text-dust'

  return (
    <div className="order-2 flex w-[208px] flex-col items-center gap-3.5 text-center">
      {set.status === 'ending' ? (
        <>
          <span className={label}>LAST SONG</span>
          <span className="text-[13px] text-mist">
            Every song has played. This one plays out and the set ends.
          </span>
        </>
      ) : !set.move ? (
        <>
          <span className={label}>NEXT MOVE</span>
          <span className="text-[13px] text-mist">
            {set.status === 'loading' ? 'Loading…' : 'Planning…'}
          </span>
        </>
      ) : (
        <>
          <span className={label}>
            {mixing ? 'MIXING' : set.paused ? 'PAUSED · NEXT MOVE IN' : 'NEXT MOVE IN'}
          </span>
          <span className="font-display text-[60px] leading-[0.9] font-medium tracking-[-0.01em] tabular-nums">
            {mixing ? 'Now' : wait !== null ? mmss(wait) : '…'}
          </span>
          <div
            role="img"
            aria-label={
              barsLeft !== null ? `${barsLeft} bars until deck B comes in` : 'Loading the next song'
            }
            className="flex w-full flex-col gap-2"
          >
            <div className="flex h-[18px] items-end gap-[3px]">
              {Array.from({ length: RUNWAY }, (_, i) => (
                <span
                  key={i}
                  className={`flex-1 rounded-[1px] ${i < lit || mixing ? 'bg-halo' : 'bg-[#3A3A40]'}`}
                  style={{ height: i % 4 === 0 ? 18 : 10 }}
                />
              ))}
            </div>
            <div className="flex justify-between text-[11px] text-dust tabular-nums">
              <span className="font-semibold text-halo">A</span>
              <span>
                {mixing ? 'blending' : barsLeft !== null ? `${barsLeft} bars` : 'loading'}
              </span>
              <span className="font-semibold text-mist">B</span>
            </div>
          </div>
          <div className="flex flex-col items-center gap-0.5">
            <span className="font-semibold text-halo">{MOVE_NAMES[set.move]}</span>
            <span className="text-xs text-dust tabular-nums">
              {nowA?.key.camelot ?? '—'} → {nextA?.key.camelot ?? set.next?.camelot ?? '—'}
              {t ? ` · ${t.bars ? `${t.bars}-bar overlap` : 'no overlap'}` : ''}
            </span>
          </div>
        </>
      )}
    </div>
  )
}

function Decks({
  set,
  nowA,
  nextA
}: {
  set: SetView
  nowA: Analysis
  nextA: Analysis
}): React.JSX.Element {
  const sounding = (set.status === 'playing' || set.status === 'ending') && !set.paused
  return (
    <section aria-label="Decks" className="flex min-w-0 flex-[999_1_560px] flex-col bg-deck">
      <PanelHead title="DECKS">
        <span className="text-xs text-dust tabular-nums">
          {nowA ? `Master ${nowA.tempo.bpm.toFixed(1)} BPM` : ''}
        </span>
      </PanelHead>
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6 px-7 py-5">
        <Deck
          order="order-1"
          tag={set.status === 'loading' ? 'A · LOADING' : 'A · NOW PLAYING'}
          tagClass="text-halo"
          song={set.now}
          analysis={nowA}
          spinning={sounding}
        />
        <NextMove set={set} nowA={nowA} nextA={nextA} />
        <Deck
          order="order-3"
          tag={set.mixing ? 'B · MIXING IN' : 'B · UP NEXT'}
          tagClass="text-mist"
          song={set.next}
          analysis={nextA}
          spinning={set.mixing && !set.paused}
        />
      </div>
    </section>
  )
}

// ---------------- inspector ----------------

function Row({
  icon,
  label,
  value
}: {
  icon: IconName
  label: string
  value: string
}): React.JSX.Element {
  return (
    <div className="flex min-h-10 items-center gap-2.5 border-t border-orbit-soft text-[13px]">
      <Icon name={icon} className="h-4 w-4 text-dust" />
      <dt className="flex-1 text-mist">{label}</dt>
      <dd className="m-0 text-right tabular-nums">{value}</dd>
    </div>
  )
}

/** Everything the analysis says about one song. */
function SongFacts({ title, a }: { title: string; a: SongAnalysis }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[11px] font-semibold tracking-[0.16em] text-dust">{title}</span>
      <dl className="m-0 flex flex-col">
        <Row
          icon="output"
          label="Loudness"
          value={`${a.loudness.lufs.toFixed(1)} LUFS · ${a.loudness.peakDb.toFixed(1)} dB pk`}
        />
        <Row icon="tempo" label="Tempo drift" value={`${a.tempo.driftPct.toFixed(1)}%`} />
        <Row icon="vocals" label="Sung bars" value={pct(mean(a.bars.vocal))} />
        <Row
          icon="cue"
          label="Mixable intro · outro"
          value={`${a.playable.introBars} · ${a.playable.outroBars} bars`}
        />
        <Row icon="grid" label="Beat trackers agree" value={pct(a.confidence.beatAgreement)} />
        <Row icon="waveform" label="Downbeats agree" value={pct(a.confidence.downbeatAgreement)} />
        <Row
          icon="library"
          label="Sections"
          value={`${a.sections.length} · ${pct(a.confidence.sections)} sure`}
        />
        <Row icon="drop" label="Drops" value={String(a.drops.length)} />
        <Row
          icon="hook"
          label="Hooks"
          value={String(a.cues.filter((c) => c.type === 'hook').length)}
        />
        <Row icon="locked" label="Beat" value={a.playable.steadyBeat ? 'Steady' : 'Loose'} />
      </dl>
      {a.flags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {a.flags.map((f) => (
            <span
              key={f}
              className="rounded-full border border-orbit px-2.5 py-0.5 text-[11px] text-halo"
            >
              {f.replace(/-/g, ' ')}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function Inspector({
  set,
  nowA,
  nextA
}: {
  set: SetView
  nowA: Analysis
  nextA: Analysis
}): React.JSX.Element {
  const t = setPlayer.timeline()?.next?.t
  const c = t?.checks
  const wait = setPlayer.timeToMove()
  return (
    <aside
      aria-label="Inspector"
      className="flex min-w-0 flex-[1_1_300px] flex-col border-l border-orbit bg-nebula"
    >
      <PanelHead title="INSPECTOR" />
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 py-[18px]">
        {set.move && set.now && set.next && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold tracking-[0.16em] text-dust">
                NEXT TRANSITION
              </span>
              <span className="font-display text-xl leading-tight font-semibold text-halo">
                {MOVE_NAMES[set.move]}
              </span>
              <span className="text-[13px] text-mist">
                {set.now.title} → {set.next.title}
              </span>
              {t && (
                <span className="text-xs text-dust tabular-nums">
                  Starts at {mmss(t.aStart)}
                  {wait !== null && wait > 0 ? ` · in ${mmss(wait)}` : ''}
                </span>
              )}
            </div>
            {c && t && (
              <dl className="m-0 flex flex-col">
                <Row
                  icon="tempo"
                  label="Tempo"
                  value={`${c.tempoGapPct >= 0 ? '+' : ''}${c.tempoGapPct.toFixed(1)}%${c.timeFactor !== 1 ? ` · ×${c.timeFactor}` : ''}`}
                />
                <Row icon="key" label="Key" value={KEY_TEXT[c.key]} />
                <Row
                  icon="grid"
                  label="Beat grid"
                  value={`${c.gridOk ? 'Locked' : 'Loose'} · ${c.aFitMs.toFixed(0)}/${c.bFitMs.toFixed(0)} ms`}
                />
                <Row icon="waveform" label="Downbeats" value={c.downbeatOk ? 'Agree' : 'Unsure'} />
                <Row icon="overlap" label="Overlap" value={t.bars ? `${t.bars} bars` : 'None'} />
                <Row icon="vocals" label="Vocals together" value={`${c.vocalOverlapBars} bars`} />
                <Row
                  icon="cue"
                  label="Room out · in"
                  value={`${c.aRoomBars} · ${c.bRoomBars} bars`}
                />
                {Math.abs(t.rate - 1) > 0.001 && (
                  <Row icon="tempo" label="Deck B speed" value={`${(t.rate * 100).toFixed(1)}%`} />
                )}
              </dl>
            )}
          </div>
        )}
        {nowA && <SongFacts title="NOW PLAYING" a={nowA} />}
        {nextA && <SongFacts title="UP NEXT" a={nextA} />}
      </div>
    </aside>
  )
}

// ---------------- screen ----------------

function Quiet({ songs }: { songs: LibrarySong[] }): React.JSX.Element {
  const pill =
    'flex min-h-12 cursor-pointer items-center gap-2.5 rounded-full border border-orbit bg-nebula px-[22px] text-[15px] font-medium text-stardust no-underline hover:bg-orbit disabled:cursor-default disabled:opacity-40'
  return (
    <main className="flex flex-col items-center justify-center gap-7 bg-deck px-6 py-12 text-center">
      <svg aria-hidden="true" viewBox="0 0 100 100" className="h-[188px] w-[188px] opacity-90">
        <circle cx="50" cy="50" r="50" fill="#26262B" />
        <path
          d="M57.3 8.6A42 42 0 0 1 91.4 42.7M42.7 91.4A42 42 0 0 1 8.6 57.3M56.1 15.5A35 35 0 0 1 84.5 43.9M43.9 84.5A35 35 0 0 1 15.5 56.1M54.9 22.4A28 28 0 0 1 77.6 45.1M45.1 77.6A28 28 0 0 1 22.4 54.9"
          fill="none"
          stroke="#0A0A0C"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="50" cy="50" r="20" fill="#3A3A40" />
        <circle cx="50" cy="50" r="4.5" fill="#0A0A0C" />
      </svg>
      <div className="flex max-w-[420px] flex-col items-center gap-2.5">
        <h1 className="font-display m-0 text-[30px] leading-tight font-semibold">
          The decks are quiet
        </h1>
        <p className="m-0 text-[15px] leading-[1.55] text-mist">
          Search for a song or pick one in your library to start a set.
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <a href="#/" className={pill}>
          <Icon name="home" />
          Home
        </a>
        <button
          type="button"
          className={pill}
          disabled={!songs.length}
          onClick={() => {
            const s = randomStart(songs)
            if (s) void setPlayer.start(s)
          }}
        >
          <Icon name="shuffle" />
          Random set
        </button>
      </div>
    </main>
  )
}

function Dj(): React.JSX.Element {
  const set = useSet()
  useClock(500)
  const [songs, setSongs] = useState<LibrarySong[]>([])
  useEffect(() => {
    void window.api.library.list().then((l) => setSongs(l.songs))
  }, [])

  const nowA = useAnalysis(set.now?.id)
  const nextA = useAnalysis(set.next?.id)
  const idle = set.status === 'idle'

  return (
    <div
      className={`grid h-full bg-void ${idle ? 'grid-rows-[auto_auto_minmax(0,1fr)]' : 'grid-rows-[auto_auto_minmax(0,1fr)_auto]'}`}
    >
      <AppBar current="Mix">
        <div className="min-w-0 flex-1" />
        {!idle && <Transport set={set} />}
        <div className="min-w-0 flex-1" />
        {!idle && <Meter />}
        <Search
          collapsible
          className="w-[280px]"
          songs={songs}
          hint="Enter to start a set"
          onPick={(i) => {
            const s = songs[i]
            if (s?.status === 'ready') void setPlayer.start(s)
          }}
        />
      </AppBar>

      <div>
        {set.error && (
          <div
            role="alert"
            className="flex items-center gap-3 border-b border-orbit bg-nebula px-4 py-1 text-[13px] text-mist"
          >
            <span className="flex-1">{set.error}</span>
            <button
              type="button"
              aria-label="Dismiss"
              className={iconBtn}
              onClick={() => setPlayer.stop()}
            >
              <Icon name="close" />
            </button>
          </div>
        )}
      </div>

      {idle ? (
        <Quiet songs={songs} />
      ) : (
        <div className="flex min-h-0 overflow-hidden">
          <Queue set={set} total={set.counts?.total ?? songs.length} />
          <Decks set={set} nowA={nowA} nextA={nextA} />
          <Inspector set={set} nowA={nowA} nextA={nextA} />
        </div>
      )}

      {!idle && (
        <Timeline
          aStatus={set.status === 'loading' ? 'Loading' : set.paused ? 'Paused' : 'Playing'}
          bStatus={set.mixing ? 'Mixing in' : set.next ? 'Cued' : '—'}
        />
      )}
    </div>
  )
}

export default Dj
