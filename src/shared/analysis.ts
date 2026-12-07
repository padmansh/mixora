// Shape of data/songs/<id>/analysis.json, written by analysis/analyze.py.
// Times are seconds in the original file; bars index into `bars.start`.

export interface Section {
  label: string
  startBar: number
  endBar: number
  start: number
  end: number
}

export interface Cue {
  type: 'entry' | 'exit' | 'loop' | 'hook' | 'drop'
  bar: number
  time: number
  /** Loop cues only: how many bars to loop. */
  bars?: number
  auto: boolean
}

export interface SongAnalysis {
  version: number
  id: string
  durationSec: number
  tempo: { bpm: number; offset: number; driftPct: number; residualMs: number }
  beats: number[]
  /** 1 to 4: where each beat sits in its bar. */
  beatPositions: number[]
  /** One character per beat, '1' when a voice is singing. */
  vocalBeats: string
  bars: {
    start: number[]
    end: number
    mixDb: number[]
    drumsDb: number[]
    bassDb: number[]
    vocalsDb: number[]
    energy: number[]
    /** Share of the bar's beats with vocals, 0 to 1. */
    vocal: number[]
    drums: number[]
  }
  key: { key: string; scale: string; camelot: string; strength: number }
  loudness: { lufs: number; peakDb: number }
  sections: Section[]
  breakdowns: { startBar: number; endBar: number; start: number; end: number }[]
  buildups: { startBar: number; dropBar: number; start: number; drop: number }[]
  drops: { bar: number; jumpDb: number; time: number }[]
  playable: {
    startBar: number
    endBar: number
    start: number
    end: number
    introBars: number
    outroBars: number
    steadyBeat: boolean
  }
  cues: Cue[]
  /** waveform.bin: `points` triples of 0-255 levels for the low, mid and high bands. */
  waveform: { file: string; pointsPerSecond: number; points: number; bands: string[] }
  confidence: {
    beats: number
    downbeat: number
    sections: number
    beatAgreement: number
    downbeatAgreement: number
  }
  flags: string[]
}
