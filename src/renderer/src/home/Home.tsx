import { useEffect, useRef, useState } from 'react'
import { djUrl, type Library, type LibrarySong } from '@shared/ipc'
import { MOVE_NAMES } from '@shared/mix/transition'
import { setPlayer, useSet } from '../audio/set'
import { Icon, type IconName } from '../ui/Icon'
import { Logo } from '../ui/Logo'
import { Nav } from '../ui/Nav'
import { SPLASH_MS, Splash } from '../ui/Splash'
import { useClock } from '../useClock'
import { createRecord, type RecordHandle } from './record'
import { Search } from './Search'

/** When the app started, so the splash counts its minimum from launch. */
const appStart = performance.now()
/** The splash is for launch only; later visits fade the record in as soon as it is built. */
let launched = false
/** The library as read at launch, so coming back from another screen skips the read. */
let cachedLibrary: Library | null = null

const roundBtn =
  'grid h-12 w-12 cursor-pointer place-items-center rounded-full border border-orbit bg-nebula text-stardust transition-[opacity,background-color] duration-500 hover:bg-orbit'

/** A round figure for the header: 454 reads "450+"; small libraries stay exact. */
function roughCount(n: number): string {
  if (n < 50) return n ? String(n) : ''
  const r = Math.floor(n / 50) * 50
  return r === n ? String(n) : `${r}+`
}

function formatLength(sec: number | null): string {
  if (!sec) return '—'
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function Stat({
  icon,
  label,
  value
}: {
  icon: IconName
  label: string
  value: string
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-orbit bg-deck p-3">
      <span className="flex items-center gap-1.5 text-[11px] tracking-[0.14em] text-dust">
        <Icon name={icon} className="h-3.5 w-3.5" />
        {label}
      </span>
      <span className="text-xl leading-tight font-medium tabular-nums">{value}</span>
    </div>
  )
}

function Line({
  icon,
  children,
  dim
}: {
  icon: IconName
  children: React.ReactNode
  dim?: boolean
}): React.JSX.Element {
  return (
    <div
      className={`flex items-start gap-2.5 text-[13px] leading-[1.45] ${dim ? 'text-dust' : 'text-mist'}`}
    >
      <Icon name={icon} className="mt-px h-4 w-4 text-dust" />
      <span>{children}</span>
    </div>
  )
}

/** What the set is doing, in the middle of the footer while a set runs. */
function NowPlaying(): React.JSX.Element | null {
  const set = useSet()
  useClock()
  if (set.status === 'idle' && !set.error) return null
  const wait = setPlayer.timeToMove()
  return (
    <div className="flex max-w-[min(620px,calc(100vw-520px))] min-w-0 items-center gap-3 rounded-full border border-orbit bg-nebula py-1 pr-1 pl-4">
      {set.error ? (
        <span className="truncate text-[13px] text-red-300">{set.error}</span>
      ) : (
        <a
          href="#/dj"
          className="flex min-w-0 items-center gap-2.5 text-[13px] text-stardust no-underline"
          title="Open the mix screen"
        >
          <Icon name="playing" className="h-[18px] w-[18px] text-halo" strokeWidth={2} />
          <span className="truncate">
            {set.status === 'loading' ? 'Loading ' : ''}
            <b className="font-semibold">{set.now?.title}</b>
            <span className="text-mist"> · {set.now?.artist}</span>
            {set.next && set.move && (
              <span className="text-dust">
                {'  →  '}
                {set.next.title} · {MOVE_NAMES[set.move]}
                {wait !== null && wait > 0 ? ` in ${formatLength(wait)}` : ''}
              </span>
            )}
          </span>
        </a>
      )}
      <button
        type="button"
        aria-label={set.error ? 'Close' : 'Stop the set'}
        onClick={() => setPlayer.stop()}
        className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-orbit text-stardust hover:bg-dust/40"
      >
        <Icon name={set.error ? 'close' : 'stop'} className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

function Home(): React.JSX.Element {
  const [library, setLibrary] = useState<Library | null>(cachedLibrary)
  const [splash] = useState(() => !launched)
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)
  const [splashDone, setSplashDone] = useState(
    () => !splash || performance.now() - appStart >= SPLASH_MS
  )
  const [away, setAway] = useState(false)
  const [flying, setFlying] = useState(false)
  const [now, setNow] = useState(0)
  const [card, setCard] = useState<{ index: number; open: boolean }>({ index: 0, open: false })
  const set = useSet()

  const stage = useRef<HTMLDivElement>(null)
  const hud = useRef<HTMLDivElement>(null)
  const cardEl = useRef<HTMLElement>(null)
  const searchEl = useRef<HTMLDivElement>(null)
  const record = useRef<RecordHandle | null>(null)

  useEffect(() => {
    if (splashDone) return
    const t = setTimeout(() => setSplashDone(true), SPLASH_MS - (performance.now() - appStart))
    return () => clearTimeout(t)
  }, [splashDone])

  useEffect(() => {
    launched = true
    if (cachedLibrary) return
    window.api.library
      .list()
      .then((lib) => setLibrary((cachedLibrary = lib)))
      .catch(() => setFailed(true))
  }, [])

  useEffect(() => {
    if (!library?.songs.length || !stage.current || !hud.current) return
    let disposed = false
    createRecord({
      container: stage.current,
      hud: hud.current,
      songs: library.songs,
      atlas: library.atlas,
      atlasUrl: djUrl.atlas(),
      isOverlay: (t) =>
        t instanceof Node && (!!cardEl.current?.contains(t) || !!searchEl.current?.contains(t)),
      callbacks: {
        onAway: setAway,
        onFlying: setFlying,
        onNow: setNow,
        // keep the last song on the card while it fades out
        onCard: (j) =>
          setCard((c) => (j === null ? { ...c, open: false } : { index: j, open: true }))
      }
    })
      .then((handle) => {
        if (disposed) return handle.dispose()
        record.current = handle
        setReady(true)
      })
      .catch((e) => {
        console.error(e)
        if (!disposed) setFailed(true)
      })
    return () => {
      disposed = true
      record.current?.dispose()
      record.current = null
    }
  }, [library])

  const songs = library?.songs ?? []
  const empty = library !== null && songs.length === 0
  const nowSong: LibrarySong | undefined = songs[now]
  const cardSong: LibrarySong | undefined = songs[card.index]
  const setActive = set.status !== 'idle' || !!set.error

  return (
    <div
      ref={stage}
      className={`h-full [&>canvas]:transition-opacity [&>canvas]:duration-500 ${ready ? '' : '[&>canvas]:opacity-0'}`}
    >
      {/* The title bar is hidden, so this strip is what you drag the window by. */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-2 flex flex-wrap items-center gap-x-7 gap-y-4 pt-5 pr-6 pl-[88px] [-webkit-app-region:drag] [&>*]:pointer-events-auto">
        <Logo className="text-[22px]" />
        <Nav current="Library" variant="pill" />
        <div className="min-w-0 flex-1" />
        <span className="text-sm text-mist">
          <span className="font-semibold text-stardust tabular-nums">
            {roughCount(songs.length)}
          </span>{' '}
          {songs.length ? 'songs' : ''}
        </span>
        {/* Takes no room until it appears, then grows so the count slides left. */}
        <div
          inert={!flying}
          className={`min-w-0 flex-[0_1_280px] transition-[max-width,margin,opacity,transform] duration-500 ease-[cubic-bezier(.22,1,.36,1)] ${flying ? 'max-w-[280px] opacity-100' : 'pointer-events-none -ml-7 max-w-0 -translate-y-2 overflow-hidden opacity-0'}`}
        >
          <Search
            ref={searchEl}
            songs={songs}
            hint="Enter to fly there"
            onPick={(i) => record.current?.flyTo(i)}
          />
        </div>
      </header>

      <footer className="pointer-events-none fixed inset-x-0 bottom-0 z-2 flex items-center justify-between gap-6 px-6 pb-6 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
        <div className="relative min-h-12 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => record.current?.openCard(now)}
            className={`absolute inset-y-0 left-0 flex max-w-full cursor-pointer items-baseline gap-x-3.5 self-center border-0 bg-transparent p-0 py-3 text-left text-stardust transition-opacity duration-500 ${away ? 'opacity-100' : 'pointer-events-none! opacity-0'}`}
          >
            <span className="text-[13px] tracking-[0.16em] text-halo tabular-nums">
              {String(now + 1).padStart(3, '0')}
            </span>
            <span className="font-display truncate text-lg leading-tight font-semibold">
              {nowSong?.title}
            </span>
            <span className="truncate text-sm text-mist">{nowSong?.artist}</span>
          </button>
        </div>

        {setActive ? (
          <NowPlaying />
        ) : (
          // Both hints share one spot in the middle and cross-fade.
          <span className="grid text-center text-xs tracking-[0.2em] text-dust *:[grid-area:1/1] *:transition-opacity *:duration-500">
            <span className={ready && !away ? 'opacity-100' : 'opacity-0'}>
              SCROLL TO FLY THROUGH YOUR LIBRARY
            </span>
            <span className={away ? 'opacity-100' : 'opacity-0'}>SCROLL TO FLY DEEPER</span>
          </span>
        )}

        <div className="flex flex-1 justify-end">
          <button
            type="button"
            aria-label="Back to the record"
            title="Back to the record"
            onClick={() => record.current?.backToStart()}
            className={`${roundBtn} ${away ? 'opacity-100' : 'pointer-events-none! opacity-0'}`}
          >
            <Icon name="home" className="h-5 w-5" />
          </button>
        </div>
      </footer>

      <div
        ref={hud}
        hidden
        className="pointer-events-none fixed z-3 translate-x-3.5 translate-y-3.5 rounded-full border border-orbit bg-nebula px-3 py-1.5 text-[13px] whitespace-nowrap"
      />

      <aside
        ref={cardEl}
        aria-label="Song details"
        className={`fixed top-[88px] bottom-[96px] left-6 z-4 box-border flex w-[min(360px,calc(100vw-48px))] flex-col gap-5 overflow-y-auto rounded-[20px] border border-orbit bg-nebula px-5 pt-4 pb-5 shadow-[0_24px_60px_rgba(0,0,0,0.55)] transition-[opacity,transform] duration-[350ms,450ms] ease-[cubic-bezier(.22,1,.36,1)] ${card.open ? 'opacity-100' : 'pointer-events-none translate-y-3.5 opacity-0'}`}
      >
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.2em] text-dust">
            <Icon name="vinyl" className="h-3.5 w-3.5" />
            SONG
          </span>
          <button
            type="button"
            aria-label="Close"
            onClick={() => record.current?.closeCard()}
            className="-mr-2 grid h-11 w-11 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-stardust hover:bg-white/5"
          >
            <Icon name="close" />
          </button>
        </div>
        {cardSong && (
          <>
            <img
              key={cardSong.id}
              src={djUrl.art(cardSong.id)}
              alt=""
              className="aspect-square w-[clamp(120px,calc(100vh-612px),100%)] shrink-0 self-center rounded-[14px] bg-deck object-cover"
            />
            <div className="flex flex-col gap-2.5">
              <h2 className="font-display m-0 text-2xl leading-tight font-semibold text-balance">
                {cardSong.title}
              </h2>
              <Line icon="vocals">{cardSong.artist}</Line>
              <Line icon="vinyl" dim>
                {cardSong.album}
              </Line>
              <Line icon="calendar" dim>
                <span className="tabular-nums">{cardSong.year}</span>
              </Line>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Stat icon="tempo" label="BPM" value={cardSong.bpm ? cardSong.bpm.toFixed(1) : '—'} />
              <Stat icon="key" label="KEY" value={cardSong.camelot ?? '—'} />
              <Stat icon="clock" label="LENGTH" value={formatLength(cardSong.durationSec)} />
            </div>
            {cardSong.status !== 'ready' && (
              <p className="m-0 text-xs text-dust">Not analysed yet.</p>
            )}
            <button
              type="button"
              disabled={cardSong.status !== 'ready'}
              onClick={() => {
                void setPlayer.start(cardSong)
                window.location.hash = '#/dj'
              }}
              className="mt-auto flex min-h-12 shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-full border-0 bg-stardust px-5 text-[15px] font-semibold text-void disabled:cursor-default disabled:opacity-40"
            >
              <Icon name="play" className="h-4 w-4" />
              Start set here
            </button>
          </>
        )}
      </aside>

      <div
        className={`fixed inset-0 z-9 grid place-items-center bg-[radial-gradient(circle_at_50%_40%,#141417_0,#0A0A0C_55%)] px-6 text-center transition-opacity duration-[600ms] ${failed || empty || (splash && !(ready && splashDone)) ? '' : 'pointer-events-none opacity-0'}`}
      >
        {failed ? (
          <p className="m-0 text-mist">Could not load the library.</p>
        ) : empty ? (
          <p className="m-0 max-w-sm text-mist">
            No songs yet. Run analysis/build_library.py to index your music.
          </p>
        ) : (
          splash && <Splash />
        )}
      </div>
    </div>
  )
}

export default Home
