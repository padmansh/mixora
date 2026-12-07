import { app } from 'electron'
import { existsSync } from 'fs'
import { readFile, stat } from 'fs/promises'
import { isAbsolute, join } from 'path'
import { is } from '@electron-toolkit/utils'
import type { SongAnalysis } from '@shared/analysis'
import type { AtlasInfo, Library, LibrarySong } from '@shared/ipc'

/** A song as stored in library.json: the renderer's view plus file paths. */
interface StoredSong extends LibrarySong {
  audioPath: string
  coverPath: string | null
}

interface StoredLibrary {
  atlas: AtlasInfo & { file: string }
  songs: StoredSong[]
}

/**
 * Where library.json, the atlas and per-song analysis live: MIXORA_DATA, the
 * project's data/ in development, else the app-data folder, else a library
 * shipped inside the app (a release built with its music).
 */
export function dataDir(): string {
  if (process.env['MIXORA_DATA']) return process.env['MIXORA_DATA']
  if (is.dev) return join(app.getAppPath(), 'data')
  const own = join(app.getPath('userData'), 'library')
  const bundled = join(process.resourcesPath, 'library')
  return !existsSync(own) && existsSync(bundled) ? bundled : own
}

/** Paths in library.json may be relative to the library folder (a shipped library). */
const inLibrary = (p: string): string => (isAbsolute(p) ? p : join(dataDir(), p))

const EMPTY: StoredLibrary = {
  atlas: { file: 'atlas.jpg', tile: 256, cols: 32, rows: 1, count: 0 },
  songs: []
}

let cache: { mtimeMs: number; lib: StoredLibrary; byId: Map<string, StoredSong> } | null = null

// library.json is rewritten by the analysis batch, so reload whenever it changes.
async function load(): Promise<NonNullable<typeof cache>> {
  const file = join(dataDir(), 'library.json')
  try {
    const { mtimeMs } = await stat(file)
    if (!cache || cache.mtimeMs !== mtimeMs) {
      const lib = JSON.parse(await readFile(file, 'utf8')) as StoredLibrary
      cache = { mtimeMs, lib, byId: new Map(lib.songs.map((s) => [s.id, s])) }
    }
  } catch {
    cache = { mtimeMs: 0, lib: EMPTY, byId: new Map() }
  }
  return cache
}

export async function listLibrary(): Promise<Library> {
  const { lib } = await load()
  const { tile, cols, rows, count } = lib.atlas
  return {
    atlas: { tile, cols, rows, count },
    songs: lib.songs.map((s) => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      album: s.album,
      year: s.year,
      language: s.language,
      durationSec: s.durationSec,
      art: s.art,
      status: s.status,
      bpm: s.bpm,
      key: s.key,
      camelot: s.camelot,
      banger: s.banger,
      style: s.style
    }))
  }
}

export async function atlasPath(): Promise<string> {
  const { lib } = await load()
  return join(dataDir(), lib.atlas.file)
}

export async function coverPath(songId: string): Promise<string | null> {
  const { byId } = await load()
  const p = byId.get(songId)?.coverPath
  return p ? inLibrary(p) : null
}

export async function audioPath(songId: string): Promise<string | null> {
  const { byId } = await load()
  const p = byId.get(songId)?.audioPath
  return p ? inLibrary(p) : null
}

export async function waveformPath(songId: string): Promise<string | null> {
  const { byId } = await load()
  return byId.get(songId)?.status === 'ready'
    ? join(dataDir(), 'songs', songId, 'waveform.bin')
    : null
}

/** The analysis without the raw tracker output, which only the analysis scripts need. */
export async function readAnalysis(songId: string): Promise<SongAnalysis | null> {
  const { byId } = await load()
  if (byId.get(songId)?.status !== 'ready') return null
  try {
    const file = join(dataDir(), 'songs', songId, 'analysis.json')
    const analysis = JSON.parse(await readFile(file, 'utf8'))
    delete analysis.raw
    return analysis as SongAnalysis
  } catch {
    return null
  }
}
