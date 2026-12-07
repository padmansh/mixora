import { protocol } from 'electron'
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { mkdtemp, readFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { extname, join } from 'path'
import { Readable } from 'stream'
import { PCM_RATE } from '@shared/ipc'
import { atlasPath, audioPath, coverPath, waveformPath } from './library'

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
}

// WebGL only accepts cross-origin images that are CORS-approved.
const CORS = { 'access-control-allow-origin': '*' }

/**
 * ffmpeg, if there is one. Apps started from Finder do not get the shell's
 * PATH, so look in the usual places. A Mac without it uses the built-in
 * afconvert instead (null here); MIXORA_FFMPEG set to a missing path forces that.
 */
const FFMPEG: string | null = (() => {
  const own = process.env['MIXORA_FFMPEG']
  if (own !== undefined) return existsSync(own) ? own : null
  const found = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((p) => existsSync(p))
  return found ?? (process.platform === 'darwin' ? null : 'ffmpeg')
})()

// Must run before the app is ready.
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'dj',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
    }
  ])
}

// Chromium cannot decode AIFF, so ffmpeg turns the file into raw float PCM at
// one fixed rate. The renderer hands those samples straight to the decks.
function pcmResponse(ffmpegPath: string, file: string, signal: AbortSignal): Response {
  const ffmpeg = spawn(
    ffmpegPath,
    [
      '-v',
      'error',
      '-i',
      file,
      '-f',
      'f32le',
      '-acodec',
      'pcm_f32le',
      '-ac',
      '2',
      '-ar',
      String(PCM_RATE),
      'pipe:1'
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] }
  )
  signal.addEventListener('abort', () => ffmpeg.kill())
  const body = Readable.toWeb(ffmpeg.stdout) as ReadableStream<Uint8Array>
  return new Response(body, { headers: { 'content-type': 'application/octet-stream', ...CORS } })
}

/** The samples of a WAV file: the body of its `data` chunk. */
function wavSamples(wav: Buffer): Buffer {
  for (let at = 12; at + 8 <= wav.length;) {
    const size = wav.readUInt32LE(at + 4)
    if (wav.toString('ascii', at, at + 4) === 'data') return wav.subarray(at + 8, at + 8 + size)
    at += 8 + size + (size & 1)
  }
  throw new Error('no data chunk')
}

// Without ffmpeg: macOS's afconvert writes the same float PCM into a WAV file,
// which is read back whole. Slower to start than ffmpeg's stream, same samples.
async function afconvertResponse(file: string, signal: AbortSignal): Promise<Response> {
  const dir = await mkdtemp(join(tmpdir(), 'mixora-'))
  try {
    const wav = join(dir, 'pcm.wav')
    await new Promise<void>((resolve, reject) => {
      const p = spawn(
        '/usr/bin/afconvert',
        ['-f', 'WAVE', '-d', `LEF32@${PCM_RATE}`, '-c', '2', file, wav],
        { stdio: 'ignore' }
      )
      signal.addEventListener('abort', () => p.kill())
      p.on('error', reject)
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`afconvert ${code}`))))
    })
    const body = new Uint8Array(wavSamples(await readFile(wav)))
    return new Response(body, { headers: { 'content-type': 'application/octet-stream', ...CORS } })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// dj://library/atlas and dj://song/{id}/{art,pcm,waveform}. Files are
// looked up by song ID, so the renderer can never ask for an arbitrary path.
export function registerFileProtocol(): void {
  protocol.handle('dj', async (request) => {
    try {
      const url = new URL(request.url)
      const parts = url.pathname.split('/').filter(Boolean)
      if (url.host === 'song' && parts.length === 2 && parts[1] === 'pcm') {
        const file = await audioPath(parts[0])
        if (!file) return new Response(null, { status: 404 })
        return FFMPEG
          ? pcmResponse(FFMPEG, file, request.signal)
          : afconvertResponse(file, request.signal)
      }
      let file: string | null = null
      if (url.host === 'library' && parts[0] === 'atlas') file = await atlasPath()
      if (url.host === 'song' && parts.length === 2 && parts[1] === 'art')
        file = await coverPath(parts[0])
      if (url.host === 'song' && parts.length === 2 && parts[1] === 'waveform')
        file = await waveformPath(parts[0])
      if (!file) return new Response(null, { status: 404 })
      return new Response(await readFile(file), {
        headers: {
          'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
          ...CORS
        }
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}
