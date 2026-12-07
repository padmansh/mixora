import { useEffect, useMemo, useRef, useState } from 'react'
import type { LibrarySong } from '@shared/ipc'
import { Icon } from '../ui/Icon'

// Search the library by title, artist or album. On the library it sits in
// the header and a pick flies to the song; in the mix screen's bar it is an
// icon that opens into the field, and a pick starts a set there.

const MAX_RESULTS = 8

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Higher is better; 0 means no match. Title beats artist beats album. */
function score(q: string, s: { title: string; artist: string; album: string }): number {
  const t = s.title.indexOf(q)
  if (t === 0) return 6
  if (t > 0) return s.title[t - 1] === ' ' ? 5 : 4
  const a = s.artist.indexOf(q)
  if (a >= 0) return a === 0 || s.artist[a - 1] === ' ' ? 3 : 2
  return s.album.includes(q) ? 1 : 0
}

export function Search({
  songs,
  onPick,
  hint,
  collapsible = false,
  className = '',
  ref
}: {
  songs: LibrarySong[]
  onPick: (songIndex: number) => void
  /** What Enter does, shown under the results. */
  hint: string
  /** Start as an icon button that opens into the field. */
  collapsible?: boolean
  className?: string
  ref?: React.Ref<HTMLDivElement>
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [focused, setFocused] = useState(false)
  const [open, setOpen] = useState(!collapsible)
  const input = useRef<HTMLInputElement>(null)

  const index = useMemo(
    () =>
      songs.map((s) => ({ title: fold(s.title), artist: fold(s.artist), album: fold(s.album) })),
    [songs]
  )
  const matches = useMemo(() => {
    const q = fold(query.trim())
    if (!q) return []
    return index
      .map((s, i) => ({ i, score: score(q, s) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || songs[a.i].title.localeCompare(songs[b.i].title))
      .map((r) => r.i)
  }, [index, query, songs])
  const results = matches.slice(0, MAX_RESULTS)

  // "/" or Cmd+K jumps to the field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement) return
      if (e.key === '/' || (e.key === 'k' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault()
        setOpen(true)
        requestAnimationFrame(() => input.current?.focus())
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  function pick(i: number): void {
    onPick(i)
    setQuery('')
    input.current?.blur()
  }

  if (!open) {
    return (
      <button
        type="button"
        aria-label="Search"
        onClick={() => {
          setOpen(true)
          requestAnimationFrame(() => input.current?.focus())
        }}
        className="grid h-11 w-11 cursor-pointer place-items-center rounded-[10px] border-0 bg-transparent text-stardust [-webkit-app-region:no-drag] hover:bg-white/5"
      >
        <Icon name="search" />
      </button>
    )
  }

  return (
    <div ref={ref} className={`relative z-2 min-w-0 [-webkit-app-region:no-drag] ${className}`}>
      <label
        className={`box-border flex min-h-11 items-center gap-2.5 rounded-full border bg-nebula px-4 ${focused ? 'border-dust text-stardust' : 'border-orbit text-dust'}`}
      >
        <Icon name="search" />
        <span className="sr-only">Search your library</span>
        <input
          ref={input}
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false)
            if (collapsible && !query) setOpen(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const d = e.key === 'ArrowDown' ? 1 : -1
              setActive((a) => (a + d + results.length) % Math.max(1, results.length))
            } else if (e.key === 'Enter' && results[active] !== undefined) {
              pick(results[active])
            } else if (e.key === 'Escape') {
              if (query) setQuery('')
              else input.current?.blur()
            }
          }}
          placeholder="Search your library"
          spellCheck={false}
          className="min-w-0 flex-1 border-0 bg-transparent text-sm text-stardust outline-none [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      {focused && query.trim() && (
        <div
          role="listbox"
          aria-label="Search results"
          className="animate-rise absolute top-[52px] right-0 box-border flex w-[360px] max-w-[92vw] flex-col gap-0.5 rounded-[18px] border border-orbit bg-nebula p-2 shadow-[0_24px_48px_rgba(0,0,0,0.5)]"
        >
          <div className="px-3 pt-2 pb-1.5 text-[11px] font-medium tracking-[0.2em] text-dust">
            SONGS
          </div>
          {results.length === 0 && (
            <div className="px-3 py-3 text-[13px] text-mist">No songs match “{query.trim()}”.</div>
          )}
          {results.map((i, n) => {
            const s = songs[i]
            const on = n === active
            return (
              <button
                key={s.id}
                type="button"
                role="option"
                aria-selected={on}
                // mousedown, so the field keeps focus until the pick is made
                onMouseDown={(e) => {
                  e.preventDefault()
                  pick(i)
                }}
                onMouseEnter={() => setActive(n)}
                className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-0 px-3 py-2 text-left text-stardust ${on ? 'bg-stardust/10' : 'bg-transparent'}`}
              >
                <Icon
                  name="vinyl"
                  className={`h-[18px] w-[18px] ${on ? 'text-halo' : 'text-dust'}`}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-semibold">{s.title}</span>
                  <span className="truncate text-xs text-mist">{s.artist}</span>
                </span>
                {on && <Icon name="play" className="h-4 w-4" />}
              </button>
            )
          })}
          <div className="mt-1 flex justify-between gap-3 border-t border-orbit px-3 pt-2.5 pb-1.5 text-xs text-dust">
            <span>
              {matches.length} of {songs.length} songs
            </span>
            <span>{hint}</span>
          </div>
        </div>
      )}
    </div>
  )
}
