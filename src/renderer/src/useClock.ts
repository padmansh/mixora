import { useEffect, useState } from 'react'

/** Date.now(), refreshed every `ms`; 0 until the first tick. */
export function useClock(ms = 500): number {
  const [now, setNow] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(id)
  }, [ms])
  return now
}
