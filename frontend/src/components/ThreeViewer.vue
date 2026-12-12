<template>
  <div ref="container" class="three-container">
    <canvas ref="canvas" style="width: 100%; height: 100%; display: block;"></canvas>
    <!-- CAD rulers (top + left), drawn in 2D over the WebGL canvas -->
    <canvas ref="rulerCanvas" class="ruler-canvas"></canvas>
    <!-- Preview of a tool (sidebar): step through what it found (← / →),
         apply it, or close the preview (✕ / Esc). -->
    <div v-if="nav.action" class="hl-nav">
      <template v-if="nav.total > 0">
        <button class="hl-nav-btn" :title="t('navPrev')" @click="navStep(-1)">‹</button>
        <span class="hl-nav-count">{{ nav.index >= 0 ? `${nav.index + 1} / ${nav.total}` : t('navSpots', { n: nav.total }) }}</span>
        <button class="hl-nav-btn" :title="t('navNext')" @click="navStep(1)">›</button>
        <span class="hl-nav-sep"></span>
      </template>
      <button v-if="APPLY_LABEL[nav.action]" class="hl-apply" :disabled="nav.busy" @click="applyReview">
        <span v-if="nav.busy" class="hl-spinner"></span>
        {{ t(APPLY_LABEL[nav.action]) }}
      </button>
      <button class="hl-close" :title="t('closePreview')" :aria-label="t('closePreview')" @click="closeReview">
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"
             fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.three-container {
  width: 100%;
  height: 100%;
  overflow: hidden;
  position: relative;
}
.hl-nav {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 999px;
  background: var(--card-bg, #fff);
  border: 1px solid var(--panel-border, #d0d4da);
  box-shadow: var(--panel-shadow, 0 2px 8px rgba(0, 0, 0, 0.15));
  font-size: 13px;
  user-select: none;
}
.hl-nav-btn {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1px solid var(--ctrl-border, #d4dae1);
  background: var(--ctrl-bg, #fff);
  color: var(--hl-text);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.hl-nav-btn:hover { background: var(--ctrl-hover, #eef1f5); }
.hl-nav-count {
  min-width: 74px;
  text-align: center;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-strong, #222);
}
.hl-nav-sep { width: 1px; height: 20px; margin: 0 4px; background: var(--ctrl-border, #d4dae1); }
.hl-apply {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 14px;
  border: none;
  border-radius: 999px;
  background: var(--hl);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.hl-apply:hover:not(:disabled) { background: var(--hl-hover); }
.hl-apply:disabled { cursor: default; opacity: 0.8; }
.hl-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted, #7f8c8d);
  cursor: pointer;
}
.hl-close:hover { background: var(--hover-bg, rgba(0, 0, 0, 0.05)); color: var(--text-strong, #222); }
.hl-spinner {
  width: 12px;
  height: 12px;
  border: 2px solid rgba(255, 255, 255, 0.4);
  border-top-color: #fff;
  border-radius: 50%;
  animation: hl-spin 0.7s linear infinite;
}
@keyframes hl-spin { to { transform: rotate(360deg); } }
.ruler-canvas {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;   /* clicks pass through to the 3D canvas */
}
</style>

<script setup>
import { ref, reactive, onMounted, onBeforeUnmount } from 'vue'
import { t } from '../translations'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import * as THREE from 'three'
import eventBus from '../eventBus'
import { buildToolpath, isGreen, isRasterColor, categorize, SPEED_MM_S, computeDoubleRemoval, rotateData, detectFixColors, detectRemoveWhite, detectTinySegments, detectJoinCurves, detectTransparency, detectWatermarks, alignTopLeft, rampSegments, annotateRuns, movePolyline, accelFor, cornerPenaltyFor, forcedStopsFor, moveExtraTime, DEFAULT_PATH_ORDER, dist, setTessellationTolerance, RASTER_BITMAP_MARK } from '../toolpath'
import { getStoredDark } from '../theme'
import { getStoredViewSettings, TESSELLATION_TOL_BY_KEY } from '../viewSettings'
import { ensureImageInk, getImageInk, grayImageUrl } from '../imageInk'

// Restored once here (module scope, evaluated on first import) rather than
// read individually per variable below - same "self-source on mount, don't
// only wait for a broadcast" reasoning as getStoredDark(), so this stays
// correct even if ViewToggles ever mounts after ThreeViewer or not at all.
const restoredViewSettings = getStoredViewSettings()
// Curve quality: a fixed level only in Profi mode, otherwise it follows the zoom.
let autoTess = !restoredViewSettings.proMode || !TESSELLATION_TOL_BY_KEY[restoredViewSettings.tessellation]
let tessTol = autoTess ? TESSELLATION_TOL_BY_KEY.normal : TESSELLATION_TOL_BY_KEY[restoredViewSettings.tessellation]
setTessellationTolerance(tessTol)

import { downloadPdf } from '../pdf/client.js'
import { AUTOPILOT_STEPS, runEdit as runEditOn, runAutopilot } from '../autopilot'

const container = ref(null)
const canvas    = ref(null)
const rulerCanvas = ref(null)
let scene, camera, renderer, controls
let rectangleFrame
let drawingGroup       // THREE.Group for imported geometry
let highlightGroup     // overlay group for the Remove-Doubles highlight
let headMarker         // little laser print-head icon at the current head position
let canvWidth, canvHeight
const VIEW_REF_HALF_H = 400  // world half-height (mm) of the frustum at zoom 1
let contentBox = null        // bbox of the last loaded design (for re-framing)

// Cutter state - default to Edgar 1000×700 mm
let cutterW = 1000
let cutterH = 700

// Retained so we can rebuild the toolpath when a toggle changes without
// reading the file again.
let currentData = null
// Defaults below are restored from localStorage (see viewSettings.js) so a
// reload comes back exactly as left; ViewToggles re-broadcasts the same
// values once on its own mount (its state is the interactive source of truth
// after that), which is what live-updates these while the page stays open.
let optimizePath = restoredViewSettings.pathOrder    // algorithm id: 'file' | 'nn' | '2opt' (see toolpath.js)
let rasterMode   = restoredViewSettings.rasterMode   // 'lines' (scan lines) | 'block' (filled) | 'outline'
// Autopilot / Remove Watermarks align the drawing 5 mm from the corner (sidebar switch)
let alignCorner  = restoredViewSettings.alignCorner !== false
let debugColors  = restoredViewSettings.debugColors  // colour every segment randomly (to count them)
let showTravel   = restoredViewSettings.showTravel   // draw the dotted "Leerwege" (travel) moves
let speedGradient = restoredViewSettings.speedGradient // debug: colour segments by speed (accel debugging)
let lineMaterial = null    // toolpath line material (for live travel show/hide)
let showRulers   = restoredViewSettings.showRulers   // CAD-style rulers along the top + left edges (mm)
let imagesGray   = restoredViewSettings.imagesGray   // show images in grayscale, the way the laser engraves them
const grayReady = new Map()      // image data URL -> grayscale data URL (imageInk.js grayImageUrl)
const grayPending = new Set()
let lastRulerSig = ''      // redraw the rulers only when the view actually changes
let tinyBoxes = []         // bounding boxes of parts small enough to fall through the grid

// Per-colour (cut/vector-engrave/raster/other - mirrors the breakdown panel's
// rows) view-only visibility, driven by the eye buttons on those rows in
// DownloadComponent. Purely cosmetic: hidden kinds are skipped when building
// the drawn geometry below, but the toolpath timeline (runTime/headRun) keeps
// advancing through them unchanged, so the estimated time and the playback
// clock never depend on what's currently shown.
let hiddenKinds = new Set()
// [{ k, minX, minY, maxX, maxY }] sorted by k = time bin index; see lasedBox().
let revealBins = []
let dragging = false   // true while the user is panning/zooming by hand

// Head speeds + raster pitch from the selected printer/material (profiles.js).
// Default to the placeholders until a material is chosen.
let currentSpeeds = SPEED_MM_S
let currentRasterPitch = undefined   // undefined → buildToolpath default
let currentAccel = 0                 // mm/s² (0 → constant-speed timing)

// Travel "Leerwege" are drawn as dotted gray lines: dash on/off length in mm.
const TRAVEL_DASH = 3
const TRAVEL_GAP  = 2

// Opacity of the faint full-design preview drawn under the playback progress
const PREVIEW_OPACITY = 0.2

// Colour helpers. In dark mode, dark line colours (black, dark blue, …) are
// lightened so they stay visible on the dark background.
const hexToRGB = (hex) => {
  const c = hex || '#000000'
  return [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255]
}
const adjustForTheme = ([r, g, b]) => {
  if (!isDark) return [r, g, b]
  const lum = 0.299 * r + 0.587 * g + 0.114 * b
  if (lum < 0.55) {
    const t = ((0.55 - lum) / 0.55) * 0.75   // mix toward white, more for darker colours
    return [r + (1 - r) * t, g + (1 - g) * t, b + (1 - b) * t]
  }
  return [r, g, b]
}
// Bitmap raster scan lines carry a MARKER colour (toolpath.js's
// RASTER_BITMAP_MARK), not a real one - a fixed hex can't work in both themes
// (white vanishes on the light theme's white bed, a mid gray looks washed out
// on the dark theme's dark bed). Resolve it to a real colour per theme instead.
const lineRGB = (hex) => {
  if (hex && hex.toLowerCase() === RASTER_BITMAP_MARK) {
    return isDark ? [1, 1, 1] : [0.25, 0.25, 0.25]
  }
  return adjustForTheme(hexToRGB(hex))
}
const themedColor = (hex) => { const [r, g, b] = lineRGB(hex); return new THREE.Color(r, g, b) }

// Playback state for the single toolpath line. The reveal axis is TIME (so the
// head moves slower through engraves than rapid travels), driven entirely by the
// shader's uProgress uniform.
//   material : the ShaderMaterial whose uProgress uniform we advance
//   total    : total toolpath duration (s)
//   segCount : number of line segments (debug / stats)
let playback = null

// Playback clock - the reveal is advanced per render frame by real elapsed time
// (×speed) for smooth motion, instead of coarse integer slider steps.
let pbPlaying = false
let pbSpeed   = 1
let pbTime    = 0            // current head time along the toolpath (seconds)
const pbClock = new THREE.Clock()

// ── Init ──────────────────────────────────────────────────────────────────────
const initThree = () => {
  scene = new THREE.Scene()

  canvWidth  = container.value.clientWidth
  canvHeight = container.value.clientHeight

  renderer = new THREE.WebGLRenderer({ canvas: canvas.value, antialias: true })
  // updateStyle=false: keep the canvas's own `width/height: 100%` CSS instead
  // of letting three pin it to a pixel size. While the sidebar is being
  // dragged the container resizes every frame, and a canvas pinned to the
  // PREVIOUS size leaves a strip of un-painted container for a frame.
  renderer.setSize(canvWidth, canvHeight, false)
  container.value.appendChild(renderer.domElement)
  applyTheme()

  // Orthographic camera looking straight at the z=0 plane. Fitting is done via
  // camera.zoom + controls (so zoom-to-cursor and panning compose cleanly).
  camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000)
  camera.position.set(0, 0, 5)
  camera.lookAt(0, 0, 0)

  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableZoom   = true
  controls.enablePan    = true
  controls.enableRotate = false
  controls.screenSpacePanning = true
  controls.zoomToCursor = true   // wheel zooms toward the mouse, not the centre
  // Left AND right drag pan (rotate is disabled, so left was otherwise unused).
  controls.mouseButtons = {
    LEFT:   THREE.MOUSE.PAN,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT:  THREE.MOUSE.PAN,
  }

  // Any hands-on interaction wins over a running camera flight - being unable
  // to interrupt an animation is worse than not having one.
  controls.addEventListener('start', () => { camFlight = null; dragging = true })
  controls.addEventListener('end', () => { dragging = false })
  // Render straight away while dragging instead of waiting for the next
  // animation frame. OrbitControls already applies a pan synchronously inside
  // its pointermove handler, so by the time this fires the camera is exact -
  // only the PICTURE was a frame behind, which is what made the content look
  // like it trails the cursor. Browsers coalesce pointermove to one per frame,
  // so this does not multiply the render count.
  controls.addEventListener('change', () => {
    if (!dragging || !renderer) return
    updateHeadMarker()
    renderer.render(scene, camera)
    drawRulers()
  })

  headMarker = makeHeadMarker()
  scene.add(headMarker)

  applyFrustum()
  frameBox(bedBox())   // start framed on the bed; loading a file re-frames it
  animate()
}

// ── Theme ─────────────────────────────────────────────────────────────────────
// Read the persisted preference directly (not just via the 'theme-changed' event)
// so a fresh mount - e.g. coming back from the mobile layout, which unmounts and
// remounts this component, always starts in sync with the rest of the UI.
let isDark = getStoredDark()
const THEME = {
  light: { bg: 0xdde1e7, bed: 0xffffff, border: 0xd0d4da },
  dark:  { bg: 0x17181b, bed: 0x2a2c30, border: 0x3a3d42 },
}

const applyTheme = () => {
  if (!scene || !renderer) return
  const t = isDark ? THEME.dark : THEME.light
  scene.background = new THREE.Color(t.bg)
  renderer.setClearColor(t.bg)
  drawCutterFrame()   // redraw bed with themed colours
}

const handleThemeChanged = (dark) => {
  isDark = !!dark
  applyTheme()
  // Rebuild the design so line/fill colours re-adjust for the new theme.
  // drawObjects preserves the current playback position by default.
  if (currentData) drawObjects(currentData)
}

// ── Camera ────────────────────────────────────────────────────────────────────
// Frustum is a fixed reference size (aspect-corrected); all fitting/zoom is done
// through camera.zoom so OrbitControls' zoom-to-cursor and pan work naturally.
const applyFrustum = () => {
  if (!camera || !renderer) return
  const aspect = canvWidth / canvHeight
  camera.left   = -VIEW_REF_HALF_H * aspect
  camera.right  =  VIEW_REF_HALF_H * aspect
  camera.top    =  VIEW_REF_HALF_H
  camera.bottom = -VIEW_REF_HALF_H
  camera.updateProjectionMatrix()
  renderer.setSize(canvWidth, canvHeight, false)   // see initThree for updateStyle=false
}

const bedBox = () => ({ minX: 0, maxX: cutterW, minY: -cutterH, maxY: 0 })

// Centre the view on `box` and zoom so it fits with a little padding.
//
// Only things that genuinely FLOAT over the canvas get a reserved strip. The
// playback/download dock no longer does (it sits in normal flow below the
// viewer, so the container is already the free area, reserving for it here
// as well used to push the workspace visibly too high). The top-right control
// column still does float, so the workspace centres between the sidebar and
// that column rather than the window edge: 42px of button + 16px of margin,
// plus a little breathing room.
const RIGHT_INSET_PX = 72

// Where the camera would have to sit for `box` to fill the usable area.
const framingFor = (box, pad = 1.12) => {
  const cx0 = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const bw = Math.max(1, box.maxX - box.minX)
  const bh = Math.max(1, box.maxY - box.minY)
  const aspect = canvWidth / canvHeight
  const viewW = VIEW_REF_HALF_H * aspect * 2
  const viewH = VIEW_REF_HALF_H * 2
  // Fit into (and centre within) the area LEFT of the floating control column.
  const inset = Math.min(RIGHT_INSET_PX, canvWidth * 0.4)
  const usableFrac = (canvWidth - inset) / canvWidth
  const zoom = Math.min((viewW * usableFrac) / (bw * pad), viewH / (bh * pad))
  // Look at a point half the reserved strip to the RIGHT of the box centre, so
  // the box lands centred in the usable area instead of the full canvas.
  const worldPerPx = viewW / (zoom * canvWidth)
  return { zoom, cx: cx0 + (inset / 2) * worldPerPx, cy }
}

const applyFraming = ({ zoom, cx, cy }) => {
  camera.zoom = zoom
  camera.position.set(cx, cy, 5)
  camera.lookAt(cx, cy, 0)
  controls.target.set(cx, cy, 0)
  camera.updateProjectionMatrix()
  controls.update()
}

const frameBox = (box, pad = 1.12) => {
  if (!camera || !box || !isFinite(box.minX)) return
  camFlight = null            // a jump beats an in-flight animation
  applyFraming(framingFor(box, pad))
}

// ── Animated framing ─────────────────────────────────────────────────────────
// Same destination as frameBox, flown to instead of jumped to. Zoom is
// interpolated GEOMETRICALLY (exp of the lerped log), not linearly: zoom is a
// scale factor, so a linear ramp from 0.4 to 8 spends most of the flight
// already zoomed in and lands in a rush. In log space every step scales the
// view by the same factor, which is what reads as an even zoom.
const FLIGHT_MS = 800            // shortest flight; longer jumps take up to FLIGHT_MAX_MS
const FLIGHT_MAX_MS = 1600
let camFlight = null

// Smooth zoom-and-pan path (van Wijk & Nuij 2003, the one d3-zoom uses).
// Zoom and pan are ONE motion along it: interpolating them separately (zoom
// in log space, centre linearly) zoomed in first and only then seemed to pan,
// because the centre's remaining offset got magnified with the zoom. On a far
// jump the path zooms out a little, pans, and zooms back in.
// Views are [cx, cy, w], w = visible world height. Returns t (0..1) -> view,
// plus its length S (for the duration).
const ZOOM_RHO = Math.SQRT2
const zoomPath = ([x0, y0, w0], [x1, y1, w1]) => {
  const dx = x1 - x0, dy = y1 - y0, d2 = dx * dx + dy * dy
  if (d2 < 1e-12) {                          // pure zoom
    const S = Math.log(w1 / w0) / ZOOM_RHO
    return { S: Math.abs(S), at: (t) => [x0 + t * dx, y0 + t * dy, w0 * Math.exp(ZOOM_RHO * t * S)] }
  }
  const d1 = Math.sqrt(d2), r2 = ZOOM_RHO * ZOOM_RHO, r4 = r2 * r2
  const b0 = (w1 * w1 - w0 * w0 + r4 * d2) / (2 * w0 * r2 * d1)
  const b1 = (w1 * w1 - w0 * w0 - r4 * d2) / (2 * w1 * r2 * d1)
  const q0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0)
  const q1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1)
  const S = (q1 - q0) / ZOOM_RHO
  const ch0 = Math.cosh(q0), sh0 = Math.sinh(q0)
  return {
    S,
    at: (t) => {
      const s = t * S
      const u = (w0 / (r2 * d1)) * (ch0 * Math.tanh(ZOOM_RHO * s + q0) - sh0)
      return [x0 + u * dx, y0 + u * dy, (w0 * ch0) / Math.cosh(ZOOM_RHO * s + q0)]
    },
  }
}

// Gentle start and end - a cubic felt snappy (most of the motion in the middle).
const easeInOutSine = (u) => (1 - Math.cos(Math.PI * u)) / 2

const flyToBox = (box, pad = 1.12) => {
  if (!camera || !box || !isFinite(box.minX)) return
  const to = framingFor(box, pad)
  const from = { zoom: camera.zoom, cx: controls.target.x, cy: controls.target.y }
  // Already there (within a pixel and a per-mille of zoom): don't animate a
  // no-op, it just looks like a stutter.
  const worldPerPx = (VIEW_REF_HALF_H * (canvWidth / canvHeight) * 2) / (camera.zoom * canvWidth)
  if (Math.abs(Math.log(to.zoom / from.zoom)) < 0.001 &&
      Math.hypot(to.cx - from.cx, to.cy - from.cy) < worldPerPx) return
  const H = VIEW_REF_HALF_H * 2               // visible world height at zoom 1
  const path = zoomPath([from.cx, from.cy, H / from.zoom], [to.cx, to.cy, H / to.zoom])
  // Longer paths (big zoom change, far jump) take longer, within limits.
  const ms = Math.min(FLIGHT_MAX_MS, Math.max(FLIGHT_MS, path.S * 380))
  camFlight = { path, ms, to, t0: performance.now() }
}

// Advanced once per frame from animate().
const stepCamFlight = () => {
  if (!camFlight) return
  const u = Math.min(1, (performance.now() - camFlight.t0) / camFlight.ms)
  if (u >= 1) { applyFraming(camFlight.to); camFlight = null; return }   // land exactly
  const [cx, cy, w] = camFlight.path.at(easeInOutSine(u))
  applyFraming({ zoom: (VIEW_REF_HALF_H * 2) / w, cx, cy })
}

// Bounding box of all loaded content (vectors, filled paths, images).
const computeContentBBox = (data) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const grow = (x, y) => {
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
  }
  for (const o of data) {
    if (o.type === 'l') { grow(o.x1, o.y1); grow(o.x2, o.y2) }
    else if (o.type === 'c') { grow(o.x1, o.y1); grow(o.x2, o.y2); grow(o.x3, o.y3); grow(o.x4, o.y4) }
    else if (o.type === 'fp') {
      for (const c of o.path) {
        if ('x'  in c) grow(c.x,  c.y)
        if ('x1' in c) grow(c.x1, c.y1)
        if ('x2' in c) grow(c.x2, c.y2)
      }
    } else if (o.type === 'img') { grow(o.x, o.y); grow(o.x + o.w, o.y - o.h) }
  }
  return isFinite(minX) ? { minX, minY, maxX, maxY } : null
}

// ── Cutter frame ──────────────────────────────────────────────────────────────
// The bed is drawn as a subtle "sheet of paper": a fill, a soft drop shadow
// offset to the bottom-right, and a thin light border (no hard black frame).
// Origin (0,0) = top-left corner.  X → right, Y → down (negative).
// Build a soft drop-shadow mesh: a blurred black rectangle drawn to a canvas and
// mapped onto a plane sized so its solid core matches the bed, offset to the
// bottom-left. The opaque bed fill (drawn on top) hides the part under the bed.
const makeBedShadow = () => {
  const cw = 512
  const ch = Math.max(64, Math.round(cw * cutterH / cutterW))
  const margin = 56          // canvas px padding around the rect for the blur
  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, cw, ch)
  ctx.filter = 'blur(26px)'
  ctx.fillStyle = '#000000'
  ctx.fillRect(margin, margin, cw - 2 * margin, ch - 2 * margin)

  const tex = new THREE.CanvasTexture(canvas)
  tex.minFilter = THREE.LinearFilter

  // World size so the solid (pre-blur) rect maps exactly onto the bed.
  const planeW = cutterW * cw / (cw - 2 * margin)
  const planeH = cutterH * ch / (ch - 2 * margin)
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(planeW, planeH),
    new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false,
      opacity: isDark ? 0.55 : 0.22,
    }),
  )
  // Centre on the bed, then offset toward the bottom-left.
  mesh.position.set(cutterW / 2 - 18, -cutterH / 2 - 18, -0.4)
  return mesh
}

const drawCutterFrame = () => {
  if (rectangleFrame) {
    scene.remove(rectangleFrame)
    rectangleFrame.traverse(o => {
      if (o.geometry) o.geometry.dispose()
      if (o.material) { o.material.map?.dispose(); o.material.dispose() }
    })
  }
  const t = isDark ? THEME.dark : THEME.light
  const group = new THREE.Group()
  const L = 0, R = cutterW, T = 0, B = -cutterH

  // Soft drop shadow (bottom-left).
  group.add(makeBedShadow())

  // Bed fill - white (light) / dark gray (dark).
  const fill = new THREE.Mesh(
    new THREE.PlaneGeometry(cutterW, cutterH),
    new THREE.MeshBasicMaterial({ color: t.bed }),
  )
  fill.position.set(cutterW / 2, -cutterH / 2, -0.2)
  group.add(fill)

  // Thin subtle outline.
  const verts = new Float32Array([
    L, T, 0,  R, T, 0,   R, T, 0,  R, B, 0,
    R, B, 0,  L, B, 0,   L, B, 0,  L, T, 0,
  ])
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3))
  const border = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: t.border }))
  border.position.z = -0.1
  group.add(border)

  rectangleFrame = group
  scene.add(group)
}

// ── Cutter selection ──────────────────────────────────────────────────────────
const handleCutterSelected = (cutter) => {
  cutterW = cutter.bedWidth
  cutterH = cutter.bedHeight
  drawCutterFrame()
  // Re-frame on the content if a design is loaded, otherwise on the new bed.
  frameBox(contentBox || bedBox())
  checkFit()
}

// ── Material/printer speeds ───────────────────────────────────────────────────
const handleSpeedsChanged = ({ speeds, rasterPitch, accel } = {}) => {
  if (speeds) currentSpeeds = speeds
  currentRasterPitch = rasterPitch
  currentAccel = accel || 0
  if (currentData) drawObjects(currentData)   // keeps timeline position
}

// ── Fit check (does the design fit the bed, maybe only rotated?) ──────────────
const checkFit = () => {
  if (!contentBox) { eventBus.emit('fit-status', { ok: true }); return }
  const bw = contentBox.maxX - contentBox.minX
  const bh = contentBox.maxY - contentBox.minY
  const TOL = 0.5  // mm slack
  const fitsAsIs = bw <= cutterW + TOL && bh <= cutterH + TOL
  const fitsRot  = bw <= cutterH + TOL && bh <= cutterW + TOL
  // Fits by size but lies (partly) off the PAGE of the file (the export keeps
  // that page size, so the overhang would be cut off when printed) or off the
  // bed - e.g. a drawing that filled the whole page and was moved to the
  // corner. Only a note: placing it is the user's call; "An Ecke rücken" in
  // the banner moves it back if wanted.
  const off = (w, h) => contentBox.minX < -TOL || contentBox.maxX > w + TOL ||
                        contentBox.maxY > TOL || contentBox.minY < -h - TOL
  const page = currentData && currentData.find((o) => o.type === 'mbox')
  const offPage = page && off(page.w, page.h)
  if (fitsAsIs && (offPage || off(cutterW, cutterH))) {
    const area = offPage ? { w: page.w, h: page.h } : { w: cutterW, h: cutterH }
    // Moving to 5 mm from the corner only helps if it then fits.
    const canAlign = bw + 5 <= area.w + TOL && bh + 5 <= area.h + TOL
    eventBus.emit('fit-status', { ok: false, outside: offPage ? 'page' : 'bed', canAlign,
      area: { w: Math.round(area.w), h: Math.round(area.h) } })
  }
  else if (fitsAsIs) eventBus.emit('fit-status', { ok: true })
  else eventBus.emit('fit-status', {
    ok: false, canRotate: fitsRot,
    design: { w: Math.round(bw), h: Math.round(bh) },
    bed: { w: cutterW, h: cutterH },
  })
}

// ── Lines / objects update ────────────────────────────────────────────────────
const handleLinesUpdate = (lines) => {
  currentData = lines
  undoStack = []; redoStack = []; emitUndoState()   // new file: nothing to undo
  clearHighlight()
  hiddenKinds.clear()                             // fresh design → every colour visible again
  drawObjects(lines, { resetPlayback: true })   // new design → timeline back to 0
  // Centre + fit the view on the freshly loaded design.
  contentBox = computeContentBBox(lines)
  frameBox(contentBox || bedBox())
  checkFit()
  scheduleScan()
  // Images first count with their whole rectangle; once their pixels are
  // analysed (imageInk.js) only the inked rows/spans do - rebuild then, unless
  // another file has been loaded meanwhile.
  ensureImageInk(lines).then((changed) => {
    if (!changed || !currentData) return
    if (currentData !== lines && !sameUpload(lines)) return
    drawObjects(currentData)
  })
}

// Edits replace currentData with a new array but keep its image objects' data
// URLs; a different upload has different ones (or none).
const sameUpload = (lines) => {
  const urls = new Set(lines.filter((o) => o.type === 'img').map((o) => o.data))
  return currentData.some((o) => o.type === 'img' && urls.has(o.data))
}

// Toggle: show images in grayscale - what the driver actually engraves (darker
// burns more). Colour images otherwise look like they keep their colours.
const handleImagesGrayChanged = (on) => {
  imagesGray = !!on
  if (currentData) drawObjects(currentData)
}

// Reset the view: re-centre + re-fit, flown to rather than snapped to.
//
//   all      - the whole design (or the bare bed if nothing is loaded), the
//              same framing a fresh upload already gets
//   lasered  - only what the playback head has already burned
//   visible  - only the colours that are not hidden via the breakdown panel
//   highlight - what an analysing tool found (drawHighlight); with this mode
//              chosen the view also flies there on every analysis
//
// A mode with nothing to show (nothing lasered yet, every colour hidden) falls
// back to the full design rather than framing an empty box.
const handleResetView = (mode) => {
  const box = (mode === 'highlight' && highlightBox)
           || (mode === 'lasered' && lasedBox(pbTime))
           || (mode === 'visible' && visibleContentBBox())
           || contentBox
           || bedBox()
  flyToBox(box)
}

// Bounding box of the content that is currently DRAWN, i.e. with the colours
// hidden in the breakdown panel left out. Derived from the source objects with
// the same kind mapping the draw pass uses, so it cannot drift from what is on
// screen.
const visibleContentBBox = () => {
  if (!currentData || hiddenKinds.size === 0) return contentBox
  const visible = currentData.filter((o) => {
    if (o.type === 'img') return !hiddenKinds.has('raster')
    if (o.type === 'fp') return !hiddenKinds.has(fpKindGroup(o.fill))
    const cat = categorize(o.color || '#000000')
    const group = cat === 'blue' ? 'cut' : cat === 'red' ? 'engrave'
                : (cat === 'green' || cat === 'gray') ? 'raster' : 'other'
    return !hiddenKinds.has(group)
  })
  return visible.length ? computeContentBBox(visible) : null
}

// Bounding box of everything already burned at time `t`.
//
// The reveal itself happens per-fragment on the GPU from a single uniform, so
// there is no CPU-side list of "what is visible now" to read. Building one per
// segment would cost megabytes on a big file, so drawObjects instead buckets
// the drawn segments into fixed time bins (REVEAL_BIN_S) and keeps one box per
// bin - a few thousand boxes for the longest jobs. Framing is padded anyway, so
// the bin granularity is invisible.
const REVEAL_BIN_S = 0.25
const lasedBox = (t) => {
  if (!revealBins || !revealBins.length || !(t > 0)) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const last = Math.floor(t / REVEAL_BIN_S)
  for (const b of revealBins) {
    if (b.k > last) break
    if (b.minX < minX) minX = b.minX
    if (b.minY < minY) minY = b.minY
    if (b.maxX > maxX) maxX = b.maxX
    if (b.maxY > maxY) maxY = b.maxY
  }
  return isFinite(minX) ? { minX, minY, maxX, maxY } : null
}

// ── Which time the UI shows ──────────────────────────────────────────────────
// buildToolpath returns BOTH: stats.displayTime is what the Job Manager puts on
// screen, stats.totalTime how long the machine actually takes (calibration.js
// REALITY). Everything downstream reads stats.totalTime, so the switch happens
// here, once - no consumer needs to know there are two numbers.
let lastStats = null
let showMachineEstimate = !!restoredViewSettings.showMachineEstimate

const shownTime = () => (showMachineEstimate
  ? (lastStats.displayTime ?? lastStats.totalTime)
  : lastStats.totalTime)

const publishStats = () => {
  if (!lastStats) return
  eventBus.emit('toolpath-stats', { ...lastStats, totalTime: shownTime() })
}

const handleTimeBasisChanged = (on) => {
  showMachineEstimate = !!on
  publishStats()
}

// ── Per-colour visibility (breakdown panel's eye buttons) ─────────────────────
// Maps a toolpath move/fill to the same cut/engrave/raster/other bucket the
// breakdown panel groups its rows by.
const kindGroupOf = (m) => {
  if (m.category === 'raster') return 'raster'
  if (m.category === 'blue') return 'cut'
  if (m.category === 'red') return 'engrave'
  return 'other'
}
const fpKindGroup = (fillHex) => {
  const cat = categorize(fillHex || '#000000')
  if (cat === 'blue') return 'cut'
  if (cat === 'red') return 'engrave'
  if (cat === 'green' || cat === 'gray') return 'raster'
  return 'other'
}

const handleKindVisibilityChanged = ({ kind, hidden } = {}) => {
  if (!kind) return
  if (hidden) hiddenKinds.add(kind); else hiddenKinds.delete(kind)
  if (currentData) drawObjects(currentData)
}

// ── Rotate the whole design 90° (offered when it only fits rotated) ───────────
// ── Undo / Redo ───────────────────────────────────────────────────────────────
// Every change to the drawing (edit tools, Autopilot, rotating) keeps the
// previous object list - they are replaced, never changed in place, so this is
// just a reference per step. Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) and the buttons
// in ViewToggles; App.vue shows what was undone. A new file clears both.
const UNDO_MAX = 50
let undoStack = [], redoStack = []
const emitUndoState = () => eventBus.emit('undo-state', {
  canUndo: undoStack.length > 0, canRedo: redoStack.length > 0,
  undoLabel: undoStack.at(-1)?.label, redoLabel: redoStack.at(-1)?.label,
})
const pushUndo = (label, before) => {
  undoStack.push({ data: before, label })
  if (undoStack.length > UNDO_MAX) undoStack.shift()
  redoStack = []
  emitUndoState()
}
const sameBox = (a, b) => !a || !b ? a === b
  : Math.abs(a.minX - b.minX) + Math.abs(a.maxX - b.maxX) + Math.abs(a.minY - b.minY) + Math.abs(a.maxY - b.maxY) < 1e-6
const stepHistory = (from, to, kind) => {
  if (!from.length || !currentData) return
  const e = from.pop()
  to.push({ data: currentData, label: e.label })
  const boxBefore = contentBox
  currentData = e.data
  afterEdit(false)
  if (!sameBox(boxBefore, contentBox)) frameBox(contentBox || bedBox())   // moved/rotated: re-frame
  emitUndoState()
  eventBus.emit('undo-applied', { kind, label: e.label })
}
const handleUndo = () => stepHistory(undoStack, redoStack, 'undo')
const handleRedo = () => stepHistory(redoStack, undoStack, 'redo')
const onUndoKey = (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return
  const el = document.activeElement
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
  const k = e.key.toLowerCase()
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); handleUndo() }
  else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); handleRedo() }
}

// Banner button for a drawing that lies off the bed: back to 5 mm from the corner.
const handleAlignDesign = () => {
  if (!currentData) return
  const aligned = alignTopLeft(currentData)
  if (aligned === currentData) return
  pushUndo('align', currentData)
  currentData = aligned
  afterEdit(true)
}

const handleRotateDesign = (dir) => {
  if (!currentData) return
  pushUndo('rotate', currentData)
  currentData = rotateData(currentData, dir === 'ccw' ? 'ccw' : 'cw')
  clearHighlight()
  drawObjects(currentData)
  contentBox = computeContentBBox(currentData)
  frameBox(contentBox || bedBox())
  checkFit()
  scheduleScan()
}

// Toggle: optimise the cut order (mimic the printer's path optimiser) vs cut in
// file order. Rebuilds from the retained data - no re-fetch.
const handleOptimizeChanged = (algo) => {
  optimizePath = algo || 'file'
  if (currentData) drawObjects(currentData)
}

// Sidebar switch: may Autopilot / Remove Watermarks move the drawing to the
// corner? Only affects the next run, nothing is moved now.
const handleAlignCornerChanged = (on) => { alignCorner = on !== false }

// Raster regions: scan lines / filled block / outline-only block. Rebuilds geometry.
const handleRasterModeChanged = (mode) => {
  rasterMode = (mode === 'block' || mode === 'outline') ? mode : 'lines'
  if (currentData) drawObjects(currentData)
}

// Curve viewing fidelity (bezier flatness tolerance, mm). Only affects how
// closely rendered curves hug the true path - not the time estimate.
// 'auto' (the default, and always outside Profi mode): follows the zoom, see
// checkAutoTess.
const handleTessellationChanged = (tolMm) => {
  autoTess = tolMm === 'auto'
  if (autoTess) { tessZoomSeen = 0; return }      // next frame picks the level
  tessTol = tolMm
  setTessellationTolerance(tolMm)
  if (currentData) drawObjects(currentData)
}

// Automatic curve quality: about half a screen pixel off the true curve, in
// three steps so zooming does not rebuild the drawing all the time - and only
// once the zoom has rested for a moment (a camera flight counts as moving).
const TESS_LEVELS = [TESSELLATION_TOL_BY_KEY.normal, TESSELLATION_TOL_BY_KEY.fine, TESSELLATION_TOL_BY_KEY.ultra]
let tessZoomSeen = 0, tessTimer = null
const checkAutoTess = () => {
  if (!autoTess || !camera || camera.zoom === tessZoomSeen) return
  tessZoomSeen = camera.zoom
  clearTimeout(tessTimer)
  tessTimer = setTimeout(() => {
    const mmPerPx = (VIEW_REF_HALF_H * 2) / (camera.zoom * canvHeight)
    const tol = TESS_LEVELS.find((l) => l <= mmPerPx / 2) ?? TESS_LEVELS.at(-1)
    if (tol === tessTol) return
    tessTol = tol
    setTessellationTolerance(tol)
    if (currentData) drawObjects(currentData)
  }, 400)
}

// Toggle: colour every segment randomly (debug aid for counting). Rebuilds.
const handleDebugColorsChanged = (enabled) => {
  debugColors = !!enabled
  if (currentData) drawObjects(currentData)
}

// Toggle: show/hide the dotted travel "Leerwege". Cheap - just flips a shader
// uniform; the segments stay in the geometry so timing/head position is intact.
const handleShowTravelChanged = (enabled) => {
  showTravel = enabled !== false
  if (lineMaterial) lineMaterial.uniforms.uShowTravel.value = showTravel ? 1 : 0
}

// Toggle: colour segments by speed (debug acceleration). The gradient is computed
// per-fragment in the shader, so this is just a uniform flip - no rebuild.
const handleSpeedGradientChanged = (enabled) => {
  speedGradient = !!enabled
  if (lineMaterial) lineMaterial.uniforms.uGradient.value = speedGradient ? 1 : 0
}

// ── Edits: Fix Colors / Remove White / Remove Doubles ─────────────────────────
// Unified two-step flow driven by the sidebar:
//   'edit-detect' → highlight what WOULD change + report the count (no mutation)
//   'edit-apply'  → perform it (mutates currentData → flows into the PDF export)
//   'edit-cancel' → just drop the highlight
// The result is reported back as 'edit-result' { action, count, phase }.
// What one tool would change on `data`: { segs, count }, nothing drawn.
const detectEdit = (action, data) => {
  if (action === 'doubles') { const r = computeDoubleRemoval(data); return { segs: r.removed, count: r.removed.length } }
  if (action === 'colors') return detectFixColors(data)
  if (action === 'white') return detectRemoveWhite(data)
  if (action === 'transparency') return detectTransparency(data)
  if (action === 'tinysegs') return detectTinySegments(data)
  if (action === 'joincurves') return detectJoinCurves(data)
  if (action === 'watermarks') return detectWatermarks(data)
  return { segs: [], count: 0 }
}

const handleEditDetect = ({ action }) => {
  if (!currentData) { eventBus.emit('edit-result', { action, count: 0, phase: 'detect' }); return }
  const { segs, count } = detectEdit(action, currentData)
  // Join Curves marks thousands of short pieces by nature - rings there would
  // just be noise, the thick lines show the paths well enough. It marks nearly
  // the whole drawing, so there is nothing to step through either.
  drawHighlight(segs, { rings: action !== 'joincurves', steps: action !== 'joincurves' })
  if (count > 0) nav.action = action              // opens the bar to apply it
  eventBus.emit('edit-result', { action, count, phase: 'detect' })
}

// ── File check ───────────────────────────────────────────────────────────────
// Every tool's detector once, after each change of the drawing, reported as
// 'edit-scan' { counts }; the sidebar shows only the tools that find something.
// One tool per step with a frame in between, so the page stays responsive
// and the sidebar's progress bar ('edit-scan-progress') can move. A newer
// change of the drawing abandons a running check.
// After an edit it waits `delay` ms: each step blocks the page for a moment,
// and right after an edit the total time is counting down (DownloadComponent)
// - running both at once made the count stall halfway.
const SCAN_AFTER_EDIT_MS = 1100
let scanTimer = null, scanRun = 0
// After the next paint - or after 100 ms at the latest: a hidden tab gets no
// animation frames at all, and the check should not stall there.
const afterPaint = (fn) => {
  let done = false
  const go = () => { if (!done) { done = true; fn() } }
  requestAnimationFrame(() => setTimeout(go, 0))
  return setTimeout(go, 100)
}
const nextFrame = (fn) => { scanTimer = afterPaint(fn) }
const scheduleScan = (delay = 0) => {
  clearTimeout(scanTimer)
  const run = ++scanRun, data = currentData
  if (!data) return
  if (delay > 0) {
    scanTimer = setTimeout(() => { if (run === scanRun) scheduleScan() }, delay)
    return
  }
  const total = AUTOPILOT_STEPS.length, counts = {}
  let i = 0
  eventBus.emit('edit-scan-progress', { done: 0, total })
  const step = () => {
    if (run !== scanRun || data !== currentData) return
    const a = AUTOPILOT_STEPS[i++]
    counts[a] = detectEdit(a, data).count
    if (i < total) { eventBus.emit('edit-scan-progress', { done: i, total }); nextFrame(step) }
    else eventBus.emit('edit-scan', { counts })
  }
  nextFrame(step)
}

// One edit on `data`, no drawing (autopilot.js - shared with the mobile view).
const runEdit = (action, data) => runEditOn(action, data, { alignCorner })

// Redraw after edits; `reframe` when the drawing may have moved (watermark
// removal re-aligns it to the top-left corner).
const afterEdit = (reframe) => {
  clearHighlight()
  drawObjects(currentData)
  contentBox = computeContentBBox(currentData)
  if (reframe) frameBox(contentBox || bedBox())
  checkFit()
  scheduleScan(SCAN_AFTER_EDIT_MS)
}

const handleEditApply = ({ action }) => {
  if (!currentData) { eventBus.emit('edit-result', { action, count: 0, phase: 'applied' }); return }
  const timeBefore = lastStats ? shownTime() : 0
  const r = runEdit(action, currentData)
  if (r.data !== currentData) pushUndo(action, currentData)
  currentData = r.data
  afterEdit(action === 'watermarks' && r.count > 0)
  // Kurven verbinden also reports how many paths came out and how much time it
  // saves on the CURRENT settings - with "Optimieren" off that is the whole
  // point, with it on the machine already drives through and the gain is ~0.
  const extra = action === 'joincurves'
    ? { paths: r.paths, saved: lastStats ? Math.max(0, timeBefore - shownTime()) : 0 }
    : {}
  eventBus.emit('edit-result', { action, count: r.count, phase: 'applied', ...extra })
  emitTimeSaved(timeBefore)
}

// What an edit bought, for the total time display (DownloadComponent counts
// down to the new time and shows the difference for a moment).
const emitTimeSaved = (before) => {
  if (!lastStats || !before) return
  const after = shownTime()
  if (before - after >= 1) eventBus.emit('time-saved', { from: before, to: after })
}

// ── Autopilot: all edits in a row, one click (autopilot.js) ──────────────────
const handleAutopilot = () => {
  if (!currentData) {
    eventBus.emit('autopilot-result', { changed: 0, total: AUTOPILOT_STEPS.length, saved: 0 })
    return
  }
  const timeBefore = lastStats ? shownTime() : 0
  const { data, results, moved } = runAutopilot(currentData, { alignCorner })
  if (data !== currentData) pushUndo('autopilot', currentData)
  currentData = data
  afterEdit(results[0].count > 0 || moved)
  for (const r of results) eventBus.emit('edit-result', { ...r, phase: 'applied', autopilot: true })
  eventBus.emit('autopilot-result', {
    changed: results.filter((r) => r.count > 0).length + (moved ? 1 : 0),
    total: AUTOPILOT_STEPS.length + 1,
    saved: lastStats ? Math.max(0, timeBefore - shownTime()) : 0,
  })
  emitTimeSaved(timeBefore)
}

const handleEditCancel = () => clearHighlight()

// Overlay over the removed pieces, drawn above everything else, in the
// highlight colour --hl (theme.css - one place for the viewer, the bar and the
// sidebar).
// Three layers, so that even one 0,005 mm piece is found at a glance:
//   1. the rest of the drawing is faded (a translucent sheet in bed colour);
//   2. the pieces themselves, HL_LINE_PX wide on screen, so a line still
//      reads as a line (its course, not just a position);
//   3. only where the pieces are too short to see (< HL_RING_LEN_MM): a calm,
//      steady ring of FIXED SCREEN SIZE around the spot (pieces within
//      HL_CLUSTER_MM merged into one), whatever the zoom. No pulsing - that
//      was found stressful.
// All three are transparent-pass objects with an explicit renderOrder: the
// lines used to be drawn in the opaque pass, i.e. BEFORE the sheet, and came
// out greyed under it.
// With the reset-view mode "Hervorgehobenes" the view flies to what was found.
const HL_CLUSTER_MM = 4
const HL_MAX_RINGS = 400       // beyond that the lines themselves are plenty visible
const HL_RING_LEN_MM = 1       // pieces shorter than this get a ring
const HL_LINE_PX = 3
// A theme colour (theme.css) as a three.js colour, read from the page - so the
// branding variables decide the viewer's colours too.
const cssColor = (name, fallback) => {
  const v = container.value && getComputedStyle(container.value).getPropertyValue(name).trim()
  try { return new THREE.Color(v || fallback) } catch { return new THREE.Color(fallback) }
}
const hlColor = () => cssColor('--hl', '#C600C3')
let highlightRings = null
let highlightLineMat = null
let highlightBox = null        // bbox of the highlighted pieces (reset-view 'highlight')
// Step-through: every spot (pieces in one HL_CLUSTER_MM cell) in a walking
// order, the one shown now gets a big steady ring (navMarker).
let highlightSpots = []
let navMarker = null
const nav = reactive({ action: '', busy: false, total: 0, index: -1 })
// Text of the bar's apply button, per tool.
const APPLY_LABEL = {
  watermarks: 'watermarksArmedN', white: 'whiteArmedN', transparency: 'transparencyArmedN', colors: 'colorsArmedN',
  tinysegs: 'tinySegsArmedN', doubles: 'doublesArmedN', joincurves: 'joinCurvesArmedN',
}
// Apply from the bar: the spinner paints first, then the (blocking) edit runs.
const applyReview = () => {
  if (!nav.action || nav.busy) return
  const action = nav.action
  nav.busy = true
  afterPaint(() => {
    handleEditApply({ action })              // redraws, which closes the preview
    eventBus.emit('edit-review-closed')
  })
}
const closeReview = () => {
  if (!nav.action) return
  clearHighlight()
  eventBus.emit('edit-review-closed')
}
// At least 20 mm across, so a single crumb does not zoom in endlessly.
const padBox = (b) => {
  const p = (lo, hi) => { const c = (lo + hi) / 2, h = Math.max(10, (hi - lo) / 2 + 3); return [c - h, c + h] }
  const [minX, maxX] = p(b.minX, b.maxX), [minY, maxY] = p(b.minY, b.maxY)
  return { minX, maxX, minY, maxY }
}
// A steady ring of fixed screen size: `radius` and `half` (half the line
// width) as fractions of the point sprite.
const ringMaterial = (sizePx, radius = 0.44, half = 0.025) => new THREE.ShaderMaterial({
  transparent: true, depthTest: false,
  // ShaderMaterial does no colour conversion: hand it the plain sRGB values.
  uniforms: { uSize: { value: sizePx * renderer.getPixelRatio() }, uColor: { value: hlColor().convertLinearToSRGB() } },
  vertexShader: `uniform float uSize; void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uSize; }`,
  fragmentShader: `uniform vec3 uColor; void main() {
    float d = length(gl_PointCoord - 0.5);
    float alpha = smoothstep(0.035, 0.0, abs(d - ${radius.toFixed(3)}) - ${half.toFixed(3)});
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(uColor, alpha * 0.9); }`,
})
const showNavMarker = (spot) => {
  if (navMarker) { highlightGroup?.remove(navMarker); navMarker.geometry.dispose(); navMarker.material.dispose(); navMarker = null }
  if (!spot || !highlightGroup) return
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([spot.cx, spot.cy, 0.3]), 3))
  navMarker = new THREE.Points(g, ringMaterial(64, 0.44, 0.03))
  navMarker.renderOrder = 13
  highlightGroup.add(navMarker)
}
const navStep = (d) => {
  if (!highlightSpots.length) return
  const n = highlightSpots.length
  nav.index = nav.index < 0 ? (d > 0 ? 0 : n - 1) : (nav.index + d + n) % n
  const s = highlightSpots[nav.index]
  showNavMarker(s)
  // Centred on the spot's point (where the ring is), wide enough for its box.
  const hw = Math.max(s.cx - s.minX, s.maxX - s.cx), hh = Math.max(s.cy - s.minY, s.maxY - s.cy)
  flyToBox(padBox({ minX: s.cx - hw, maxX: s.cx + hw, minY: s.cy - hh, maxY: s.cy + hh }))
}
const onNavKey = (e) => {
  if (!nav.action || e.ctrlKey || e.metaKey || e.altKey) return
  const el = document.activeElement
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
  if (e.key === 'Escape') { closeReview(); return }
  if (!highlightSpots.length) return
  if (e.key === 'ArrowRight') { e.preventDefault(); navStep(1) }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); navStep(-1) }
}
// `spots` (boxes): the stops for the step-through and where the rings go,
// instead of clustering the pieces (the tiny-parts view passes one per part).
const drawHighlight = (segs, { rings = true, steps = true, spots = null } = {}) => {
  clearHighlight()
  if (!segs || segs.length === 0) return
  const verts = []
  for (const s of segs) verts.push(s.x1, s.y1, 0, s.x2, s.y2, 0)
  if (!verts.length) return
  highlightGroup = new THREE.Group()

  const th = isDark ? THEME.dark : THEME.light
  const fade = new THREE.Mesh(
    new THREE.PlaneGeometry(cutterW * 3, cutterH * 3),
    new THREE.MeshBasicMaterial({ color: th.bed, transparent: true, opacity: 0.7, depthTest: false }))
  fade.position.set(cutterW / 2, -cutterH / 2, 0.15)
  fade.renderOrder = 10
  highlightGroup.add(fade)

  const geo = new LineSegmentsGeometry()
  geo.setPositions(verts)
  highlightLineMat = new LineMaterial({ color: hlColor(), linewidth: HL_LINE_PX, transparent: true, depthTest: false })
  highlightLineMat.resolution.set(canvWidth || 1, canvHeight || 1)
  const line = new LineSegments2(geo, highlightLineMat)
  line.position.z = 0.2   // above the toolpath line (z 0.05) and content
  line.renderOrder = 11
  highlightGroup.add(line)

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const s of segs) {
    minX = Math.min(minX, s.x1, s.x2); maxX = Math.max(maxX, s.x1, s.x2)
    minY = Math.min(minY, s.y1, s.y2); maxY = Math.max(maxY, s.y1, s.y2)
  }
  highlightBox = padBox({ minX, maxX, minY, maxY })

  // Spots: pieces in the same HL_CLUSTER_MM cell. All of them are stops for
  // the step-through; only the SHORT ones get a ring.
  const spotCells = new Map(), cells = new Map()
  for (const s of segs) {
    const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2
    const k = `${Math.floor(mx / HL_CLUSTER_MM)}|${Math.floor(my / HL_CLUSTER_MM)}`
    const sp = spotCells.get(k)
    if (sp) {
      sp.minX = Math.min(sp.minX, s.x1, s.x2); sp.maxX = Math.max(sp.maxX, s.x1, s.x2)
      sp.minY = Math.min(sp.minY, s.y1, s.y2); sp.maxY = Math.max(sp.maxY, s.y1, s.y2)
    } else {
      spotCells.set(k, { minX: Math.min(s.x1, s.x2), maxX: Math.max(s.x1, s.x2), minY: Math.min(s.y1, s.y2), maxY: Math.max(s.y1, s.y2) })
    }
    if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) >= HL_RING_LEN_MM) continue
    const c = cells.get(k)
    if (c) { c.x += mx; c.y += my; c.n++ } else cells.set(k, { x: mx, y: my, n: 1 })
  }
  // A spot's point is where its small ring sits (the mean of its short
  // pieces), so the big ring of the step-through lands on it; the middle of
  // its box is only the fallback (no short pieces, or given spots).
  const ringAt = (k) => { const c = !spots && cells.get(k); return c ? { cx: c.x / c.n, cy: c.y / c.n } : null }
  // Walking order: nearest next spot, starting top-left - no zig-zag across the bed.
  const pool = (spots ? spots.map((b) => [null, b]) : [...spotCells.entries()])
    .map(([k, b]) => ({ minX: b.minX, maxX: b.maxX, minY: b.minY, maxY: b.maxY,
                        cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, ...ringAt(k) }))
  if (spots) {                                    // one ring per given spot
    cells.clear()
    for (const b of pool) cells.set(cells.size, { x: b.cx, y: b.cy, n: 1 })
  }
  highlightSpots = []
  let at = { x: -Infinity, y: Infinity }
  if (pool.length) {
    let first = 0
    pool.forEach((p, i) => { if (p.cx - p.cy < pool[first].cx - pool[first].cy) first = i })   // most top-left
    at = pool[first]
    highlightSpots.push(pool.splice(first, 1)[0])
  }
  while (pool.length) {
    let bi = 0, bd = Infinity
    for (let i = 0; i < pool.length; i++) { const d = (pool[i].cx - at.cx) ** 2 + (pool[i].cy - at.cy) ** 2; if (d < bd) { bd = d; bi = i } }
    at = pool.splice(bi, 1)[0]
    highlightSpots.push(at)
  }
  if (!steps) highlightSpots = []
  nav.total = highlightSpots.length
  nav.index = -1
  if (rings && cells.size > 0 && cells.size <= HL_MAX_RINGS) {
    const pos = []
    for (const c of cells.values()) pos.push(c.x / c.n, c.y / c.n, 0.25)
    const pg = new THREE.BufferGeometry()
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3))
    highlightRings = new THREE.Points(pg, ringMaterial(30, 0.36, 0.035))
    highlightRings.renderOrder = 12
    highlightGroup.add(highlightRings)
  }
  scene.add(highlightGroup)
  if (getStoredViewSettings().focusMode === 'highlight') flyToBox(highlightBox)
}

const clearHighlight = () => {
  highlightRings = null
  highlightLineMat = null
  highlightBox = null
  highlightSpots = []
  navMarker = null
  if (nav.action === TINY_VIEW) eventBus.emit('tiny-highlight-shown', false)
  Object.assign(nav, { action: '', busy: false, total: 0, index: -1 })
  if (!highlightGroup) return
  scene.remove(highlightGroup)
  highlightGroup.traverse(o => { o.geometry?.dispose(); o.material?.dispose() })
  highlightGroup = null
}

// ── Tiny-part highlight (may fall through the grid) ───────────────────────────
// Same look as a tool's preview: the rest faded, the parts' outlines in the
// highlight colour with a ring each, and the bar to step through them - just
// without an apply button, it is only a hint. On demand from the hint in the
// time breakdown (DownloadComponent), which hears back when it closes
// ('tiny-highlight-shown').
const TINY_VIEW = 'tinyparts'
const showTinyParts = () => {
  eventBus.emit('edit-review-closed')             // a tool's preview gives way
  const segs = []
  for (const b of tinyBoxes) {
    const o = b.outline || []
    for (let i = 1; i < o.length; i++) segs.push({ x1: o[i - 1].x, y1: o[i - 1].y, x2: o[i].x, y2: o[i].y })
  }
  drawHighlight(segs, { spots: tinyBoxes })
  if (!highlightGroup) { eventBus.emit('tiny-highlight-shown', false); return }
  nav.action = TINY_VIEW
  eventBus.emit('tiny-highlight-shown', true)
}
const handleTinyHighlight = (on) => {
  if (on) showTinyParts()
  else if (nav.action === TINY_VIEW) clearHighlight()
}

// ── Playback progress ─────────────────────────────────────────────────────────
// Reveals the toolpath as a solid line that grows *smoothly* along its length.
// Whole completed segments are drawn, plus a partial leading segment interpolated
// to the exact head position - so the tip glides between vertices (cf. the old
// program's draw_path_layer) instead of snapping vertex-by-vertex.
// Reveal the toolpath up to time `target` (seconds). Draws all completed
// segments plus a partial leading segment whose tip is interpolated to the exact
// head position, so the line grows continuously between vertices.
const revealAtTime = (target) => {
  const pb = playback
  if (!pb || pb.total <= 0) return
  // The GPU does the rest: every fragment with its time <= uProgress draws solid,
  // the rest faint - so the reveal is exact and smooth from a single uniform.
  const t = Math.min(pb.total, Math.max(0, target))
  for (const m of pb.materials) m.uniforms.uProgress.value = t
}

// Emit the current head position as a 0–100 progress so the UI slider follows.
const emitTick = () => {
  const total = playback ? playback.total : 0
  eventBus.emit('playback_tick', total > 0 ? (pbTime / total) * 100 : 0)
}

// ── Laser print-head marker ───────────────────────────────────────────────────
// A little crosshair-in-a-ring icon that sits at the current head position so the
// cutter's location is obvious during playback. Built at unit scale and rescaled
// every frame to stay a constant size on screen regardless of zoom.
const headColor = () => cssColor('--brand-2', '#00ADC6')   // Hauptfarbe 2
const HEAD_PX    = 11         // on-screen ring radius (px)

// Custom icon: drop a `printhead.svg` (or `printhead.png`) into frontend/public/
// and it replaces the built-in crosshair. The icon is centred on the head and
// kept a constant size on screen. Unit footprint matches the drawn marker.
const makeHeadMarker = () => {
  const g = new THREE.Group()
  const seg = []
  const N = 36, R = 1
  for (let i = 0; i < N; i++) {                       // ring outline
    const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2
    seg.push(Math.cos(a0) * R, Math.sin(a0) * R, 0, Math.cos(a1) * R, Math.sin(a1) * R, 0)
  }
  const inr = 0.35, outr = 1.7                         // crosshair (open centre)
  seg.push(-outr, 0, 0, -inr, 0, 0,  inr, 0, 0, outr, 0, 0,
            0, -outr, 0, 0, -inr, 0,  0, inr, 0, 0, outr, 0)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(seg), 3))
  g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: headColor() })))
  g.add(new THREE.Mesh(new THREE.CircleGeometry(0.18, 16),
                       new THREE.MeshBasicMaterial({ color: headColor() })))  // centre dot
  g.position.z = 0.3   // above the toolpath line and highlight
  g.visible = false
  loadHeadIcon(g)      // swap in a custom png/svg if one is present
  return g
}

// Try printhead.svg then printhead.png from /public; on success replace the
// drawn icon with a camera-facing sprite. Silent fallback to the crosshair.
const loadHeadIcon = (group) => {
  const loader = new THREE.TextureLoader()
  const swap = (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }))
    sprite.scale.set(3.4, 3.4, 1)   // ≈ the crosshair footprint (unit space)
    for (const c of [...group.children]) { group.remove(c); c.geometry?.dispose?.(); c.material?.dispose?.() }
    group.add(sprite)
  }
  // BASE_URL, not '/': the app may be served from a sub folder
  const base = import.meta.env.BASE_URL
  loader.load(`${base}printhead.svg`, swap, undefined,
    () => loader.load(`${base}printhead.png`, swap, undefined, () => {}))
}

// Distance travelled after time `tl` into a run of length S that starts at rest
// with target speed v and acceleration a (the inverse of the shader's timeAt).
const distAtTime = (tl, S, v, a) => {
  if (!a || a <= 0 || !v || v <= 0) return v > 0 ? Math.min(S, v * tl) : 0
  const dAcc = (v * v) / (2 * a)
  if (2 * dAcc <= S) {                       // trapezoid
    const tAcc = v / a
    const tCruiseEnd = tAcc + (S - 2 * dAcc) / v
    const Ttot = tCruiseEnd + tAcc
    if (tl <= tAcc) return 0.5 * a * tl * tl
    if (tl <= tCruiseEnd) return dAcc + v * (tl - tAcc)
    const td = Math.min(tl, Ttot) - tCruiseEnd
    return Math.min(S, (S - dAcc) + v * td - 0.5 * a * td * td)
  }
  const tPeak = Math.sqrt(S / a)             // triangle (never reaches v)
  const vPeak = a * tPeak
  if (tl <= tPeak) return 0.5 * a * tl * tl
  const td = Math.min(tl, 2 * tPeak) - tPeak
  return Math.min(S, S / 2 + vPeak * td - 0.5 * a * td * td)
}

// XY at arc-length `s` along a run's polyline (pts + cumulative arc-length cum).
const xyAtArc = (run, s) => {
  const { pts, cum } = run
  const last = cum.length - 1
  if (s <= 0) return pts[0]
  if (s >= cum[last]) return pts[last]
  let lo = 0, hi = last
  while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m + 1] < s) lo = m + 1; else hi = m }
  const c0 = cum[lo], c1 = cum[lo + 1]
  const f = c1 > c0 ? (s - c0) / (c1 - c0) : 0
  return { x: pts[lo].x + (pts[lo + 1].x - pts[lo].x) * f,
           y: pts[lo].y + (pts[lo + 1].y - pts[lo].y) * f }
}

// Head XY at toolpath time `t` (seconds): find the active run, invert the
// velocity profile to an arc-length, then map that to a point - so the marker
// accelerates/decelerates exactly like the shader reveal.
const headPosAt = (t) => {
  const runs = playback ? playback.runs : null
  if (!runs || runs.length === 0) return null
  if (t <= runs[0].t0) return runs[0].pts[0]
  let lo = 0, hi = runs.length - 1                     // last run with t0 <= t
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (runs[m].t0 <= t) lo = m; else hi = m - 1 }
  const run = runs[lo]
  const tl = Math.max(0, Math.min(run.T, t - run.t0))  // clamp into the run (gaps park at its end)
  return xyAtArc(run, distAtTime(tl, run.S, run.v, run.a ?? currentAccel))
}

const updateHeadMarker = () => {
  if (!headMarker) return
  const p = playback ? headPosAt(pbTime) : null
  if (!p) { headMarker.visible = false; return }
  headMarker.position.set(p.x, p.y, 0.3)
  // Keep a constant on-screen size: world units per pixel at the current zoom.
  const worldPerPx = (VIEW_REF_HALF_H * 2) / (camera.zoom * canvHeight)
  headMarker.scale.setScalar(HEAD_PX * worldPerPx)
  headMarker.visible = true
}

// ── Playback controls (driven from PlayBack.vue) ──────────────────────────────
const handlePlayPause = (playing) => {
  pbPlaying = !!playing
  if (pbPlaying && playback && pbTime >= playback.total) pbTime = 0 // restart from end
  pbClock.getDelta() // reset delta so we don't jump after a pause
}
const handleSpeed = (s) => { pbSpeed = Number(s) || 1 }
const handleSeek = (progress) => {
  if (!playback) return
  pbTime = playback.total * (Math.min(100, Math.max(0, progress)) / 100)
  revealAtTime(pbTime)
}

// ── Draw imported geometry ────────────────────────────────────────────────────
const drawObjects = (data, { resetPlayback = false } = {}) => {
  if (!data || data.length === 0) return
  // Preserve the current playback position across rebuilds (toggles, edits,
  // theme) so changing a setting doesn't snap the timeline back to the start.
  // Only a fresh file load resets it.
  const prevTotal = playback ? playback.total : 0
  const keepPos   = !resetPlayback && prevTotal > 0
  const prevFrac  = keepPos ? Math.min(1, Math.max(0, pbTime / prevTotal)) : 0
  const prevPlaying = keepPos && pbPlaying
  if (drawingGroup) scene.remove(drawingGroup)

  drawingGroup = new THREE.Group()

  // ── Static content: filled paths (text/shapes) and raster images ──────────
  // These are engraving content but not vector toolpaths, so they render fully
  // and are not part of the cut/travel playback ordering.
  data.forEach(obj => {
    if (obj.type === 'fp') {
      if (hiddenKinds.has(fpKindGroup(obj.fill))) return
      // ShapePath handles multi-subpath correctly (holes in letters, etc.).
      // ShapePath has no closePath(); each moveTo starts a new subpath and
      // fills auto-close, so the 'Z' commands are intentionally ignored.
      const sp = new THREE.ShapePath()
      for (const cmd of obj.path) {
        if      (cmd.cmd === 'M') sp.moveTo(cmd.x, cmd.y)
        else if (cmd.cmd === 'L') sp.lineTo(cmd.x, cmd.y)
        else if (cmd.cmd === 'C') sp.bezierCurveTo(cmd.x1, cmd.y1, cmd.x2, cmd.y2, cmd.x, cmd.y)
      }
      // Pick the fill rule from the OUTER contour's winding (the largest-area
      // subpath). Fonts wind their contours in opposite directions (TrueType
      // CW outers vs PostScript/CFF CCW outers), so a hardcoded value fills the
      // counter (e.g. the eye of an 'e') for half of all fonts. Detecting it
      // per glyph makes the fill correct regardless of the font.
      let outerAbs = 0, isCCW = true
      for (const sub of sp.subPaths) {
        const pts = sub.getPoints(16)
        let a = 0
        for (let i = 0; i < pts.length; i++) {
          const j = (i + 1) % pts.length
          a += pts[i].x * pts[j].y - pts[j].x * pts[i].y
        }
        if (Math.abs(a) > outerAbs) { outerAbs = Math.abs(a); isCCW = a > 0 }
      }
      const rasterFill = isRasterColor(obj.fill || '#000000')
      for (const s of sp.toShapes(isCCW)) {
        const geo = new THREE.ShapeGeometry(s)
        const mat = new THREE.MeshBasicMaterial({
          color: themedColor(obj.fill || '#000000'),
          side: THREE.DoubleSide,
          // Raster fills (green or grayscale) are engraved as a raster (below); show
          // them faintly so the animated raster lines are visible on top.
          transparent: rasterFill,
          opacity: rasterFill ? 0.3 : 1,
        })
        drawingGroup.add(new THREE.Mesh(geo, mat))
      }
    } else if (obj.type === 'img') {
      if (hiddenKinds.has('raster')) return   // images are always raster-engraved content
      // Grayscale view: use the converted copy once it exists; the first time,
      // convert in the background and rebuild when it's ready.
      let url = obj.data
      if (imagesGray) {
        const g = grayReady.get(obj.data)
        if (g) url = g
        else if (!grayPending.has(obj.data)) {
          grayPending.add(obj.data)
          grayImageUrl(obj.data).then((gu) => {
            grayReady.set(obj.data, gu)
            if (imagesGray && currentData) drawObjects(currentData)
          }).catch((e) => console.warn('[viewer] grayscale conversion failed:', e))
        }
      }
      const texture = new THREE.TextureLoader().load(url)
      // obj.x/obj.y is the top-left corner (x right, y down as negative). When the
      // design was rotated, obj.rot says by how much; the plane keeps the image's
      // own dimensions and the mesh is rotated to fill the (swapped) footprint.
      const r = (((obj.rot || 0) % 360) + 360) % 360
      const swap = r === 90 || r === 270
      const geo = new THREE.PlaneGeometry(swap ? obj.h : obj.w, swap ? obj.w : obj.h)
      // obj.alpha: the extraction applied the PDF's soft mask (transparent PNG).
      const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: !!obj.alpha })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.set(obj.x + obj.w / 2, obj.y - obj.h / 2, obj.is_background ? -0.1 : 0.01)
      if (r) mesh.rotation.z = r * Math.PI / 180
      drawingGroup.add(mesh)
    }
  })

  // ── Toolpath: ordered machine moves (engrave → cut, optional optimise) ────
  const { moves, stats, tinyBoxes: tb } = buildToolpath(data, { optimize: optimizePath, speeds: currentSpeeds, rasterPitch: currentRasterPitch, accel: currentAccel, imageInk: getImageInk })
  tinyBoxes = tb || []

  // Expand moves into one ordered segment stream. The GEOMETRY stays minimal:
  // a straight line is a single segment, and the velocity profile is evaluated
  // PER FRAGMENT in the shader: each vertex carries its arc-length within the run
  // (aRunDist), the run length (aRunLen), the run's start time (aRunT0) and the
  // target speed (aSpeed). From those the shader derives both the reveal time
  // (so the line grows with real acceleration) and, in gradient mode, the colour
  // (blue = slow at the corners → red = full march speed). No resampling.
  const vertices = []     // xyz per vertex (2 per segment)
  const colors   = []     // rgb per vertex (base colour; gradient overrides in shader)
  const runDist  = []     // arc-length (mm) of the vertex along its run
  const runLen   = []     // length (mm) of the run the segment belongs to
  const runT0    = []     // toolpath time (s) at the run's start
  const segSpeed = []     // target speed (mm/s) of the move
  const dashes   = []     // per vertex: 1 = dashed travel, 0 = solid beam-on
  const dists    = []     // per vertex: world distance (mm) along the run (dashing)
  const segAccel = []     // per vertex: acceleration of the move (raster uses 0)
  const rasterBlocks = [] // { bbox, t0, t1, color } when raster is shown as block/outline
  // Time-binned bounding boxes of the DRAWN, beam-on geometry - the input for
  // "focus on what is already lasered" (see lasedBox).
  const bins = new Map()
  const bin = (t, x0, y0, x1, y1) => {
    const k = Math.floor(Math.max(0, t) / REVEAL_BIN_S)
    let b = bins.get(k)
    if (!b) bins.set(k, (b = { k, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }))
    if (x0 < b.minX) b.minX = x0
    if (x1 < b.minX) b.minX = x1
    if (y0 < b.minY) b.minY = y0
    if (y1 < b.minY) b.minY = y1
    if (x0 > b.maxX) b.maxX = x0
    if (x1 > b.maxX) b.maxX = x1
    if (y0 > b.maxY) b.maxY = y0
    if (y1 > b.maxY) b.maxY = y1
  }
  const headRuns = []     // per run: { t0, T, S, v, pts[], cum[] } for the head marker
  let runTime = 0         // running time along the toolpath
  let headRun = null
  const flushHeadRun = () => { if (headRun) { headRuns.push(headRun); headRun = null } }

  for (const m of moves) {
    let speed = m.v ?? ((m.category === 'raster' ? (currentSpeeds.raster ?? currentSpeeds.engrave)
                                                 : currentSpeeds[m.kind]) || currentSpeeds.other || SPEED_MM_S.other)
    // Raster: the per-line / per-band overheads are spread over the scan (the
    // head turns at every row end) instead of a standstill after the band.
    let extraAfter = moveExtraTime(m)
    if (m.category === 'raster' && extraAfter > 0) {
      const rp = movePolyline(m)
      let S = 0
      for (let i = 1; i < rp.length; i++) S += dist(rp[i - 1], rp[i])
      if (S > 0 && speed > 0) { speed = S / (S / speed + extraAfter); extraAfter = 0 }
    }
    // View-only: a hidden colour's moves still run through the timeline below
    // exactly as before (runTime/headRun keep advancing unconditionally) so
    // the estimate and playback clock stay correct - only the geometry that
    // would actually get DRAWN is skipped. Travel has its own dedicated
    // toggle (showTravel), so it's never affected by this one.
    const hidden = m.kind !== 'travel' && hiddenKinds.has(kindGroupOf(m))

    if (m.category === 'raster' && rasterMode !== 'lines' && m.bbox) {
      // Engrave region as a block (filled or outline-only): skip the serpentine
      // segments, record the region + its time span, and advance the clock by the
      // same duration so the overall timeline matches the scan-line version.
      flushHeadRun()
      const dur = rampSegments(movePolyline(m), speed, accelFor(m, currentAccel),
                               cornerPenaltyFor(m)).total + extraAfter   // overheads already in speed
      if (!hidden) {
        rasterBlocks.push({ bbox: m.bbox, t0: runTime, t1: runTime + dur, color: lineRGB(m.color) })
        // The block is revealed top-to-bottom over its span, so bin its rows
        // rather than dumping the whole rectangle into the first bin.
        const steps = Math.max(1, Math.ceil(dur / REVEAL_BIN_S))
        for (let i = 0; i < steps; i++) {
          const f0 = i / steps, f1 = (i + 1) / steps
          bin(runTime + dur * f0, m.bbox.minX, m.bbox.maxY + (m.bbox.minY - m.bbox.maxY) * f0,
                                  m.bbox.maxX, m.bbox.maxY + (m.bbox.minY - m.bbox.maxY) * f1)
        }
      }
      // Give the marker a run covering the block. Without one there is a time gap
      // with no run at all, and headPosAt falls back to the PREVIOUS run and parks
      // the marker at its end - the head appears to jump ahead and sit there for
      // the whole engrave. Swept at constant speed (a = 0) over the real scan path.
      const bp = movePolyline(m)
      if (bp.length > 1) {
        const bcum = [0]
        for (let i = 1; i < bp.length; i++) bcum.push(bcum[i - 1] + dist(bp[i - 1], bp[i]))
        const S = bcum[bcum.length - 1]
        headRuns.push({ t0: runTime, T: dur, S, v: S / Math.max(dur, 1e-6), a: 0, pts: bp, cum: bcum })
      }
      runTime += dur
      continue
    }

    const isTravel = m.kind === 'travel'
    const pts = isTravel ? [m.a, m.b] : movePolyline(m)
    if (pts.length < 2) continue
    // annotateRuns splits the polyline at sharp corners (raster turnarounds, the
    // 90° step between scan rows) and returns, per segment, its position in the
    // run's velocity profile (s0/s1/S) plus its duration. With "Optimieren" off
    // every straight-line vertex is a stop too (forcedStopsFor), same as the stats.
    const ann = annotateRuns(pts, speed, accelFor(m, currentAccel), cornerPenaltyFor(m),
                             isTravel ? null : forcedStopsFor(m))
    const moveStart = runTime
    const baseRgb = lineRGB(m.color)

    for (let i = 0; i < pts.length - 1; i++) {
      const info = ann[i]
      const t0run = moveStart + info.runStartRel
      if (!headRun || headRun.t0 !== t0run) {            // new run begins
        flushHeadRun()
        // annotateRuns' timeline is authoritative: it also charges the per-corner
        // stop penalty BETWEEN runs, which `runTime += info.dur` alone does not
        // see. Without resyncing here, run t0s stop increasing monotonically and
        // headPosAt's binary search picks the wrong run - the marker then jumps
        // ahead of the drawn line.
        runTime = t0run
        headRun = { t0: t0run, T: 0, S: info.S, v: speed,
                    a: accelFor(m, currentAccel), pts: [pts[i]], cum: [0] }
      }
      const rgb = debugColors ? [Math.random(), Math.random(), Math.random()] : baseRgb
      runTime += info.dur
      const p = pts[i], q = pts[i + 1]
      if (!hidden) {
        if (!isTravel) bin(runTime, p.x, p.y, q.x, q.y)   // runTime = Zeit am Segmentende
        vertices.push(p.x, p.y, 0, q.x, q.y, 0)
        colors.push(rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2])
        runDist.push(info.s0, info.s1)
        runLen.push(info.S, info.S)
        runT0.push(t0run, t0run)
        segSpeed.push(speed, speed)
        dashes.push(isTravel ? 1 : 0, isTravel ? 1 : 0)
        dists.push(info.s0, info.s1)
        segAccel.push(accelFor(m, currentAccel), accelFor(m, currentAccel))
      }
      headRun.pts.push(q); headRun.cum.push(info.s1); headRun.T += info.dur
    }
    runTime += extraAfter   // keep the clock equal to stats.totalTime
  }
  flushHeadRun()
  // Sorted by time bin so lasedBox() can stop at the first bin past the cursor.
  revealBins = [...bins.values()].sort((a, b) => a.k - b.k)

  // ── Single toolpath line ──────────────────────────────────────────────────
  // One LineSegments holds the whole toolpath. A small shader colours each
  // fragment: solid if its time has passed (uProgress), faint otherwise. This is
  // both the preview and the played-so-far line in one cheap draw call, and the
  // reveal boundary is exact per-pixel (smooth tip) without moving any vertex.
  playback = null
  lineMaterial = null
  const revealMaterials = []   // all materials whose uProgress the clock advances
  const segCount = vertices.length / 6

  if (segCount > 0) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position',  new THREE.BufferAttribute(new Float32Array(vertices), 3))
    geo.setAttribute('color',     new THREE.BufferAttribute(new Float32Array(colors), 3))
    geo.setAttribute('aRunDist',  new THREE.BufferAttribute(new Float32Array(runDist), 1))
    geo.setAttribute('aRunLen',   new THREE.BufferAttribute(new Float32Array(runLen), 1))
    geo.setAttribute('aRunT0',    new THREE.BufferAttribute(new Float32Array(runT0), 1))
    geo.setAttribute('aSpeed',    new THREE.BufferAttribute(new Float32Array(segSpeed), 1))
    geo.setAttribute('aAccel',    new THREE.BufferAttribute(new Float32Array(segAccel), 1))
    geo.setAttribute('aDash',     new THREE.BufferAttribute(new Float32Array(dashes), 1))
    geo.setAttribute('aDist',     new THREE.BufferAttribute(new Float32Array(dists), 1))

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uProgress:     { value: 0 },
        uPreviewAlpha: { value: PREVIEW_OPACITY },
        uShowTravel:   { value: showTravel ? 1 : 0 },
        uGradient:     { value: speedGradient ? 1 : 0 },
        uAccel:        { value: currentAccel },
      },
      vertexShader: `
        attribute vec3 color;
        attribute float aRunDist;
        attribute float aRunLen;
        attribute float aRunT0;
        attribute float aSpeed;
        attribute float aAccel;
        attribute float aDash;
        attribute float aDist;
        varying vec3 vColor;
        varying float vRunDist;
        varying float vRunLen;
        varying float vRunT0;
        varying float vSpeed;
        varying float vAccel;
        varying float vDash;
        varying float vDist;
        void main() {
          vColor = color;
          vRunDist = aRunDist;
          vRunLen = aRunLen;
          vRunT0 = aRunT0;
          vSpeed = aSpeed;
          vAccel = aAccel;
          vDash = aDash;
          vDist = aDist;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uProgress;
        uniform float uPreviewAlpha;
        uniform float uShowTravel;
        uniform float uGradient;
        uniform float uAccel;
        varying vec3 vColor;
        varying float vRunDist;
        varying float vRunLen;
        varying float vRunT0;
        varying float vSpeed;
        varying float vAccel;
        varying float vDash;
        varying float vDist;

        // Speed (mm/s) at arc-length s in a run (rest→cruise→rest, accel uAccel).
        float speedAt(float s, float S, float v) {
          float a = vAccel;
          if (a <= 0.0 || v <= 0.0) return v;
          float dAcc = (v * v) / (2.0 * a);
          if (2.0 * dAcc <= S) {
            if (s < dAcc)     return sqrt(2.0 * a * s);
            if (s > S - dAcc) return sqrt(max(0.0, 2.0 * a * (S - s)));
            return v;
          }
          float h = S * 0.5;
          return s <= h ? sqrt(2.0 * a * s) : sqrt(max(0.0, 2.0 * a * (S - s)));
        }
        // Time (s) from the run start to arc-length s.
        float timeAt(float s, float S, float v) {
          float a = vAccel;
          if (a <= 0.0 || v <= 0.0) return v > 0.0 ? s / v : 0.0;
          float dAcc = (v * v) / (2.0 * a);
          if (2.0 * dAcc <= S) {
            float tAcc = v / a;
            float Tt = 2.0 * tAcc + (S - 2.0 * dAcc) / v;
            if (s <= dAcc)     return sqrt(2.0 * s / a);
            if (s <= S - dAcc) return tAcc + (s - dAcc) / v;
            return Tt - sqrt(2.0 * max(0.0, S - s) / a);
          }
          float Tt = 2.0 * sqrt(S / a);
          float h = S * 0.5;
          if (s <= h) return sqrt(2.0 * s / a);
          return Tt - sqrt(2.0 * max(0.0, S - s) / a);
        }
        // Fraction (0..1, hue 240→0) → blue→cyan→green→yellow→red.
        vec3 speedHue(float frac) {
          float hh = (1.0 - clamp(frac, 0.0, 1.0)) * 6.0 * (240.0 / 360.0);
          return clamp(abs(mod(hh + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
        }

        void main() {
          if (vDash > 0.5) {
            if (uShowTravel < 0.5) discard;   // travel "Leerwege" hidden
            // Dashed travel: punch out the gaps in world space (mm).
            if (mod(vDist, ${(TRAVEL_DASH + TRAVEL_GAP).toFixed(1)}) > ${TRAVEL_DASH.toFixed(1)}) discard;
          }
          float revealT = vRunT0 + timeAt(vRunDist, vRunLen, vSpeed);
          vec3 col = vColor;
          if (uGradient > 0.5) col = speedHue(speedAt(vRunDist, vRunLen, vSpeed) / max(vSpeed, 1e-3));
          float a = revealT <= uProgress ? 1.0 : uPreviewAlpha;
          gl_FragColor = vec4(col, a);
        }
      `,
    })

    const line = new THREE.LineSegments(geo, mat)
    line.position.z = 0.05
    drawingGroup.add(line)
    revealMaterials.push(mat)
    lineMaterial = mat
  }

  // Raster-as-block: one region per entry, revealed top→bottom over its time span
  // (same uProgress as the toolpath). 'block' = filled quad; 'outline' = just the
  // rectangle frame so the content underneath stays visible. Both share the same
  // reveal fragment shader (vY01: 0 at top, 1 at bottom).
  const blockFragment = `
    uniform float uProgress;
    uniform float uPreviewAlpha;
    uniform float uT0;
    uniform float uT1;
    uniform vec3  uColor;
    varying float vY01;
    void main() {
      float t = mix(uT0, uT1, vY01);   // each row engraves at its own time
      float a = t <= uProgress ? 1.0 : uPreviewAlpha;
      gl_FragColor = vec4(uColor, a);
    }
  `
  for (const blk of rasterBlocks) {
    const { minX, maxX, minY, maxY } = blk.bbox
    const w = maxX - minX, h = maxY - minY
    if (w <= 0 || h <= 0) continue
    const uniforms = {
      uProgress:     { value: 0 },
      uPreviewAlpha: { value: PREVIEW_OPACITY },
      uT0:    { value: blk.t0 },
      uT1:    { value: blk.t1 },
      uColor: { value: new THREE.Color(blk.color[0], blk.color[1], blk.color[2]) },
    }
    let obj
    if (rasterMode === 'outline') {
      // Rectangle frame (4 edges); reveals downward like the fill, interior stays clear.
      const verts = [minX, maxY, 0,  maxX, maxY, 0,   // top
                     maxX, maxY, 0,  maxX, minY, 0,   // right
                     maxX, minY, 0,  minX, minY, 0,   // bottom
                     minX, minY, 0,  minX, maxY, 0]   // left
      const y01 = [0, 0,  0, 1,  1, 1,  1, 0]         // 0 at top edge, 1 at bottom edge
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3))
      geo.setAttribute('aY01',     new THREE.BufferAttribute(new Float32Array(y01), 1))
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, uniforms,
        vertexShader: `
          attribute float aY01;
          varying float vY01;
          void main() { vY01 = aY01; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
        `,
        fragmentShader: blockFragment,
      })
      obj = new THREE.LineSegments(geo, mat)
      obj.position.z = 0.03
      revealMaterials.push(mat)
    } else {
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, uniforms,
        vertexShader: `
          varying float vY01;
          void main() { vY01 = 1.0 - uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
        `,
        fragmentShader: blockFragment,
      })
      obj = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat)
      obj.position.set((minX + maxX) / 2, (minY + maxY) / 2, 0.03)
      revealMaterials.push(mat)
    }
    drawingGroup.add(obj)
  }

  if (revealMaterials.length > 0) {
    // Keep the per-run profile data so the head marker can find the exact XY
    // position (with acceleration) for any playback time.
    playback = { materials: revealMaterials, total: runTime, segCount, runs: headRuns }
  }

  scene.add(drawingGroup)

  // Restore the previous playback position (or start from 0 on a fresh load).
  pbTime = playback ? playback.total * prevFrac : 0
  pbPlaying = prevPlaying && !!playback
  revealAtTime(pbTime)
  updateHeadMarker()
  emitTick()

  // Publish stats (incl. segment count for the debug overlay).
  lastStats = { ...stats, optimized: optimizePath, segments: segCount }
  publishStats()

  console.log(`Toolpath: ${moves.length} moves, ${segCount} segments - `
            + `cut ${stats.cutLen.toFixed(0)}mm, engrave ${stats.engraveLen.toFixed(0)}mm, `
            + `travel ${stats.travelLen.toFixed(0)}mm, ~${stats.totalTime.toFixed(1)}s `
            + `(optimize=${optimizePath})`)
}

// ── PDF download ──────────────────────────────────────────────────────────────
async function handleDownloadRequest() {
  if (!currentData) return
  try {
    // The CURRENT (edited) drawing, so every edit tool is reflected - rebuilt
    // as a PDF locally (pdf-lib in a web worker).
    await downloadPdf(currentData)
  } catch (e) {
    console.error('Error saving PDF:', e)
  }
}

// ── Rulers ──────────────────────────────────────────────────────────────────
// Toggle: show/hide the CAD rulers. animate() picks up the change next frame.
const handleRulersChanged = (enabled) => { showRulers = enabled !== false }

// "Nice" tick spacing (1/2/5 ×10ⁿ mm) so a major tick lands ~targetPx apart.
const niceStep = (worldPerPx, targetPx) => {
  const raw = worldPerPx * targetPx
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  const f = raw / pow
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * pow
}

// Draw the top + left rulers (mm) into the 2D overlay canvas. Minimal: just tick
// marks at the very top/left edge with the number beside them (below / to the
// right), and only ALONG THE BED (no ticks past the print area). Origin is the
// bed's top-left corner: X right, Y down (world y is negative down → label -wy).
// Cheap, and only redrawn when the view actually changes.
const TICK_PX = 7   // length of a ruler tick

const drawRulers = () => {
  const cv = rulerCanvas.value
  if (!cv || !camera) return

  // Skip the redraw entirely while nothing relevant changed.
  const sig = showRulers
    ? `on|${isDark}|${canvWidth}x${canvHeight}|${camera.zoom.toFixed(5)}`
      + `|${camera.position.x.toFixed(2)},${camera.position.y.toFixed(2)}|${cutterW}x${cutterH}`
    : 'off'
  if (sig === lastRulerSig) return
  lastRulerSig = sig

  const dpr = window.devicePixelRatio || 1
  const wantW = Math.round(canvWidth * dpr), wantH = Math.round(canvHeight * dpr)
  if (cv.width !== wantW || cv.height !== wantH) { cv.width = wantW; cv.height = wantH }
  const ctx = cv.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, canvWidth, canvHeight)
  if (!showRulers) return

  const tickCol = isDark ? '#7a7f87' : '#9aa0a6'
  const textCol = isDark ? '#c8ccd2' : '#5a5e66'

  const worldPerPx = (VIEW_REF_HALF_H * 2) / (camera.zoom * canvHeight)
  const worldLeft = camera.position.x - (canvWidth / 2) * worldPerPx
  const worldTop  = camera.position.y + (canvHeight / 2) * worldPerPx
  const worldBottom = worldTop - canvHeight * worldPerPx
  const step = niceStep(worldPerPx, 80)
  const fmt = (v) => (step >= 1 ? String(Math.round(v)) : v.toFixed(1))

  ctx.strokeStyle = tickCol
  ctx.fillStyle = textCol
  ctx.lineWidth = 1
  ctx.font = '10px "Courier New", monospace'

  // Top ruler - world X in [0, cutterW] only; tick at the top edge, number below.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.beginPath()
  for (let wx = Math.ceil(Math.max(0, worldLeft) / step) * step; wx <= cutterW + 1e-6; wx += step) {
    const px = (wx - worldLeft) / worldPerPx
    if (px > canvWidth) break
    ctx.moveTo(Math.round(px) + 0.5, 0)
    ctx.lineTo(Math.round(px) + 0.5, TICK_PX)
    ctx.fillText(fmt(wx), Math.round(px), TICK_PX + 2)
  }
  ctx.stroke()

  // Left ruler - world Y in [-cutterH, 0] only; tick at the left edge, number right.
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.beginPath()
  const wyTop = Math.min(0, worldTop)
  const wyBot = Math.max(-cutterH, worldBottom)
  for (let wy = Math.floor(wyTop / step) * step; wy >= wyBot - 1e-6; wy -= step) {
    if (wy > 1e-6) continue
    const py = (worldTop - wy) / worldPerPx
    if (py < 0 || py > canvHeight) continue
    ctx.moveTo(0, Math.round(py) + 0.5)
    ctx.lineTo(TICK_PX, Math.round(py) + 0.5)
    ctx.fillText(fmt(-wy), TICK_PX + 3, Math.round(py))
  }
  ctx.stroke()
}

// ── Animate ───────────────────────────────────────────────────────────────────
const animate = () => {
  requestAnimationFrame(animate)
  checkAutoTess()

  // Advance the playback head by real elapsed time for smooth, frame-rate
  // independent motion.
  const dt = pbClock.getDelta()
  if (pbPlaying && playback && playback.total > 0) {
    pbTime += dt * pbSpeed
    if (pbTime >= playback.total) {
      pbTime = playback.total
      pbPlaying = false
      eventBus.emit('playback_ended')
    }
    revealAtTime(pbTime)
    emitTick()
  }

  stepCamFlight()      // animated "reset view" flight, if one is running
  updateHeadMarker()   // follow the head (also keeps a constant on-screen size)
  controls.update()
  renderer.render(scene, camera)
  drawRulers()         // 2D overlay; cheap no-op when the view is unchanged
}

// ── Resize ────────────────────────────────────────────────────────────────────
const handleResize = () => {
  if (!container.value || !renderer) return
  const w = container.value.clientWidth
  const h = container.value.clientHeight
  if (!w || !h || (w === canvWidth && h === canvHeight)) return
  canvWidth  = w
  canvHeight = h
  applyFrustum()   // preserves current zoom/pan, just updates aspect
  highlightLineMat?.resolution.set(w, h)   // fat highlight lines are sized in screen px

  // Re-render synchronously, right here, don't wait for the next animate()
  // tick. renderer.setSize() (inside applyFrustum) resizes the canvas's
  // backing buffer, which clears it. The browser runs ResizeObserver
  // callbacks (this one) AFTER that frame's requestAnimationFrame callbacks
  // but BEFORE it paints, so if we leave the redraw to the next animate(),
  // this frame paints with a freshly-cleared, blank buffer once, then the
  // real content lands next frame. Dragging the sidebar fires this dozens of
  // times a second, so that one-frame gap repeats continuously and reads as
  // a flicker of the bare --viewer-bg colour. Rendering immediately closes
  // the gap within the same frame.
  updateHeadMarker()
  controls.update()
  renderer.render(scene, camera)
  drawRulers()
}

// The container can change size without the WINDOW changing size, the dock
// below it is in normal flow, so anything that alters its height resizes the
// viewer. A window-resize listener alone would miss that and leave the canvas
// stretched against a stale aspect.
let resizeObs = null

// ── Lifecycle ─────────────────────────────────────────────────────────────────
onMounted(() => {
  initThree()
  window.addEventListener('resize', handleResize)
  window.addEventListener('keydown', onUndoKey)
  window.addEventListener('keydown', onNavKey)
  eventBus.on('undo', handleUndo)
  eventBus.on('redo', handleRedo)
  if (window.ResizeObserver && container.value) {
    resizeObs = new ResizeObserver(handleResize)
    resizeObs.observe(container.value)
  }
  eventBus.on('lines-updated',      handleLinesUpdate)
  eventBus.on('cutter-selected',    handleCutterSelected)
  eventBus.on('speeds-changed',     handleSpeedsChanged)
  eventBus.on('rotate-design',      handleRotateDesign)
  eventBus.on('save_pdf_request',   handleDownloadRequest)
  eventBus.on('optimize-changed',   handleOptimizeChanged)
  eventBus.on('raster-mode-changed', handleRasterModeChanged)
  eventBus.on('align-corner-changed', handleAlignCornerChanged)
  eventBus.on('align-design', handleAlignDesign)
  eventBus.on('tessellation-changed', handleTessellationChanged)
  eventBus.on('debug-colors-changed', handleDebugColorsChanged)
  eventBus.on('show-travel-changed', handleShowTravelChanged)
  eventBus.on('speed-gradient-changed', handleSpeedGradientChanged)
  eventBus.on('rulers-changed',     handleRulersChanged)
  eventBus.on('tiny-highlight-changed', handleTinyHighlight)
  eventBus.on('reset-view',         handleResetView)
  eventBus.on('time-basis-changed', handleTimeBasisChanged)
  eventBus.on('kind-visibility-changed', handleKindVisibilityChanged)
  eventBus.on('edit-detect',        handleEditDetect)
  eventBus.on('edit-apply',         handleEditApply)
  eventBus.on('edit-autopilot',     handleAutopilot)
  eventBus.on('edit-cancel',        handleEditCancel)
  eventBus.on('playback_playpause', handlePlayPause)
  eventBus.on('playback_speed',     handleSpeed)
  eventBus.on('playback_seek',      handleSeek)
  eventBus.on('theme-changed',      handleThemeChanged)
  eventBus.on('images-gray-changed', handleImagesGrayChanged)
})

onBeforeUnmount(() => {
  clearTimeout(scanTimer)
  clearTimeout(tessTimer)
  window.removeEventListener('resize', handleResize)
  window.removeEventListener('keydown', onUndoKey)
  window.removeEventListener('keydown', onNavKey)
  eventBus.off('undo', handleUndo)
  eventBus.off('redo', handleRedo)
  resizeObs?.disconnect()
  resizeObs = null
  eventBus.off('lines-updated',      handleLinesUpdate)
  eventBus.off('cutter-selected',    handleCutterSelected)
  eventBus.off('speeds-changed',     handleSpeedsChanged)
  eventBus.off('rotate-design',      handleRotateDesign)
  eventBus.off('save_pdf_request',   handleDownloadRequest)
  eventBus.off('optimize-changed',   handleOptimizeChanged)
  eventBus.off('raster-mode-changed', handleRasterModeChanged)
  eventBus.off('align-corner-changed', handleAlignCornerChanged)
  eventBus.off('align-design', handleAlignDesign)
  eventBus.off('tessellation-changed', handleTessellationChanged)
  eventBus.off('debug-colors-changed', handleDebugColorsChanged)
  eventBus.off('show-travel-changed', handleShowTravelChanged)
  eventBus.off('speed-gradient-changed', handleSpeedGradientChanged)
  eventBus.off('rulers-changed',     handleRulersChanged)
  eventBus.off('tiny-highlight-changed', handleTinyHighlight)
  eventBus.off('reset-view',         handleResetView)
  eventBus.off('time-basis-changed', handleTimeBasisChanged)
  eventBus.off('kind-visibility-changed', handleKindVisibilityChanged)
  eventBus.off('edit-detect',        handleEditDetect)
  eventBus.off('edit-apply',         handleEditApply)
  eventBus.off('edit-autopilot',     handleAutopilot)
  eventBus.off('edit-cancel',        handleEditCancel)
  eventBus.off('playback_playpause', handlePlayPause)
  eventBus.off('playback_speed',     handleSpeed)
  eventBus.off('playback_seek',      handleSeek)
  eventBus.off('theme-changed',      handleThemeChanged)
  eventBus.off('images-gray-changed', handleImagesGrayChanged)
  if (renderer) renderer.dispose()
})
</script>
