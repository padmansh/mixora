// Typed contract between the renderer and the main process.
// Nothing in src/shared may import from Electron or Node.

import type { SongAnalysis } from './analysis'
import type { Transition } from './mix/transition'

export const IPC = {
  appInfo: 'app:info',
  libraryList: 'library:list',
  songAnalysis: 'song:analysis',
  setBegin: 'set:begin',
  setNext: 'set:next',
  setReset: 'set:reset',
  setRandom: 'set:random'
} as const

export interface AppInfo {
  name: string
  version: string
  platform: string
}

export type SongStatus = 'new' | 'ready' | 'failed' | 'skipped'

/** What the renderer knows about a song. File paths stay in the main process. */
export interface LibrarySong {
  id: string
  title: string
  artist: string
  album: string
  year: number
  language: string
  durationSec: number | null
  /** Slot of this song's cover in the atlas, or null when it has none. */
  art: number | null
  status: SongStatus
  bpm?: number
  key?: string
  camelot?: string
  /** How hard the song hits a dancefloor, 0-1, rated by hand (analysis/banger.json). */
  banger?: number
  /** Broad style, for spreading the set out (analysis/banger.json). */
  style?: SongStyle
}

export type SongStyle = 'bollywood' | 'punjabi' | 'south' | 'regional' | 'retro' | 'intl'

/** Every cover in one image: `cols` x `rows` square tiles of `tile` px. */
export interface AtlasInfo {
  tile: number
  cols: number
  rows: number
  count: number
}

export interface Library {
  atlas: AtlasInfo
  songs: LibrarySong[]
}

/** URLs served by the main process's file protocol. */
export const djUrl = {
  atlas: (): string => 'dj://library/atlas',
  art: (songId: string): string => `dj://song/${songId}/art`,
  /** The whole song as raw 32-bit float PCM, stereo interleaved, at PCM_RATE. */
  pcm: (songId: string): string => `dj://song/${songId}/pcm`,
  /** waveform.bin from the analysis: low, mid and high levels, 0-255. */
  waveform: (songId: string): string => `dj://song/${songId}/waveform`
}

export const PCM_RATE = 44100

/** The planner's answer: which song comes next and how to get there. */
export interface NextPlan {
  song: LibrarySong
  transition: Transition
}

/** How far through the library this session is. */
export interface SetCounts {
  played: number
  total: number
}

export interface MixoraApi {
  app: {
    info: () => Promise<AppInfo>
  }
  library: {
    list: () => Promise<Library>
    /** The song's analysis, or null when it has not been analysed. */
    analysis: (songId: string) => Promise<SongAnalysis | null>
  }
  set: {
    /** A song has started playing: it goes on the played list. */
    begin: (songId: string) => Promise<SetCounts>
    /** Plan the move out of the current song, starting no earlier than A time `notBefore`. */
    next: (currentId: string, notBefore: number) => Promise<NextPlan | null>
    /** Empty the played list. */
    reset: () => Promise<SetCounts>
    /** A random unplayed song for shuffle, newer songs more likely; null when all have played. */
    random: (currentId: string) => Promise<LibrarySong | null>
  }
}
