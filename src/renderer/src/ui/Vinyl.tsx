// The Mixora mark: a light record with three groove arcs on each side, a dark
// label and a light spindle.

const GROOVES =
  'M57.3 8.6A42 42 0 0 1 91.4 42.7M42.7 91.4A42 42 0 0 1 8.6 57.3M56.1 15.5A35 35 0 0 1 84.5 43.9M43.9 84.5A35 35 0 0 1 15.5 56.1M54.9 22.4A28 28 0 0 1 77.6 45.1M45.1 77.6A28 28 0 0 1 22.4 54.9'

export function VinylMark({ className }: { className?: string }): React.JSX.Element {
  const light = '#EDE8DF'
  const dark = '#0A0A0C'
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <circle cx="50" cy="50" r="50" fill={light} />
      <path d={GROOVES} fill="none" stroke={dark} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="50" cy="50" r="20" fill={dark} />
      <circle cx="50" cy="50" r="4.5" fill={light} />
    </svg>
  )
}
