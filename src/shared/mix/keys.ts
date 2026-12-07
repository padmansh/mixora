/**
 * How two Camelot keys sit together. Friendly keys are the same code, one hour
 * either side with the same letter, or the other letter of the same hour.
 */
export type KeyRelation = 'same' | 'neighbour' | 'relative' | 'clash' | 'unknown'

function parse(code: string): { hour: number; letter: string } | null {
  const m = /^(\d{1,2})([AB])$/.exec(code)
  if (!m) return null
  const hour = Number(m[1])
  return hour >= 1 && hour <= 12 ? { hour, letter: m[2] } : null
}

export function keyRelation(a: string, b: string): KeyRelation {
  const x = parse(a)
  const y = parse(b)
  if (!x || !y) return 'unknown'
  if (x.hour === y.hour) return x.letter === y.letter ? 'same' : 'relative'
  const apart = Math.abs(x.hour - y.hour)
  if (x.letter === y.letter && (apart === 1 || apart === 11)) return 'neighbour'
  return 'clash'
}

export const isFriendly = (r: KeyRelation): boolean =>
  r === 'same' || r === 'neighbour' || r === 'relative'
