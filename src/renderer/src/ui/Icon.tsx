// The Mixora icon set from the design canvas: 24 px grid, 1.75 px stroke,
// round caps and joins. Play and Stop are drawn filled.

const PATHS = {
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8.5 5v14M15.5 5v14',
  stop: 'M6 6h12v12H6z',
  skip: 'M5 5v14l10-7zM19 5v14',
  shuffle:
    'M3 7h3.5c2 0 3.2 1 4.3 2.6l2.4 4.8c1.1 1.6 2.3 2.6 4.3 2.6H21M3 17h3.5c1.4 0 2.4-.5 3.3-1.4M21 7h-3.5c-1.4 0-2.4.5-3.3 1.4M18 4l3 3-3 3M18 14l3 3-3 3',
  reset: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
  loop: 'M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4',
  library:
    'M12 10a2 2 0 1 0 0 4a2 2 0 0 0 0-4zM3 12c0-2.5 4-4.5 9-4.5s9 2 9 4.5-4 4.5-9 4.5-9-2-9-4.5z',
  mix: 'M5 4v6M5 14v6M12 4v2M12 10v10M19 4v9M19 17v3M3 12h4M10 8h4M17 15h4',
  lab: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3M7.5 15h9',
  waveform: 'M3 11v2M6 9v6M9 5v14M12 8v8M15 3v18M18 9v6M21 11v2',
  vinyl:
    'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5zM12 6a6 6 0 0 0-6 6',
  tempo: 'M9 3h6l4 18H5zM12 14l5-8M7.5 14h9',
  key: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0a3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0a3 3 0 0 1 6 0z',
  grid: 'M4 4h16v16H4zM4 12h16M12 4v16',
  locked: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  overlap: 'M9 5a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM15 5a7 7 0 1 0 0 14a7 7 0 0 0 0-14z',
  vocals: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4',
  drop: 'M13 3L5 13.5h6L10 21l8-10.5h-6z',
  hook: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.3l6.1-.7z',
  output: 'M4 9.5h3l5-4v13l-5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11',
  cue: 'M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  close: 'M6 6l12 12M18 6L6 18',
  home: 'M4 11l8-7 8 7M6 10v10h4v-6h4v6h4V10',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3 2',
  zoomIn: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4M8 11h6M11 8v6',
  zoomOut: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4M8 11h6',
  playing: 'M5 10v4M9.5 6v12M14 8v8M18.5 11v2'
} as const

export type IconName = keyof typeof PATHS

const FILLED: Partial<Record<IconName, boolean>> = { play: true, stop: true }

export function Icon({
  name,
  className = 'h-[18px] w-[18px]',
  strokeWidth
}: {
  name: IconName
  className?: string
  strokeWidth?: number
}): React.JSX.Element {
  const filled = FILLED[name]
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={strokeWidth ?? 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
