declare module 'signalsmith-stretch' {
  export interface StretchSchedule {
    /** AudioContext time of the change. */
    output?: number
    /**
     * Treated as "now": changes at or after it are dropped and earlier ones are
     * discarded as past. Defaults to the context's current time.
     */
    outputTime?: number
    active?: boolean
    /** Position in the input buffer, in seconds. */
    input?: number
    rate?: number
    semitones?: number
    loopStart?: number
    loopEnd?: number
  }

  export interface StretchNode extends AudioWorkletNode {
    inputTime: number
    schedule(change: StretchSchedule): Promise<unknown>
    start(when?: number): Promise<unknown>
    stop(when?: number): Promise<unknown>
    addBuffers(channels: Float32Array[]): Promise<number>
    dropBuffers(toSeconds?: number): Promise<{ start: number; end: number }>
    latency(): Promise<number>
    setUpdateInterval(seconds: number, callback?: (inputTime: number) => void): Promise<unknown>
  }

  export default function SignalsmithStretch(
    context: BaseAudioContext,
    options?: AudioWorkletNodeOptions
  ): Promise<StretchNode>
}
