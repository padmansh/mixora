import SignalsmithStretch, { type StretchNode, type StretchSchedule } from 'signalsmith-stretch'
import { PCM_RATE, djUrl } from '@shared/ipc'
import type { DeckParam, Motion } from '@shared/mix/transition'

/** Every song is gained to this loudness (section 3.13 of the plan). */
const TARGET_LUFS = -14
const MAX_BOOST_DB = 6
/** Where "bass" ends for the bass swap. */
const CROSSOVER_HZ = 200
/** Steps are smoothed over this long so they do not click. */
const STEP_SECONDS = 0.008
const ECHO_FEEDBACK = 0.6
const REVERB_SECONDS = 4
/** Speed changes are sent to the stretch node this far ahead of time. */
const LOOKAHEAD_SECONDS = 0.5

export interface Track {
  id: string
  channels: [Float32Array, Float32Array]
  duration: number
}

/** Fetches a song as raw PCM from the main process and splits it into channels. */
export async function loadTrack(id: string): Promise<Track> {
  const res = await fetch(djUrl.pcm(id))
  if (!res.ok) throw new Error(`Could not load audio for ${id}`)
  const data = new Float32Array(await res.arrayBuffer())
  const n = data.length >> 1
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    left[i] = data[2 * i]
    right[i] = data[2 * i + 1]
  }
  return { id, channels: [left, right], duration: n / PCM_RATE }
}

/**
 * One player. Audio flows: stretch (or a backspin) -> bass/treble split -> loudness trim ->
 * volume -> master, with echo and reverb sends taken after the trim.
 */
export class Deck {
  track: Track | null = null
  private readonly params: Record<DeckParam, AudioParam>
  private readonly trim: AudioParam
  /** Where the deck's sound enters the bass/treble split. */
  private readonly input: GainNode
  private readonly last = new Map<DeckParam, number>()
  // The stretch node keeps only one pending change: scheduling another drops
  // anything not yet reached. So changes wait here and are sent one at a time,
  // each once the previous one has happened and it is within the lookahead.
  private queue: (StretchSchedule & { output: number })[] = []
  private pending = -Infinity

  constructor(
    private readonly ctx: AudioContext,
    readonly stretch: StretchNode,
    master: AudioNode,
    echo: AudioNode,
    reverb: AudioNode
  ) {
    const filter = (type: BiquadFilterType): BiquadFilterNode =>
      new BiquadFilterNode(ctx, { type, frequency: CROSSOVER_HZ, Q: Math.SQRT1_2 })
    // Two Butterworth stages per side make a Linkwitz-Riley split, which sums back flat.
    const input = new GainNode(ctx)
    stretch.connect(input)
    this.input = input
    const low = new GainNode(ctx)
    const trim = new GainNode(ctx)
    const volume = new GainNode(ctx)
    const echoSend = new GainNode(ctx, { gain: 0 })
    const washSend = new GainNode(ctx, { gain: 0 })
    input.connect(filter('lowpass')).connect(filter('lowpass')).connect(low).connect(trim)
    input.connect(filter('highpass')).connect(filter('highpass')).connect(trim)
    trim.connect(volume).connect(master)
    trim.connect(echoSend).connect(echo)
    trim.connect(washSend).connect(reverb)
    this.trim = trim.gain
    this.params = { volume: volume.gain, low: low.gain, echo: echoSend.gain, wash: washSend.gain }
  }

  async load(track: Track, lufs: number): Promise<void> {
    if (this.track?.id !== track.id) {
      await this.stretch.dropBuffers()
      // Copied, not transferred, so the same track can be loaded again later.
      await this.stretch.addBuffers(track.channels)
      this.track = track
    }
    const db = Math.min(MAX_BOOST_DB, TARGET_LUFS - lufs)
    this.trim.value = 10 ** (db / 20)
  }

  private enqueue(change: StretchSchedule & { output: number }): void {
    this.queue.push(change)
    this.queue.sort((x, y) => x.output - y.output)
    this.pump()
  }

  /** Sends due changes to the stretch node; the engine calls this on a timer. */
  pump(): void {
    const now = this.ctx.currentTime
    while (
      this.queue.length &&
      now > this.pending &&
      this.queue[0].output < now + LOOKAHEAD_SECONDS
    ) {
      const change = this.queue.shift()!
      this.pending = change.output
      void this.stretch.schedule(change)
    }
  }

  /** Start playing from `input` seconds into the song at context time `at`. */
  play(at: number, input: number, rate = 1): void {
    this.enqueue({ output: at, active: true, input, rate, semitones: 0, loopStart: 0, loopEnd: 0 })
  }

  /** Apply one step of a transition plan at context time `at`. */
  move(at: number, m: Motion): void {
    const change: StretchSchedule & { output: number } = { output: at }
    for (const k of ['active', 'input', 'rate', 'semitones', 'loopStart', 'loopEnd'] as const)
      if (m[k] !== undefined) Object.assign(change, { [k]: m[k] })
    this.enqueue(change)
  }

  /** Stop at context time `at`, or now, dropping every change still waiting. */
  stop(at?: number): void {
    if (at !== undefined) return this.enqueue({ output: at, active: false })
    this.queue = []
    this.pending = -Infinity
    void this.stretch.schedule({ active: false })
  }

  /**
   * Drop every change not yet sent and freeze the mixer where it is now, so a
   * new plan can replace the old one. Changes due within the lookahead have
   * already been sent and still happen.
   */
  cancelPending(): void {
    this.queue = []
    const now = this.ctx.currentTime
    for (const [name, p] of Object.entries(this.params) as [DeckParam, AudioParam][]) {
      p.cancelAndHoldAtTime(now)
      this.last.set(name, p.value)
    }
  }

  /**
   * Backspin: plays the `seconds` of song before `from` backwards, starting
   * fast and spinning down, like a record pulled back by hand.
   */
  backspin(at: number, from: number, seconds: number): void {
    if (!this.track) return
    const span = Math.min(from, seconds * 2.5)
    const n = Math.round(span * PCM_RATE)
    const end = Math.round(from * PCM_RATE)
    const buf = this.ctx.createBuffer(2, n, PCM_RATE)
    this.track.channels.forEach((ch, c) => {
      const out = buf.getChannelData(c)
      for (let i = 0; i < n; i++) out[i] = ch[end - 1 - i] ?? 0
    })
    const src = new AudioBufferSourceNode(this.ctx, { buffer: buf, playbackRate: 3 })
    const fade = new GainNode(this.ctx)
    src.playbackRate.setValueAtTime(3, at)
    src.playbackRate.exponentialRampToValueAtTime(0.15, at + seconds)
    fade.gain.setValueAtTime(1, at + seconds * 0.6)
    fade.gain.linearRampToValueAtTime(0, at + seconds)
    src.connect(fade).connect(this.input)
    src.start(at)
    src.stop(at + seconds + 0.05)
  }

  /** Song time currently heard, in seconds. */
  get position(): number {
    return this.stretch.inputTime
  }

  /** Clears pending automation and sets values immediately. */
  reset(values: Record<DeckParam, number>): void {
    const now = this.ctx.currentTime
    for (const [name, value] of Object.entries(values) as [DeckParam, number][]) {
      const p = this.params[name]
      p.cancelScheduledValues(0)
      p.setValueAtTime(value, now)
      this.last.set(name, value)
    }
  }

  /** Schedule a change: a smoothed jump at `at`, or a ramp from the previous point to `at`. */
  set(name: DeckParam, value: number, at: number, curve: 'step' | 'ramp'): void {
    const p = this.params[name]
    if (curve === 'step') {
      p.setValueAtTime(this.last.get(name) ?? p.value, at)
      p.linearRampToValueAtTime(value, at + STEP_SECONDS)
    } else {
      p.linearRampToValueAtTime(value, at)
    }
    this.last.set(name, value)
  }
}

/** A long stereo tail of decaying noise: a big, smooth room for the wash. */
function reverbImpulse(ctx: AudioContext): AudioBuffer {
  const n = Math.round(REVERB_SECONDS * ctx.sampleRate)
  const ir = ctx.createBuffer(2, n, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c)
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3
  }
  return ir
}

/** The mixer: two decks, shared echo and reverb, and a limiter on the master output. */
export class Engine {
  private constructor(
    readonly ctx: AudioContext,
    readonly decks: [Deck, Deck],
    private readonly echoDelay: DelayNode,
    private readonly effectsOut: GainNode[],
    private readonly meter: AnalyserNode
  ) {}

  static async create(): Promise<Engine> {
    const ctx = new AudioContext({ sampleRate: PCM_RATE, latencyHint: 'playback' })
    const limiter = new DynamicsCompressorNode(ctx, {
      threshold: -1,
      knee: 0,
      ratio: 20,
      attack: 0.002,
      release: 0.2
    })
    const master = new GainNode(ctx, { gain: 0.85 })
    const meter = new AnalyserNode(ctx, { fftSize: 2048 })
    master.connect(limiter).connect(ctx.destination)
    limiter.connect(meter)

    // Each repeat loses some low end so the tail thins out instead of booming.
    const echoIn = new GainNode(ctx)
    const echoDelay = new DelayNode(ctx, { maxDelayTime: 2, delayTime: 0.5 })
    const echoFeedback = new GainNode(ctx, { gain: ECHO_FEEDBACK })
    const echoOut = new GainNode(ctx)
    const thin = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 300 })
    echoIn.connect(echoDelay).connect(echoOut).connect(master)
    echoDelay.connect(thin).connect(echoFeedback).connect(echoDelay)

    const reverbIn = new GainNode(ctx)
    const reverbOut = new GainNode(ctx)
    const reverb = new ConvolverNode(ctx, { buffer: reverbImpulse(ctx) })
    reverbIn.connect(reverb).connect(reverbOut).connect(master)

    const deck = async (): Promise<Deck> => {
      const stretch = await SignalsmithStretch(ctx)
      await stretch.setUpdateInterval(0.02)
      return new Deck(ctx, stretch, master, echoIn, reverbIn)
    }
    const decks: [Deck, Deck] = [await deck(), await deck()]
    // The window never throttles timers (backgroundThrottling is off), so this keeps time.
    setInterval(() => decks.forEach((d) => d.pump()), 20)
    return new Engine(ctx, decks, echoDelay, [echoOut, reverbOut], meter)
  }

  /** Output level right now, in dB RMS. */
  level(): number {
    const buf = new Float32Array(this.meter.fftSize)
    this.meter.getFloatTimeDomainData(buf)
    const rms = Math.sqrt(buf.reduce((s, x) => s + x * x, 0) / buf.length)
    return 20 * Math.log10(rms || 1e-9)
  }

  setEchoDelay(seconds: number): void {
    this.echoDelay.delayTime.value = Math.min(2, seconds)
  }

  /** Silence everything now, including echo and reverb tails. */
  stopAll(): void {
    const now = this.ctx.currentTime
    for (const d of this.decks) {
      d.stop()
      d.reset({ volume: 0, low: 1, echo: 0, wash: 0 })
    }
    // Mute the effects until whatever is still ringing in them has died away.
    for (const out of this.effectsOut) {
      out.gain.cancelScheduledValues(0)
      out.gain.setValueAtTime(0, now)
      out.gain.setValueAtTime(1, now + REVERB_SECONDS)
    }
  }
}

let shared: Promise<Engine> | null = null

/** The one engine for the whole window, created on first use (after a click). */
export function getEngine(): Promise<Engine> {
  shared ??= Engine.create()
  shared.catch(() => (shared = null))
  return shared
}
