import { useEffect, useRef, useState } from 'react'
import type { SongAnalysis } from '@shared/analysis'
import { setPlayer, type TimelineView } from '../audio/set'
import { Icon } from '../ui/Icon'
import { wave } from './waves'

// The timeline at the foot of the mix screen, on the playing song's clock:
// a ruler, the cue markers, deck A's song and deck B's song where the planned
// move brings it in, rows for vocals and drums, the move as a band, and the
// playhead. Drawn on a canvas every frame.

const HALO = '#D9A66B'
const ROW = { ruler: 26, markers: 26, deck: 76, lane: 30 }
const Y = {
  markers: ROW.ruler,
  a: ROW.ruler + ROW.markers,
  b: ROW.ruler + ROW.markers + ROW.deck,
  vocals: ROW.ruler + ROW.markers + 2 * ROW.deck,
  drums: ROW.ruler + ROW.markers + 2 * ROW.deck + ROW.lane
}
const HEIGHT = Y.drums + ROW.lane
const ZOOMS = [1, 2, 4, 8]
const STRIP = 18

/** Section colours: [background, label]. Chorus carries the accent. */
const SECTIONS: Record<string, [string, string]> = {
  intro: ['#3A3A40', '#EDE8DF'],
  outro: ['#3A3A40', '#EDE8DF'],
  break: ['#3A3A40', '#EDE8DF'],
  verse: ['#55545A', '#EDE8DF'],
  chorus: [HALO, '#0A0A0C'],
  inst: ['#46464C', '#EDE8DF'],
  solo: ['#46464C', '#EDE8DF'],
  bridge: ['#9C9A94', '#0A0A0C']
}
const LEGEND: [string, string][] = [
  ['Intro / outro', '#3A3A40'],
  ['Verse', '#55545A'],
  ['Chorus', HALO],
  ['Inst / solo', '#46464C'],
  ['Bridge', '#9C9A94']
]

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

function mmss(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** A song laid on the timeline: song time to timeline time and back. */
interface Placed {
  a: SongAnalysis
  id: string
  toT: (songTime: number) => number
  toSong: (t: number) => number
  from: number
  to: number
}

function draw(g: CanvasRenderingContext2D, w: number, tl: TimelineView | null, zoom: number): void {
  g.clearRect(0, 0, w, HEIGHT)
  // Row dividers.
  g.fillStyle = '#26262B'
  for (const y of [Y.markers, Y.a, Y.b, Y.vocals, Y.drums]) g.fillRect(0, y - 1, w, 1)
  if (!tl) return

  const A = tl.analysis
  const next = tl.next
  const t = next?.t
  const full = Math.max(60, A.durationSec * 1.33)
  const view = full / zoom
  const t0 = zoom === 1 ? 0 : Math.min(Math.max(0, tl.pos - view * 0.25), full - view)
  const x = (time: number): number => ((time - t0) / view) * w
  const tOf = (px: number): number => t0 + (px / w) * view

  // Ruler: minor and major ticks, with times on the major ones.
  const step = [5, 10, 15, 30, 60, 120].find((s) => view / s <= 40) ?? 120
  g.font = "11px 'Inter Variable', sans-serif"
  g.textBaseline = 'top'
  for (let s = Math.ceil(t0 / step) * step; s <= t0 + view; s += step) {
    const major = Math.round(s / step) % 3 === 0
    const px = Math.round(x(s))
    g.fillStyle = '#4A4844'
    g.fillRect(px, ROW.ruler - (major ? 10 : 5) - 1, 1, major ? 10 : 5)
    if (major) {
      g.fillStyle = '#9C9A94'
      g.fillText(mmss(s), px + 5, 5)
    }
  }

  const pa: Placed = {
    a: A,
    id: tl.song.id,
    toT: (s) => s,
    toSong: (s) => s,
    from: 0,
    to: A.durationSec
  }
  const pb: Placed | null =
    next && t
      ? {
          a: next.analysis,
          id: next.song.id,
          toT: (s) => t.bStartAt + (s - t.bEntry) / t.rate,
          toSong: (s) => t.bEntry + (s - t.bStartAt) * t.rate,
          from: t.bStartAt,
          to: t.bStartAt + (next.analysis.playable.end - t.bEntry) / t.rate
        }
      : null

  // Markers: the song's cues, then where the move starts and where A goes quiet.
  const pins: { at: number; name: string; tri: string; fg: string }[] = []
  for (const c of A.cues) {
    if (c.type === 'exit') continue
    const tri = c.type === 'hook' ? '#EDE8DF' : c.type === 'entry' ? '#C4C1BA' : '#9C9A94'
    pins.push({ at: c.time, name: cap(c.type), tri, fg: c.type === 'loop' ? '#9C9A94' : '#C4C1BA' })
  }
  if (t) {
    pins.push({ at: t.aStart, name: `Mix in · ${t.bars} bars`, tri: HALO, fg: HALO })
    pins.push({ at: t.aEnd, name: 'A out', tri: '#9C9A94', fg: '#9C9A94' })
  }
  pins.sort((p, q) => p.at - q.at)
  let free = -Infinity
  g.textBaseline = 'middle'
  for (const p of pins) {
    const px = x(p.at)
    if (px < -80 || px > w) continue
    g.fillStyle = p.tri
    g.beginPath()
    g.moveTo(px - 5, Y.markers + 6)
    g.lineTo(px + 5, Y.markers + 6)
    g.lineTo(px, Y.markers + 14)
    g.fill()
    const lw = g.measureText(p.name).width
    if (px + 5 > free) {
      g.fillStyle = p.fg
      g.fillText(p.name, px + 5, Y.markers + 11)
      free = px + 10 + lw
    }
  }

  // The move as a band behind the decks and lanes.
  if (t) {
    const x0 = x(t.aStart)
    const x1 = x(t.aEnd)
    g.fillStyle = 'rgba(217,166,107,0.1)'
    g.fillRect(x0, Y.a, x1 - x0, HEIGHT - Y.a)
    g.strokeStyle = HALO
    g.setLineDash([3, 3])
    g.beginPath()
    g.moveTo(Math.round(x0) + 0.5, Y.a)
    g.lineTo(Math.round(x0) + 0.5, HEIGHT)
    g.moveTo(Math.round(x1) + 0.5, Y.a)
    g.lineTo(Math.round(x1) + 0.5, HEIGHT)
    g.stroke()
    g.setLineDash([])
  }

  clip(g, w, x, tOf, pa, Y.a, {
    fill: 'rgba(217,166,107,0.1)',
    line: 'rgba(217,166,107,0.4)',
    outer: 'rgba(217,166,107,0.85)',
    inner: '#EDE8DF',
    played: tl.pos,
    out: t?.aEnd ?? null
  })
  if (pb) {
    clip(g, w, x, tOf, pb, Y.b, {
      fill: 'rgba(196,193,186,0.06)',
      line: 'rgba(196,193,186,0.3)',
      outer: '#9C9A94',
      inner: 'rgba(237,232,223,0.8)',
      played: null,
      out: null
    })
  } else {
    g.fillStyle = '#9C9A94'
    g.textBaseline = 'middle'
    g.fillText('Planning the next move…', 12, Y.b + ROW.deck / 2)
  }

  // Vocal and drum rows: A on top in the accent, B underneath in grey.
  const lane = (
    p: Placed,
    vals: number[],
    y: number,
    color: string,
    fadeAfter: number | null
  ): void => {
    const starts = p.a.bars.start
    for (let i = 0; i < starts.length; i++) {
      if ((vals[i] ?? 0) < 0.5) continue
      const s0 = starts[i]
      const s1 = starts[i + 1] ?? p.a.bars.end
      if (p.toT(s1) < p.from || p.toT(s0) > p.to) continue
      const x0 = x(Math.max(p.from, p.toT(s0)))
      const x1 = x(Math.min(p.to, p.toT(s1)))
      if (x1 < 0 || x0 > w) continue
      g.globalAlpha = fadeAfter !== null && p.toT(s0) >= fadeAfter ? 0.25 : 0.9
      g.fillStyle = color
      g.fillRect(x0, y, Math.max(1, x1 - x0 - 0.5), 9)
    }
    g.globalAlpha = 1
  }
  lane(pa, A.bars.vocal, Y.vocals + 5, HALO, t?.aEnd ?? null)
  lane(pa, A.bars.drums, Y.drums + 5, HALO, t?.aEnd ?? null)
  if (pb) {
    lane(pb, pb.a.bars.vocal, Y.vocals + 16, '#C4C1BA', null)
    lane(pb, pb.a.bars.drums, Y.drums + 16, '#C4C1BA', null)
  }

  // Playhead.
  const px = Math.round(x(tl.pos))
  g.fillStyle = '#EDE8DF'
  g.fillRect(px - 1, 0, 2, HEIGHT)
  g.beginPath()
  g.moveTo(px - 6, 0)
  g.lineTo(px + 6, 0)
  g.lineTo(px, 10)
  g.fill()
}

/** One song's block: its sections along the top and its waveform below. */
function clip(
  g: CanvasRenderingContext2D,
  w: number,
  x: (t: number) => number,
  /** The inverse of x: timeline time at a pixel. */
  tOf: (px: number) => number,
  p: Placed,
  rowY: number,
  c: {
    fill: string
    line: string
    outer: string
    inner: string
    played: number | null
    out: number | null
  }
): void {
  const x0 = x(p.from)
  const x1 = x(p.to)
  if (x1 < 0 || x0 > w) return
  const top = rowY + 8
  const h = ROW.deck - 16
  g.save()
  g.beginPath()
  g.roundRect(x0 + 0.5, top + 0.5, x1 - x0 - 1, h - 1, 6)
  g.fillStyle = c.fill
  g.fill()
  g.strokeStyle = c.line
  g.stroke()
  g.clip()

  // Sections.
  g.font = "500 10px 'Inter Variable', sans-serif"
  g.textBaseline = 'middle'
  for (const s of p.a.sections) {
    const sx0 = Math.max(x0, x(p.toT(s.start)))
    const sx1 = Math.min(x1, x(p.toT(s.end)))
    if (sx1 <= sx0) continue
    const [bg, fg] = SECTIONS[s.label] ?? SECTIONS.verse
    g.fillStyle = bg
    g.fillRect(sx0, top, sx1 - sx0 - 1, STRIP)
    if (sx1 - sx0 > 34) {
      g.fillStyle = fg
      g.fillText(cap(s.label), sx0 + 5, top + STRIP / 2 + 0.5)
    }
  }

  // Waveform: the loudest band outside, the low band inside.
  const data = wave(p.id)
  if (data) {
    const pps = p.a.waveform.pointsPerSecond
    const n = data.length / 3
    const mid = top + STRIP + (h - STRIP) / 2
    const half = (h - STRIP) / 2 - 3
    const outer = new Path2D()
    const inner = new Path2D()
    const STEP = 3
    for (let px = Math.max(0, Math.ceil(x0) + 1); px < Math.min(w, x1 - 1); px += STEP) {
      const i0 = Math.floor(p.toSong(tOf(px)) * pps)
      const i1 = Math.max(i0 + 1, Math.floor(p.toSong(tOf(px + STEP)) * pps))
      if (i1 <= 0 || i0 >= n) continue
      let hi = 0
      let lo = 0
      for (let i = Math.max(0, i0); i < Math.min(n, i1); i++) {
        hi = Math.max(hi, data[3 * i], data[3 * i + 1], data[3 * i + 2])
        lo = Math.max(lo, data[3 * i])
      }
      const a = Math.max(1.5, (hi / 255) * half)
      const b = Math.max(1, (lo / 255) * half * 0.55)
      outer.rect(px - 0.75, mid - a, 1.5, 2 * a)
      inner.rect(px - 0.75, mid - b, 1.5, 2 * b)
    }
    g.fillStyle = c.outer
    g.fill(outer)
    g.fillStyle = c.inner
    g.fill(inner)
  }

  // What has played is dimmed; what the move cuts off is hatched.
  if (c.played !== null) {
    g.fillStyle = 'rgba(10,10,12,0.5)'
    g.fillRect(x0, top, x(c.played) - x0, h)
  }
  if (c.out !== null && x(c.out) < x1) {
    const ox = x(c.out)
    g.fillStyle = 'rgba(10,10,12,0.7)'
    g.fillRect(ox, top, x1 - ox, h)
    g.strokeStyle = 'rgba(10,10,12,0.5)'
    g.lineWidth = 6
    g.beginPath()
    for (let s = ox - h; s < x1; s += 12) {
      g.moveTo(s, top + h)
      g.lineTo(s + h, top)
    }
    g.stroke()
    g.lineWidth = 1
    if (x1 - ox > 90) {
      g.fillStyle = '#9C9A94'
      g.font = "11px 'Inter Variable', sans-serif"
      g.textAlign = 'center'
      g.fillText('Not played', (ox + Math.min(x1, w)) / 2, top + h / 2)
      g.textAlign = 'start'
    }
  }
  g.restore()
}

function DeckLabel(props: {
  letter: string
  name: string
  status: string
  accent: boolean
}): React.JSX.Element {
  return (
    <div
      className="flex items-center gap-2.5 border-b border-orbit px-3"
      style={{ height: ROW.deck }}
    >
      <span
        className={`grid h-6 w-6 place-items-center rounded-md text-xs font-bold text-void ${props.accent ? 'bg-halo' : 'bg-mist'}`}
      >
        {props.letter}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-[13px] font-semibold">{props.name}</span>
        <span className="text-[11px] text-dust">{props.status}</span>
      </span>
    </div>
  )
}

export function Timeline({
  aStatus,
  bStatus
}: {
  aStatus: string
  bStatus: string
}): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [zoom, setZoom] = useState(0)
  const zoomRef = useRef(ZOOMS[0])
  useEffect(() => {
    zoomRef.current = ZOOMS[zoom]
  }, [zoom])

  useEffect(() => {
    const c = canvas.current!
    const g = c.getContext('2d')!
    let raf = 0
    const frame = (): void => {
      raf = requestAnimationFrame(frame)
      const dpr = window.devicePixelRatio || 1
      const w = c.clientWidth
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(HEIGHT * dpr)) {
        c.width = Math.round(w * dpr)
        c.height = Math.round(HEIGHT * dpr)
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      draw(g, w, setPlayer.timeline(), zoomRef.current)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [])

  const iconBtn =
    'grid h-11 w-11 cursor-pointer place-items-center rounded-[10px] border-0 bg-transparent text-stardust hover:bg-white/5 disabled:cursor-default disabled:opacity-30'
  return (
    <section aria-label="Timeline" className="relative border-t border-orbit bg-nebula">
      <div className="flex min-h-12 flex-wrap items-center gap-x-5 gap-y-2 border-b border-orbit py-0.5 pr-2 pl-4">
        <h2 className="m-0 text-[11px] font-semibold tracking-[0.2em] text-dust">TIMELINE</h2>
        <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-mist">
          {LEGEND.map(([name, c]) => (
            <span key={name} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-sm"
                style={{ background: c }}
              />
              {name}
            </span>
          ))}
        </div>
        <div className="flex-1" />
        <button
          type="button"
          aria-label="Zoom out"
          className={iconBtn}
          disabled={zoom === 0}
          onClick={() => setZoom((z) => Math.max(0, z - 1))}
        >
          <Icon name="zoomOut" />
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          className={iconBtn}
          disabled={zoom === ZOOMS.length - 1}
          onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}
        >
          <Icon name="zoomIn" />
        </button>
      </div>
      <div className="flex">
        <div className="w-32 shrink-0 border-r border-orbit">
          <div className="border-b border-orbit" style={{ height: ROW.ruler }} />
          <div
            className="flex items-center border-b border-orbit px-3 text-[11px] tracking-[0.14em] text-dust"
            style={{ height: ROW.markers }}
          >
            MARKERS
          </div>
          <DeckLabel letter="A" name="Deck A" status={aStatus} accent />
          <DeckLabel letter="B" name="Deck B" status={bStatus} accent={false} />
          <div
            className="flex items-center gap-2 border-b border-orbit px-3 text-xs text-mist"
            style={{ height: ROW.lane }}
          >
            <Icon name="vocals" className="h-3.5 w-3.5 text-dust" />
            Vocals
          </div>
          <div
            className="flex items-center gap-2 px-3 text-xs text-mist"
            style={{ height: ROW.lane }}
          >
            <Icon name="waveform" className="h-3.5 w-3.5 text-dust" />
            Drums
          </div>
        </div>
        <canvas ref={canvas} className="block min-w-0 flex-1" style={{ height: HEIGHT }} />
      </div>
    </section>
  )
}
