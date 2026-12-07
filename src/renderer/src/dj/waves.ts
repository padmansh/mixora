import { djUrl } from '@shared/ipc'

// waveform.bin files, fetched on first use. Each is about 100 KB.

const waves = new Map<string, Uint8Array | 'loading'>()

/** Low, mid and high levels (0-255) for the song, or null while it loads. */
export function wave(id: string): Uint8Array | null {
  const w = waves.get(id)
  if (w instanceof Uint8Array) return w
  if (!w) {
    waves.set(id, 'loading')
    fetch(djUrl.waveform(id))
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
      .then((b) => waves.set(id, new Uint8Array(b)))
      .catch(() => waves.delete(id))
    // Keep a handful.
    if (waves.size > 8) waves.delete(waves.keys().next().value!)
  }
  return null
}
