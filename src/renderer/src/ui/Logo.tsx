import { VinylMark } from './Vinyl'

// The wordmark: MIX, the record as the O, RA.

export function Logo({ className = '' }: { className?: string }): React.JSX.Element {
  return (
    <span
      role="img"
      aria-label="Mixora"
      className={`font-display inline-flex items-baseline leading-none font-semibold tracking-[0.04em] whitespace-nowrap ${className}`}
    >
      <span aria-hidden="true">MIX</span>
      <VinylMark className="animate-spin-mark mx-[0.06em] mb-[-0.03em] inline-block h-[0.76em] w-[0.76em] self-baseline" />
      <span aria-hidden="true">RA</span>
    </span>
  )
}
