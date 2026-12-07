import { Logo } from './Logo'
import { Nav } from './Nav'

// The bar across the top of the mix and lab screens. The title bar is hidden,
// so this is also what you drag the window by; its controls opt out of that.

export function AppBar({
  current,
  children
}: {
  current: 'Mix' | 'Lab'
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <header className="relative box-border flex min-h-16 shrink-0 flex-wrap items-center gap-x-5 gap-y-2.5 border-b border-orbit bg-nebula py-2.5 pr-4 pl-[88px] [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]">
      <Logo className="text-xl" />
      <Nav current={current} variant="bar" />
      {children}
    </header>
  )
}
