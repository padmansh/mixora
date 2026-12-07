import { useEffect, useState } from 'react'
import type { SongAnalysis } from '@shared/analysis'

const cache = new Map<string, Promise<SongAnalysis | null>>()

/** The song's analysis, fetched once per song; null while loading or when there is none. */
export function useAnalysis(songId: string | undefined): SongAnalysis | null {
  const [state, setState] = useState<{ id: string; a: SongAnalysis | null } | null>(null)
  useEffect(() => {
    if (!songId) return
    let p = cache.get(songId)
    if (!p) {
      p = window.api.library.analysis(songId).catch(() => null)
      cache.set(songId, p)
      // Each is a few hundred KB; keep a handful.
      if (cache.size > 8) cache.delete(cache.keys().next().value!)
    }
    let live = true
    void p.then((a) => live && setState({ id: songId, a }))
    return () => {
      live = false
    }
  }, [songId])
  return state && state.id === songId ? state.a : null
}
