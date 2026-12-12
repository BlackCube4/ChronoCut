// Shared persistence for the floating view-toggle settings (travel, rulers,
// raster display mode, debug modes, curve fidelity) and the path-order
// algorithm - same pattern as theme.js: a single source of truth so
// components that can mount independently of each other (ThreeViewer,
// ViewToggles, Sidebar, MobileApp) never come back up out of sync with what
// was last chosen. All of it lives under one localStorage key as a JSON blob,
// since it's always read/written as "the current view settings" as a unit.
import { DEFAULT_PATH_ORDER } from './toolpath'

export const VIEW_SETTINGS_KEY = 'chronocut-view-settings'

export const DEFAULT_VIEW_SETTINGS = {
  showTravel: true,
  showRulers: true,
  imagesGray: true,          // show images in grayscale, the way the laser engraves them
  rasterMode: 'outline',     // 'outline' | 'block' | 'lines' (scan lines)
  debugColors: false,
  speedGradient: false,
  tessellation: 'auto',      // 'auto' (follows the zoom) | 'normal' | 'fine' | 'ultra' - see TESSELLATION_TOL_BY_KEY
  pathOrder: DEFAULT_PATH_ORDER,
  // What the "reset view" button frames: 'all' | 'lasered' | 'visible'.
  focusMode: 'all',
  // Which of the two times the UI shows. The model knows both: what the Job
  // Manager DISPLAYS, and how long the machine actually takes (calibration.js
  // REALITY). Default is the real one - that is what the job costs in practice.
  showMachineEstimate: false,
  // Autopilot and Remove Watermarks move the drawing 5 mm from the top-left
  // bed corner. Off: it stays where the file put it.
  alignCorner: true,
  // Profi mode (button in the top-right column): shows the debug views, the
  // curve fidelity, the raster display, the image colour switch and 2-opt.
  proMode: false,
}

// What Profi mode shows: outside it these are always at their defaults (also
// for settings stored before, e.g. the old 'lines' raster default).
export const PRO_ONLY_DEFAULTS = {
  debugColors: false,
  speedGradient: false,
  showMachineEstimate: false,
  tessellation: 'auto',
  rasterMode: 'outline',
  imagesGray: true,
}

// Curve-fidelity presets (mm bezier-flatness tolerance) - the single source
// both ViewToggles.vue (menu options) and ThreeViewer.vue (restoring on
// mount) resolve a stored 'tessellation' key against.
export const TESSELLATION_TOL_BY_KEY = { normal: 0.2, fine: 0.05, ultra: 0.01 }

export function getStoredViewSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(VIEW_SETTINGS_KEY) || '{}')
    const s = { ...DEFAULT_VIEW_SETTINGS, ...raw }
    if (!s.proMode) {
      Object.assign(s, PRO_ONLY_DEFAULTS)
      if (s.pathOrder === '2opt') s.pathOrder = DEFAULT_PATH_ORDER
    }
    return s
  } catch {
    return { ...DEFAULT_VIEW_SETTINGS }
  }
}

export function setStoredViewSetting(key, value) {
  try {
    const cur = getStoredViewSettings()
    cur[key] = value
    localStorage.setItem(VIEW_SETTINGS_KEY, JSON.stringify(cur))
  } catch { /* private browsing, quota, ... - setting just won't persist */ }
}
