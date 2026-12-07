import type { LibrarySong, NextPlan, SetCounts } from '@shared/ipc'
import type { Candidate } from '@shared/mix/planner'
import { SetSession } from '@shared/mix/session'
import { listLibrary, readAnalysis } from './library'

// The set manager: the session (queue, played list, energy wave) lives here,
// in memory only, so restarting the app starts fresh (section 8.1 of the plan).

let session: Promise<SetSession> | null = null

// Every analysed song with its analysis, about 16 MB, read once per run.
async function loadSession(): Promise<SetSession> {
  const { songs } = await listLibrary()
  const ready = songs.filter((s) => s.status === 'ready')
  const analyses = await Promise.all(ready.map((s) => readAnalysis(s.id)))
  const pool: Candidate[] = []
  ready.forEach((song, i) => {
    const analysis = analyses[i]
    if (analysis) pool.push({ song, analysis })
  })
  return new SetSession(pool)
}

const get = (): Promise<SetSession> => (session ??= loadSession())

async function counts(): Promise<SetCounts> {
  const s = await get()
  return { played: s.played.size, total: s.size }
}

export async function beginSong(songId: string): Promise<SetCounts> {
  ;(await get()).begin(songId)
  return counts()
}

/** Shuffle's pick: the session's next song from the front of the queue. */
export async function randomSong(currentId: string): Promise<LibrarySong | null> {
  return (await get()).pickSong(currentId)
}

export async function nextPlan(currentId: string, notBefore: number): Promise<NextPlan | null> {
  const s = await get()
  const a = s.candidate(currentId)
  if (!a) return null
  const choice = s.next(a, notBefore)
  return choice && { song: choice.song, transition: choice.transition }
}

export async function resetPlayed(): Promise<SetCounts> {
  ;(await get()).reset()
  return counts()
}
