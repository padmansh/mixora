// The home record: thousands of small tiles form a record, every tile is an album
// cover. Scrolling leaves the record and flies past the songs one by one.
// Ported from the record prototype (dj.html). Imports nothing from Electron.
import * as THREE from 'three'
import type { AtlasInfo, LibrarySong } from '@shared/ipc'

THREE.ColorManagement.enabled = false // colours used exactly as authored

// ---------------- the main dials ----------------
const CONFIG = {
  discRadius: 46, // size of the record
  cell: 0.9, // grid pitch: smaller = more, finer tiles
  tileFill: 0.8, // largest tile as a share of its cell: close to 1 = compact
  spin: 0.04, // radians per second while you are at the record (0 = still)
  motes: 300, // small tiles that keep drifting in and joining the record
  streamCount: 260, // background tiles in flight: lower = emptier space
  leaveSpan: 360, // how much scrolling the scatter takes
  fadeSpan: 500 // scroll distance over which the record fades out and the clickable pieces fade in
}

// ---------------- constants ----------------
const D0 = 300 // nearest depth of the record's tiles
const P = 1100 // depth period of the endless field
const STREAM_R = 150 // tunnel radius
// the lane: the songs in order, on a spiral around the flight path (r0..r1 = distance from the centre line)
const FADE0 = CONFIG.leaveSpan * 0.4 // the crossfade starts 40% into the scatter
const FADE1 = FADE0 + CONFIG.fadeSpan
const LANE = { step: 70, h: 8, z0: FADE1 + 300, n: 36, r0: 11, r1: 23, rx: 34 }
const GOLDEN = 2.39996 // each piece sits ~137 degrees round from the one before
const MIN_CLICK_PX = 34
const SPEED = 0.55
const SHEEN_AT = 0.9 // light wedges at upper right and lower left
const TILE = CONFIG.cell * CONFIG.tileFill

export interface RecordCallbacks {
  /** True once you have scrolled away from the record. */
  onAway: (away: boolean) => void
  /** True once the record has given way to the songs in flight. */
  onFlying: (flying: boolean) => void
  /** Index of the song you are coming up to in the lane. */
  onNow: (songIndex: number) => void
  /** A cover was clicked (song index), or the card should close (null). */
  onCard: (songIndex: number | null) => void
}

export interface RecordOptions {
  container: HTMLElement
  hud: HTMLElement
  songs: LibrarySong[]
  atlas: AtlasInfo
  atlasUrl: string
  /** True when the event happened over UI that sits on top of the canvas. */
  isOverlay: (target: EventTarget | null) => boolean
  callbacks: RecordCallbacks
}

export interface RecordHandle {
  backToStart: () => void
  /** Glide through the lane to a song and open its card. */
  flyTo: (songIndex: number) => void
  openCard: (songIndex: number) => void
  closeCard: () => void
  dispose: () => void
}

interface Cell {
  x: number
  y: number
  d: number
  hs: number
  groove: number
  img: number
  seed: number
}

interface WorldTile {
  pos: THREE.Vector3
  h: number
  fill: boolean
}

// deterministic random per (tile, generation): the same place every time you pass it
function rng(a: number, b: number): () => number {
  let t = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) >>> 0
  return () => {
    t = (t + 0x6d2b79f5) >>> 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------- shaders ----------------
const vert = /* glsl */ `
  attribute vec2 aSlot; attribute float aHs; attribute float aGroove; attribute float aFill; attribute float aKind; attribute float aSeed;
  uniform vec2 uGrid; uniform vec2 uTilePx; uniform float uEase; uniform float uOut; uniform float uIntro; uniform float uHover; uniform float uSpin; uniform float uTime;
  varying vec2 vUv; varying vec2 vLocal; varying float vFade; varying float vFog; varying float vDim; varying float vBias; varying float vHover;
  mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
  void main() {
    // aKind: 0 = record / tunnel tile, 1 = lane tile, 2 = mote
    vec3 c = instanceMatrix[3].xyz;
    float s = length(instanceMatrix[1].xyz);
    float isLane = (aKind > 0.5 && aKind < 1.5) ? 1.0 : 0.0;
    float kz = -c.z / ${D0.toFixed(1)};
    float fade = 1.0;
    if (aKind > 1.5) {
      // motes: an endless loop; each has its own speed, direction and starting distance
      float m1 = fract(aSeed * 91.7), m2 = fract(aSeed * 517.3);
      float u = fract(uTime * (0.05 + 0.12 * m1) + aSeed * 13.7);
      float e = u * u * (3.0 - 2.0 * u);
      float a = m2 * 6.2832;
      vec2 dir = vec2(cos(a), sin(a));
      c.xy += (dir * (25.0 + 150.0 * m1 * m1) + vec2(-dir.y, dir.x) * 30.0 * sin(u * 3.1416)) * (1.0 - e) * kz;
      c.z *= 1.0 + (1.0 - e) * 0.6 * m2;
      s *= 0.45 + 0.4 * e;
      fade = smoothstep(0.0, 0.25, u) * (1.0 - smoothstep(0.8, 1.0, u)) * (1.0 - uEase) * smoothstep(2.5, 5.0, uIntro);
      s *= step(0.01, fade);
    } else if (isLane < 0.5) {
      // arrival: every tile has its own wait, speed, direction, distance and depth, then merges into the shape
      float h1 = fract(aSeed * 91.7), h2 = fract(aSeed * 517.3), h3 = fract(aSeed * 1733.1), h4 = fract(aSeed * 3181.9);
      float delay = aSeed * 1.6 + h1 * 1.2;                // seconds: the centre tends to go first
      float dur = 0.9 + h2 * 2.0;                          // some rush in, some drift
      float p = clamp((uIntro - delay) / dur, 0.0, 1.0); p = 1.0 - pow(1.0 - p, 3.0);
      float a = h3 * 6.2832;
      vec2 dir = vec2(cos(a), sin(a));
      float far = 30.0 + 200.0 * h4 * h4;                  // most start near, a few from far out
      c.xy += (dir * far + vec2(-dir.y, dir.x) * far * 0.35 * sin(p * 3.1416)) * (1.0 - p) * kz;   // a curved path in
      c.z *= 1.0 + (1.0 - p) * (0.3 + 1.2 * h1);           // and from further back, so it grows as it comes
      s *= 0.35 + 0.65 * p;
      fade = min(1.0, p * 1.6);
    } else {
      s *= smoothstep(0.2, 1.0, uOut);                                // clickable pieces grow in slowly
    }
    if (isLane < 0.5) c.xy = rot(uSpin) * c.xy;                       // the record turns; tiles stay upright
    float sheen = pow(abs(cos(atan(c.y, c.x) - ${SHEEN_AT.toFixed(2)})), 10.0);   // two light streaks across the grooves
    s *= mix(min(1.0, aHs + aGroove * 0.7 * sheen), 1.0, uEase);      // halftone size at the record, full size in flight
    vec4 mv = viewMatrix * modelMatrix * vec4(c + vec3(position.xy * s, 0.0), 1.0);
    float d = -mv.z;
    vFade = fade * smoothstep(s * 1.1, s * 2.6, d);                   // dissolve before it would fill the screen
    vFade *= 1.0 - aFill * smoothstep(0.0, 1.0, uOut);                // record tiles thin out over the whole crossfade
    // distance: things emerge from the dark far away and come up to full brightness as they approach
    vFog = pow(smoothstep(150.0, 1100.0, d), 0.6) * uEase;
    // each background tile has its own dimness (lane pieces and anything right in front of you stay bright)
    vDim = mix(1.0, mix(0.4, 1.0, fract(aSeed * 91.7)), uEase * (1.0 - isLane) * smoothstep(60.0, 220.0, d));
    vDim *= 1.0 - aFill * 0.6 * uOut;                                 // ...and dim as they go, so it reads as a fade
    vDim *= mix(1.0, smoothstep(0.2, 0.9, uOut), isLane);             // clickable pieces come up from dark
    vLocal = uv;
    vBias = uEase * pow(smoothstep(45.0, 900.0, d), 0.75) * 4.0;      // depth of field through mip levels
    vec2 pad = 0.5 * exp2(vBias) / uTilePx + 0.004;                   // keep blurred samples inside the tile
    vec2 inset = mix(pad, 1.0 - pad, uv);
    vUv = vec2((aSlot.x + inset.x) / uGrid.x, 1.0 - (aSlot.y + 1.0 - inset.y) / uGrid.y);
    vHover = abs(float(gl_InstanceID) - uHover) < 0.5 ? 1.0 : 0.0;
    gl_Position = projectionMatrix * mv;
  }`

const frag = /* glsl */ `
  uniform sampler2D uAtlas; uniform vec3 uBg;
  varying vec2 vUv; varying vec2 vLocal; varying float vFade; varying float vFog; varying float vDim; varying float vBias; varying float vHover;
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  void main() {
    if (vFade < 0.999 && ign(gl_FragCoord.xy) > vFade) discard;      // order-free dithered dissolve
    vec2 q = abs(vLocal - 0.5) - 0.5 + 0.06;
    if (length(max(q, 0.0)) > 0.06) discard;                         // rounded corners
    vec3 c = texture2D(uAtlas, vUv, vBias).rgb;
    c = mix(uBg, c, vDim);
    c = mix(c, uBg, vFog);
    if (vHover > 0.5) c = mix(c, vec3(1.0), 0.12);
    gl_FragColor = vec4(c, 1.0);
  }`

export async function createRecord(opts: RecordOptions): Promise<RecordHandle> {
  const { container, hud, songs, atlas, callbacks } = opts
  const M = songs.length
  const AC = atlas.cols
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const listeners = new AbortController()
  // window listeners that all go away together on dispose
  function on<K extends keyof WindowEventMap>(
    type: K,
    fn: (e: WindowEventMap[K]) => void,
    o?: AddEventListenerOptions
  ): void {
    addEventListener(type, fn, { ...o, signal: listeners.signal })
  }

  const canvas = document.createElement('canvas')
  canvas.className = 'fixed inset-0 block h-full w-full touch-none'
  container.appendChild(canvas)

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance'
  })
  renderer.setClearColor(0x0a0a0b, 1)
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 8000)

  // ---------------- atlas: every cover in one texture ----------------
  let tex: THREE.Texture
  try {
    tex = await new THREE.TextureLoader().loadAsync(opts.atlasUrl)
  } catch (e) {
    renderer.dispose()
    canvas.remove()
    throw e
  }
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy()

  // ---------------- the record: tiles on concentric rings, tile size = brightness ----------------
  const cells: Cell[] = []
  {
    const R = CONFIG.discRadius
    const g = CONFIG.cell
    const n = Math.ceil(R / g)
    for (let row = -n; row < n; row++)
      for (let col = -n; col < n; col++) {
        const x = (col + 0.5) * g
        const y = (row + 0.5) * g
        const rad = Math.hypot(x, y)
        const rn = rad / R
        if (rn > 1) continue
        if (Math.abs(x) < g * 2.6 && Math.abs(y) < g * 2.6) continue // square spindle hole
        const r = rng((row + 500) * 1009 + col + 500, 17)
        const a = r()
        const b = r()
        let hs: number
        let groove = 0
        if (rn < 0.31) {
          if (a < 0.05) continue // label: big tiles, a few gaps
          hs = 0.8 + 0.2 * b
        } else if (rn < 0.4) {
          if (a < 0.45) continue // run-out: a dark, half-empty ring
          hs = 0.18
        } else if (rn > 0.955) {
          hs = 0.6 + 0.3 * b // rim: bright edge
        } else {
          if (a < 0.12) continue // grooves: small dots, some empty, a few sparkles
          hs = a > 0.94 ? 0.55 : 0.26 + 0.12 * b
          groove = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(rad * 2.4)) // banding that shows inside the light wedges
        }
        cells.push({
          x,
          y,
          d: D0 + r() * P,
          hs,
          groove,
          img: Math.floor(r() * M),
          seed: 0.6 * rn + 0.4 * r()
        })
      }
  }

  // ---------------- state ----------------
  const N = cells.length
  const T = N + LANE.n
  const CAP = T + CONFIG.motes
  const STRIDE = Math.max(1, Math.ceil(N / CONFIG.streamCount))
  const tileGen = new Int32Array(CAP).fill(-1)
  const tileImg = new Int32Array(CAP)
  const laneK = new Int32Array(LANE.n).fill(-1)
  const world: WorldTile[] = []
  let W = 1
  let H = 1
  let focal = 1
  let dirty = false
  let spin = 0

  const uniforms = {
    uAtlas: { value: tex },
    uGrid: { value: new THREE.Vector2(atlas.cols, atlas.rows) },
    uTilePx: { value: new THREE.Vector2(atlas.tile, atlas.tile) },
    uEase: { value: 0 },
    uOut: { value: 0 },
    uIntro: { value: 0 },
    uHover: { value: -1 },
    uSpin: { value: 0 },
    uTime: { value: 0 },
    uBg: { value: new THREE.Vector3(10 / 255, 10 / 255, 11 / 255) }
  }

  const geo = new THREE.PlaneGeometry(1, 1)
  const mk = (size: number): THREE.InstancedBufferAttribute => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(CAP * size), size)
    a.setUsage(THREE.DynamicDrawUsage)
    return a
  }
  const attr = { slot: mk(2), hs: mk(1), groove: mk(1), fill: mk(1), kind: mk(1), seed: mk(1) }
  geo.setAttribute('aSlot', attr.slot)
  geo.setAttribute('aHs', attr.hs)
  geo.setAttribute('aGroove', attr.groove)
  geo.setAttribute('aFill', attr.fill)
  geo.setAttribute('aKind', attr.kind)
  geo.setAttribute('aSeed', attr.seed)
  const material = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms })
  const mesh = new THREE.InstancedMesh(geo, material, CAP)
  mesh.frustumCulled = false

  const m4 = new THREE.Matrix4()
  const qI = new THREE.Quaternion()
  const vS = new THREE.Vector3()

  function setMatrix(i: number): void {
    const w = world[i]
    vS.set(w.h, w.h, 1)
    mesh.setMatrixAt(i, m4.compose(w.pos, qI, vS))
    dirty = true
  }
  // tile i shows song j, drawn from that song's slot in the atlas
  function setImage(i: number, j: number): void {
    tileImg[i] = j
    const slot = songs[j].art ?? 0
    attr.slot.array[i * 2] = slot % AC
    attr.slot.array[i * 2 + 1] = Math.floor(slot / AC)
    dirty = true
  }
  const laneIndexAt = (z: number): number => Math.max(0, Math.floor((z - LANE.z0) / LANE.step))

  // where a tile lives in a given generation: 0 = its place on the record, >0 = somewhere in the tunnel ahead
  function place(i: number, gen: number): void {
    const c = cells[i]
    const w = world[i]
    if (gen === 0) {
      const k = c.d / D0 // on the line from the camera through its spot on the record
      w.pos.set(c.x * k, c.y * k, -c.d)
      w.h = TILE * k
      // only every STRIDE-th tile flies on; the rest, and anything in the lane's way, dissolve as you leave
      w.fill = i % STRIDE !== 0 || Math.hypot(w.pos.x, w.pos.y) < LANE.rx
      setImage(i, c.img)
    } else if (i % STRIDE) {
      w.h = 0
      w.fill = false
    } else {
      const r = rng(i + 1, gen)
      const ang = r() * Math.PI * 2
      const rad = LANE.rx + (STREAM_R - LANE.rx) * Math.pow(r(), 0.8)
      w.h = 1.2 + Math.pow(r(), 2.5) * 6 // mostly small, a few large
      w.pos.set(Math.cos(ang) * rad, Math.sin(ang) * rad * 0.8, -(c.d + gen * P))
      w.fill = false
      // atmosphere previews the songs that reach the lane a little later
      setImage(i, (laneIndexAt(-w.pos.z) + 20 + Math.floor(r() * 200)) % M)
    }
    attr.fill.array[i] = w.fill ? 1 : 0
    setMatrix(i)
  }
  // a tile belongs to the first generation still ahead of the camera
  function recycle(): void {
    for (let i = 0; i < N; i++) {
      const d = cells[i].d
      const g = dist > d ? Math.ceil((dist - d) / P) : 0
      if (g !== tileGen[i]) {
        tileGen[i] = g
        place(i, g)
      }
    }
  }
  // a ring buffer of LANE.n tiles, laid on a spiral so neighbours never sit on top of each other
  function updateLane(): void {
    const first = Math.max(0, laneIndexAt(dist) - 1)
    for (let k = first; k < first + LANE.n; k++) {
      const s = k % LANE.n
      const i = N + s
      if (laneK[s] === k) continue
      laneK[s] = k
      const r = rng(k + 11, 99)
      const w = world[i]
      const a = k * GOLDEN + (r() - 0.5) * 0.5
      const rad = LANE.r0 + (LANE.r1 - LANE.r0) * r()
      w.h = LANE.h * (0.8 + r() * 0.5)
      w.pos.set(Math.cos(a) * rad, Math.sin(a) * rad * 0.75, -(LANE.z0 + k * LANE.step))
      setMatrix(i)
      setImage(i, k % M)
    }
  }
  function flush(): void {
    if (!dirty) return
    mesh.instanceMatrix.needsUpdate = true
    attr.slot.needsUpdate = attr.fill.needsUpdate = true
    dirty = false
  }

  function resize(): void {
    W = innerWidth
    H = innerHeight
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
    renderer.setSize(W, H, false)
    camera.aspect = W / H
    const size = (CONFIG.discRadius * 2) / 0.8 // the record fills 80% of the shorter side
    const fitH = 2 * Math.atan(size / 2 / D0)
    const fitW = 2 * Math.atan(size / 2 / D0 / camera.aspect)
    camera.fov = (Math.max(fitH, fitW) * 180) / Math.PI
    camera.updateProjectionMatrix()
    focal = H / (2 * Math.tan((camera.fov * Math.PI) / 360))
  }

  // ---------------- input: scroll flies the camera ----------------
  let target = 0
  let dist = 0
  let vel = 0
  let ease = 0
  let out = 0
  let mx = 0
  let my = 0
  let smx = 0
  let smy = 0
  let last = performance.now()
  let glide: { from: number; to: number; t0: number; dur: number; card: number | null } | null =
    null
  let introStart = 0
  let cardOpen = false
  let frame = 0

  function openCard(j: number): void {
    cardOpen = true
    callbacks.onCard(j)
  }
  function closeCard(): void {
    if (!cardOpen) return
    cardOpen = false
    callbacks.onCard(null)
  }
  function push(dy: number): void {
    if (cardOpen) closeCard()
    if (glide) {
      glide = null
      target = dist
    }
    target = Math.max(0, target + dy)
  }
  function glideTo(to: number, card: number | null): void {
    glide = {
      from: dist,
      to,
      t0: performance.now(),
      dur: reduced ? 1 : Math.min(2600, 1200 + Math.sqrt(Math.abs(to - dist)) * 14),
      card
    }
    vel = 0
  }
  function backToStart(): void {
    closeCard()
    if (dist >= 1) glideTo(0, null)
  }
  // Stop where the song's piece is a little ahead and is the one the caption names.
  function flyTo(j: number): void {
    closeCard()
    const base = Math.max(0, nowK) - (Math.max(0, nowK) % M)
    const k = [base + j - M, base + j, base + j + M]
      .filter((k) => k >= 0)
      .reduce((a, b) => (Math.abs(b - nowK) < Math.abs(a - nowK) ? b : a))
    glideTo(LANE.z0 + k * LANE.step - 125, j)
  }

  on(
    'wheel',
    (e: WheelEvent) => {
      if (opts.isOverlay(e.target)) return
      e.preventDefault()
      push(e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? innerHeight : 1) * SPEED)
    },
    { passive: false }
  )
  let ty: number | null = null
  let tt = 0
  on(
    'touchstart',
    (e: TouchEvent) => {
      ty = opts.isOverlay(e.target) ? null : e.touches[0].clientY
      tt = performance.now()
      vel = 0
    },
    { passive: true }
  )
  on(
    'touchmove',
    (e: TouchEvent) => {
      if (ty === null) return
      e.preventDefault()
      const y = e.touches[0].clientY
      const now = performance.now()
      const dy = (ty - y) * 1.6
      push(dy)
      vel = (dy / Math.max(8, now - tt)) * 16
      ty = y
      tt = now
    },
    { passive: false }
  )
  on('touchend', () => {
    ty = null
  })
  on('keydown', (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    if (e.key === 'Escape') return closeCard()
    if (e.key === 'Home') return backToStart()
    const step = { ArrowDown: 160, PageDown: 600, ' ': 600, ArrowUp: -160, PageUp: -600 }[e.key]
    if (step) {
      e.preventDefault()
      push(step)
    }
  })

  // ---------------- picking: tiles never tilt, so a ray/plane test per tile is enough ----------------
  const pointer = {
    x: 0,
    y: 0,
    in: false,
    down: null as { x: number; y: number; t: number } | null
  }
  on(
    'pointermove',
    (e: PointerEvent) => {
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.in = e.target === canvas
      mx = (e.clientX / innerWidth) * 2 - 1
      my = (e.clientY / innerHeight) * 2 - 1
    },
    { passive: true }
  )
  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  let hoverTile = -1

  function pick(): number {
    if (!pointer.in) return -1
    ndc.set((pointer.x / W) * 2 - 1, -(pointer.y / H) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    const o = ray.ray.origin
    const dir = ray.ray.direction
    const flying = out > 0.6
    const cs = Math.cos(spin)
    const sn = Math.sin(spin)
    let best = -1
    let bt = Infinity
    let bestPx = 0
    // motes (i >= T) are decoration only
    for (let i = 0; i < T; i++) {
      const w = world[i]
      if (!w.h || (flying ? w.fill : i >= N)) continue
      let x = w.pos.x
      let y = w.pos.y
      let h = w.h
      if (i < N) {
        // the same turn and halftone size the shader applies
        x = w.pos.x * cs - w.pos.y * sn
        y = w.pos.x * sn + w.pos.y * cs
        if (tileGen[i] === 0) {
          const c = cells[i]
          const sheen = Math.pow(Math.abs(Math.cos(Math.atan2(y, x) - SHEEN_AT)), 10)
          const hs = Math.min(1, c.hs + c.groove * 0.5 * sheen)
          h *= hs + (1 - hs) * ease
        }
      } else h *= Math.min(1, Math.max(0, (out - 0.2) / 0.8))
      const t = (w.pos.z - o.z) / dir.z
      if (t <= 0 || t >= bt) continue
      if (Math.abs(o.x + dir.x * t - x) > h / 2 || Math.abs(o.y + dir.y * t - y) > h / 2) continue
      const depth = camera.position.z - w.pos.z
      if (depth <= h * 1.7) continue // dissolving in front of the camera: look through it
      best = i
      bt = t
      bestPx = (h / depth) * focal
    }
    return bestPx >= MIN_CLICK_PX ? best : -1
  }
  function setHover(i: number): void {
    if (i === hoverTile) return
    hoverTile = i
    uniforms.uHover.value = i
    canvas.style.cursor = i >= 0 ? 'pointer' : ''
    if (i >= 0) {
      const s = songs[tileImg[i]]
      hud.textContent = `${s.title} · ${s.artist}`
      hud.hidden = false
    } else hud.hidden = true
  }
  on('pointerdown', (e: PointerEvent) => {
    pointer.down = { x: e.clientX, y: e.clientY, t: performance.now() }
  })
  on('pointerup', (e: PointerEvent) => {
    const d = pointer.down
    pointer.down = null
    if (!d || e.target !== canvas) return
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 || performance.now() - d.t > 600) return
    pointer.x = e.clientX
    pointer.y = e.clientY
    pointer.in = true
    const i = pick()
    if (i >= 0) openCard(tileImg[i])
  })

  // ---------------- caption: the song you are coming up to in the lane ----------------
  let nowK = -1
  function updateNow(): void {
    const k = Math.max(0, Math.ceil((dist + 60 - LANE.z0) / LANE.step))
    if (k === nowK) return
    nowK = k
    callbacks.onNow(k % M)
  }

  // ---------------- frame ----------------
  let wasAway = false
  let wasFlying = false
  function tick(now: number): void {
    frame = requestAnimationFrame(tick)
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    if (document.hidden) return // nothing to draw while the window is hidden
    if (ty === null && Math.abs(vel) > 0.1) {
      push(vel) // touch fling
      vel *= Math.exp(-dt * 3.5)
    }
    if (glide) {
      const t = Math.min(1, (now - glide.t0) / glide.dur)
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      dist = target = glide.from + (glide.to - glide.from) * e
      if (t >= 1) {
        const card = glide.card
        glide = null
        if (card !== null) openCard(card)
      }
    } else {
      dist += (target - dist) * (reduced ? 1 : 1 - Math.exp(-dt * 4))
      if (Math.abs(target - dist) < 0.01) dist = target
    }
    smx += (mx - smx) * (1 - Math.exp(-dt * 1.5))
    smy += (my - smy) * (1 - Math.exp(-dt * 1.5))
    const away = Math.min(1, dist / CONFIG.leaveSpan)
    ease = away * away * (3 - 2 * away)
    out = Math.min(1, Math.max(0, (dist - FADE0) / (FADE1 - FADE0)))
    uniforms.uOut.value = out
    if (!reduced) spin += dt * CONFIG.spin * (1 - ease) // the record only turns while you are at it
    uniforms.uEase.value = ease
    uniforms.uSpin.value = spin
    uniforms.uTime.value = reduced ? 0 : now / 1000
    uniforms.uIntro.value = reduced ? 99 : (now - introStart) / 1000
    if (dist > 8 !== wasAway) {
      wasAway = dist > 8
      callbacks.onAway(wasAway)
    }
    if (out > 0.6 !== wasFlying) {
      wasFlying = out > 0.6
      callbacks.onFlying(wasFlying)
    }
    const drift = reduced ? 0 : 0.5 + ease * 2.5
    camera.position.set(smx * drift, -smy * drift, -dist)
    camera.lookAt(smx * drift * 0.6, -smy * drift * 0.6, -dist - 200)
    camera.updateMatrixWorld()
    recycle()
    updateLane()
    flush()
    updateNow()
    setHover(pick())
    if (hoverTile >= 0) {
      hud.style.left = pointer.x + 'px'
      hud.style.top = pointer.y + 'px'
    }
    renderer.render(scene, camera)
  }

  // ---------------- start ----------------
  for (let i = 0; i < CAP; i++) {
    world[i] = { pos: new THREE.Vector3(0, 0, 1e6), h: 0, fill: false }
    if (i < N) {
      // the record's tiles
      attr.hs.array[i] = cells[i].hs
      attr.groove.array[i] = cells[i].groove
      attr.seed.array[i] = cells[i].seed
      tileGen[i] = 0
      place(i, 0)
    } else if (i < T) {
      // the lane
      attr.hs.array[i] = 1
      attr.kind.array[i] = 1
      setMatrix(i)
    } else {
      // motes: each one heads for a random spot on the record
      const r = rng(i + 1, 41)
      const c = cells[Math.floor(r() * N)]
      const k = c.d / D0
      world[i].pos.set(c.x * k, c.y * k, -c.d)
      world[i].h = TILE * k
      attr.hs.array[i] = 1
      attr.kind.array[i] = 2
      attr.seed.array[i] = r()
      setMatrix(i)
      setImage(i, Math.floor(r() * M))
    }
  }
  updateLane()
  flush()
  scene.add(mesh)

  resize()
  on('resize', resize)
  introStart = last = performance.now()
  frame = requestAnimationFrame(tick)

  return {
    backToStart,
    flyTo,
    openCard,
    closeCard,
    dispose() {
      cancelAnimationFrame(frame)
      listeners.abort()
      hud.hidden = true
      geo.dispose()
      material.dispose()
      tex.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    }
  }
}
