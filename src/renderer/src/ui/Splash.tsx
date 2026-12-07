import { ART, SHADES } from './splashArt'

// The splash screen: just the name, as a gold text drawing.

/** The splash stays up at least this long after the app starts. */
export const SPLASH_MS = 3000

export function Splash(): React.JSX.Element {
  return (
    <pre
      role="img"
      aria-label="Mixora"
      className="animate-rise m-0 font-mono text-[clamp(7px,1.25vw,15px)] leading-[1.15] font-bold"
    >
      {ART.map((line, i) => (
        <div key={i}>
          {line.map(([shade, text], j) => (
            <span key={j} style={SHADES[shade]}>
              {text}
            </span>
          ))}
        </div>
      ))}
    </pre>
  )
}
