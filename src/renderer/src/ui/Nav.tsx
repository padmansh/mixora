import { Icon, type IconName } from './Icon'

// The three views. On the library it floats as a pill with the current view
// filled; in the app bar of the other screens it is flat tabs.

const VIEWS: { href: string; label: string; icon: IconName }[] = [
  { href: '#/', label: 'Library', icon: 'library' },
  { href: '#/dj', label: 'Mix', icon: 'mix' },
  { href: '#/lab', label: 'Lab', icon: 'lab' }
]

export function Nav({
  current,
  variant
}: {
  current: 'Library' | 'Mix' | 'Lab'
  variant: 'pill' | 'bar'
}): React.JSX.Element {
  const pill = variant === 'pill'
  return (
    <nav
      aria-label="Views"
      className={`flex [-webkit-app-region:no-drag] ${pill ? 'gap-1.5 rounded-full border border-orbit bg-nebula p-1' : 'gap-1'}`}
    >
      {VIEWS.map((v) => {
        const on = v.label === current
        return (
          <a
            key={v.label}
            href={v.href}
            aria-current={on ? 'page' : undefined}
            className={`flex min-h-11 items-center gap-2 text-sm no-underline transition-colors ${
              pill
                ? `rounded-full px-[18px] ${on ? 'bg-stardust font-semibold text-void' : 'font-medium text-mist hover:text-stardust'}`
                : `rounded-[10px] border px-3.5 ${on ? 'border-orbit bg-deck font-semibold text-stardust' : 'border-transparent font-medium text-mist hover:text-stardust'}`
            }`}
          >
            <Icon name={v.icon} />
            {v.label}
          </a>
        )
      })}
    </nav>
  )
}
