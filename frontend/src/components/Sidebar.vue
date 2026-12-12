<template>
  <div class="sidebar-container">
    <!-- Top: open a file, and the machine settings (one button, the dialog
         holds the rest - they are set once and rarely changed). -->
    <div class="button-group top-buttons">
      <button class="upload-btn" @click="handleUpload" :disabled="isLoading">
        <!-- Drawn, not a font glyph, same reasoning as the play/pause and
             download icons: an up-arrow into a tray, mirroring the download
             button's own icon (arrow + tray), just flipped. -->
        <svg class="upload-icon" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
          <path d="M12 13V3m0 0l-4 4m4-4l4 4" fill="none" stroke="currentColor"
                stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" fill="none" stroke="currentColor"
                stroke-width="2" stroke-linecap="round" />
        </svg>
        <span class="upload-btn-text">{{ isLoading ? t('uploading') : t('upload') }}</span>
      </button>

      <!-- Says what is set (Custom Speed included), opens the settings dialog. -->
      <button class="settings-summary" :title="t('tipSettings')" @click="settingsOpen = true">
        <span class="ss-text">
          <span class="ss-main">{{ summaryMain }}</span>
          <span class="ss-sub">{{ summarySub }}</span>
        </span>
        <!-- "Sliders" glyph rather than a gear: a gear's fine teeth read as a
             muddy blob at this size while plain strokes stay crisp. -->
        <svg class="ss-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"
             fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <line x1="5" y1="21" x2="5" y2="14" /><line x1="5" y1="10" x2="5" y2="3" />
          <line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" />
          <line x1="19" y1="21" x2="19" y2="16" /><line x1="19" y1="12" x2="19" y2="3" />
          <line x1="2" y1="14" x2="8" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="16" y1="16" x2="22" y2="16" />
        </svg>
      </button>

      <!-- "Optimieren" as the Job Manager has it: on or off. Here and not in the
           dialog, because it changes the travel moves in the viewer, which the
           dialog would cover. Profi mode adds 2-opt (a comparison), as a
           dropdown then. -->
      <div class="optimize-row" :title="t('tipOptimize')">
        <label v-if="!proMode" class="custom-switch">
          <input type="checkbox" :checked="selectedPathOrderId !== 'file'" @change="onOptimizeSwitch($event.target.checked)" />
          <span class="custom-switch-track"><span class="custom-switch-thumb"></span></span>
          <span class="opt-text">{{ t('optimizePath') }}</span>
        </label>
        <template v-else>
          <span class="opt-text opt-label">{{ t('optimizePath') }}</span>
          <ProfileDropdown
            :model-value="selectedPathOrder"
            @update:model-value="selectPathOrder"
            :items="pathOrderOptions"
            label-key="name"
            item-key="id"
          />
        </template>
      </div>
    </div>

    <!-- Settings dialog. Teleported to the app's portal root so the sidebar's
         own overflow clipping and stacking context can't trap it. A modal: the
         backdrop covers the viewport and the dialog centres itself, nothing to
         measure or reposition. Nothing in it changes the drawing itself, so
         covering the viewer costs nothing. -->
    <Teleport to="#cc-portal-root" defer>
      <Transition name="csp-fade" :duration="200">
        <div v-if="settingsOpen" class="custom-speeds-backdrop" @pointerdown.self="settingsOpen = false">
          <div class="custom-speeds-dialog settings-dialog" role="dialog" aria-modal="true" :aria-label="t('printerSettings')">
            <header class="csd-head">
              <h2 class="csd-title">{{ t('printerSettings') }}</h2>
              <button class="csd-close" :title="t('close')" :aria-label="t('close')" @click="settingsOpen = false">
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"
                     fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
                </svg>
              </button>
            </header>

            <div class="sd-grid">
              <span class="sd-label">{{ t('laser') }}</span>
              <ProfileDropdown
                :model-value="selectedCutter"
                @update:model-value="selectCutter"
                :items="cutters"
                :placeholder="t('selectCutter')"
                label-key="name"
                item-key="id"
                :detail="(c) => `${c.powerW}W · ${c.bedWidth}×${c.bedHeight}mm`"
              />

              <span class="sd-label">{{ t('material') }}</span>
              <ProfileDropdown
                :model-value="selectedFamily"
                @update:model-value="selectFamily"
                :items="materials"
                :placeholder="t('selectMaterial')"
                label-key="name"
                item-key="name"
                :detail="familyDetail"
                searchable
                :search-placeholder="t('searchMaterial')"
                :empty-text="t('noMatch')"
              />

              <!-- Only when the material actually offers a choice. With a single
                   thickness the value is shown as the material's detail line
                   (familyDetail); it is still SELECTED either way - selectFamily
                   picks the first one - so the speeds resolve as before. -->
              <template v-if="hasThicknessChoice(selectedFamily)">
                <span class="sd-label">{{ t('thickness') }}</span>
                <ProfileDropdown
                  :model-value="selectedThickness"
                  @update:model-value="selectThickness"
                  :items="selectedFamily.thicknesses"
                  :placeholder="t('selectThickness')"
                  label-key="label"
                  item-key="id"
                />
              </template>

              <!-- DPI: follows the material, can be overridden for this job. -->
              <span class="sd-label">{{ t('resolution') }}</span>
              <ProfileDropdown
                :model-value="selectedDpiOption"
                @update:model-value="selectDpi"
                :items="dpiOptions"
                label-key="name"
                item-key="id"
                :title="t('tipDpi')"
              />
            </div>

            <div class="sd-switches">
              <!-- Autopilot / Remove Watermarks move the drawing 5 mm from the
                   top-left bed corner; off keeps it where the file put it. -->
              <label class="custom-switch" :title="t('tipAlignCorner')">
                <input type="checkbox" v-model="alignCorner" @change="onAlignCornerChange" />
                <span class="custom-switch-track"><span class="custom-switch-thumb"></span></span>
                <span class="opt-text">{{ t('alignCorner') }}</span>
              </label>

              <!-- Custom speeds: an expert override, independent of the selected
                   material (sticky, customProfile.js). The three values sit
                   right below the switch once it is on. -->
              <label class="custom-switch" :title="t('tipCustomMode')">
                <input type="checkbox" v-model="customMode" @change="onCustomModeChange" />
                <span class="custom-switch-track"><span class="custom-switch-thumb"></span></span>
                <span class="opt-text">{{ t('customMode') }}</span>
              </label>
              <div v-if="customMode" class="sd-speeds">
                <p class="csd-hint">{{ t('customSpeedsHint') }}</p>
                <!-- Slider AND number field per value, bound to the same model:
                     the slider for a rough setting, the field for the exact one. -->
                <label v-for="op in CUSTOM_SPEED_OPS" :key="op.key" class="csd-row">
                  <span class="csd-label">{{ t(op.label) }}</span>
                  <input type="range" class="csd-slider" min="1" max="100" step="1"
                         v-model.number="customSpeeds[op.key]" @change="onCustomSpeedChange" />
                  <input type="number" class="custom-speed-input" min="1" max="100" step="1"
                         v-model.number="customSpeeds[op.key]" @change="onCustomSpeedChange" />
                  <span class="custom-speed-unit">%</span>
                </label>
                <button class="csd-btn sd-reset" :title="resetHint" @click="resetCustomSpeeds">{{ t('resetToDefaults') }}</button>
              </div>
            </div>

            <footer class="csd-foot">
              <button class="csd-btn csd-btn-primary" @click="settingsOpen = false">{{ t('done') }}</button>
            </footer>
          </div>
        </div>
      </Transition>
    </Teleport>

    <div class="spacer"></div>

    <!-- Bottom: the tools. The file is checked as soon as it is open
         (ThreeViewer 'edit-scan'); only the tools that find something are
         listed, the rest wait folded in one "n checks ok" line. A click on a
         tool shows what it found in the viewer - applied from the bar there
         (ThreeViewer .hl-nav), not from this button. Autopilot on top does all
         of it in one go. -->
    <div class="button-group bottom-buttons" ref="bottomButtonsRef">
      <!-- Invisible stand-in for measureFitWidth: there is always a tool
           button to measure, even before a file is open. -->
      <button class="sidebar-btn measure-btn" aria-hidden="true" tabindex="-1">
        <span class="btn-stack"><span class="btn-text ghost"></span></span>
      </button>

      <div v-if="!scan.loaded" class="tools-empty">{{ t('toolsEmpty') }}</div>

      <template v-else>
        <button
          class="sidebar-btn autopilot-btn"
          :disabled="isLoading || autopilot.busy"
          :title="t('tipAutopilot')"
          @click="onAutopilotClick"
        >
          <span v-if="autopilot.busy" class="btn-spinner"></span>
          <!-- Wrench: it repairs the file. -->
          <svg v-else class="autopilot-icon" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"
               fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z" />
          </svg>
          <span class="btn-stack">
            <span v-for="g in autopilotGhosts" :key="g" class="btn-text ghost" aria-hidden="true">{{ g }}</span>
            <span class="btn-text">{{ autopilot.flash || t('autopilot') }}</span>
          </span>
          <span class="btn-badge-slot">
            <span v-if="autopilot.badge" class="btn-badge"
                  :class="autopilot.badge === '✓' ? 'badge-ok' : 'badge-done'">{{ autopilot.badge }}</span>
          </span>
        </button>

        <p v-if="found.length" class="tools-caption">{{ t(found.some((a) => scan.counts[a] > 0) ? 'foundInFile' : 'fixedInFile') }}</p>
        <!-- One list for both groups; CSS order puts the found tools above the
             "checks ok" line and the others below it, so a button keeps its
             DOM node (and state) whichever group it is in. -->
        <button
          v-for="a in shownActions"
          :key="a"
          class="sidebar-btn"
          :style="{ order: found.includes(a) ? 2 : 4 }"
          :class="{ armed: editState[a].armed }"
          :disabled="isLoading || editState[a].busy"
          :title="t(EDIT_TIP[a])"
          :aria-pressed="editState[a].armed"
          @click="onEditClick(a)"
        >
          <!-- Every state's text sits in the same grid cell as an invisible,
               always-bold placeholder, with the current text on top: the
               button never changes size while its text changes. -->
          <span class="btn-stack">
            <span v-for="k in LABEL_KINDS" :key="k" class="btn-text ghost"
                  aria-hidden="true">{{ t(EDIT_CFG[a][k]) }}</span>
            <span class="btn-text">{{ t(EDIT_CFG[a][labelKind(a)]) }}</span>
          </span>
          <span class="btn-badge-slot">
            <span v-if="editState[a].busy" class="btn-spinner"></span>
            <span v-else-if="badgeText(a)" class="btn-badge" :class="badgeKind(a)">{{ badgeText(a) }}</span>
          </span>
        </button>

        <!-- While checking: a progress bar (one step per tool). Afterwards the
             fold line for the tools that found nothing. -->
        <div v-if="scan.busy" class="checks-row checks-progress" style="order: 3" role="progressbar"
             :aria-valuenow="scan.done" :aria-valuemax="scan.total">
          <span class="checks-text">{{ t('checkingFile') }}</span>
          <span class="checks-bar"><span class="checks-fill" :style="{ width: `${scanPct}%` }"></span></span>
        </div>
        <button v-else-if="rest.length" class="checks-row" :class="{ open: restOpen }" style="order: 3"
                :aria-expanded="restOpen" @click="restOpen = !restOpen">
          <svg class="checks-ok" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"
               fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          <span class="checks-text">{{ found.length ? t('moreChecksOk', { n: rest.length }) : t('allChecksOk', { n: rest.length }) }}</span>
          <svg class="ss-chevron" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"
               fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import eventBus from '../eventBus'
import { loadProfiles, speedsFor, applyCustomProfile, hasThicknessChoice, familyDetail } from '../profiles'
import { PATH_ORDER_ALGORITHMS } from '../toolpath'
import { getStoredViewSettings, setStoredViewSetting } from '../viewSettings'
import {
  DPI_PRESETS, DEFAULT_DPI, DEFAULT_CUSTOM_PROFILE,
  getStoredCustomProfile, setStoredCustomProfile, dpiForPreset, customSpeedsForPreset,
} from '../customProfile'
import { t, locale } from '../translations'
import ProfileDropdown from './ProfileDropdown.vue'

import { extractFile, warmUp } from '../pdf/client.js'

// ── State ─────────────────────────────────────────────────────────────────────
const isLoading = ref(false)

// Printers + materials are loaded from /public XML at startup (profiles.js).
const cutters   = ref([])
const materials = ref([])      // material families of the currently selected cutter

const selectedCutter    = ref(null)
const selectedFamily    = ref(null)   // chosen material family
const selectedThickness = ref(null)   // chosen thickness preset (carries the speeds)

// Path-order algorithm (default '2opt' - closest match to the printer's own
// optimiser; see toolpath.js). Selectable in the UI for debugging/comparison.
// Only the id is kept as state; the option objects (with a translated label)
// are recomputed on every render so a language switch updates the label too.
const PATH_ORDER_LABEL_KEY = { file: 'pathOrderFile', nn: 'pathOrderNn', '2opt': 'pathOrder2opt' }
// Profi mode (switched in the top-right column, ViewToggles): adds 2-opt here.
const proMode = ref(getStoredViewSettings().proMode === true)
const pathOrderOptions = computed(() => PATH_ORDER_ALGORITHMS
  .filter((id) => proMode.value || id !== '2opt')
  .map((id) => ({ id, name: t(PATH_ORDER_LABEL_KEY[id]) })))
// Restored from localStorage (see viewSettings.js) so a reload keeps the last
// choice - ThreeViewer self-sources the same value on its own mount, this
// only needs to reflect it back into the dropdown's initial selection.
const selectedPathOrderId = ref(getStoredViewSettings().pathOrder)
const selectedPathOrder = computed(() =>
  pathOrderOptions.value.find((o) => o.id === selectedPathOrderId.value))
const selectPathOrder = (opt) => {
  selectedPathOrderId.value = opt.id
  setStoredViewSetting('pathOrder', opt.id)
  eventBus.emit('optimize-changed', opt.id)
}

// NB: the view + debug toggles (travel, rulers, raster-as-block, debug colours,
// speed gradient) now live in the floating ViewToggles component (top-right);
// they emit the same events.

// ── Custom profile: DPI + custom speeds ─────────────────────────────────────
// customMode + customSpeeds are an expert override layer, sticky across
// selections (localStorage, customProfile.js), restored once here on mount.
// DPI is NOT sticky the same way: it simply tracks whichever preset is
// selected (see selectThickness below), falling back to DEFAULT_DPI when a
// preset carries no DPI of its own - the dropdown lets the user override it
// for the current selection, but picking a new material/thickness resets it.
const storedProfile = getStoredCustomProfile()
const dpi = ref(DEFAULT_DPI)
const customMode = ref(storedProfile.customMode)
const customSpeeds = reactive({ ...storedProfile.customSpeeds })

// Has the user dialled these in by hand? Decides whether the automatic first
// selection at startup may overwrite them (see selectThickness / onMounted).
const customSpeedsEdited = ref(storedProfile.customSpeedsEdited)

// True only while the startup selection runs. selectCutter -> selectFamily ->
// selectThickness is the same code path for "the app just picked the first
// material" and "the user picked a material", and only the latter should throw
// away hand-dialled speeds - this flag is what tells them apart.
let bootstrapping = true

const dpiOptions = computed(() => DPI_PRESETS.map((d) => ({ id: String(d), name: `${d} DPI`, dpi: d })))
// A preset's own DPI (e.g. 400) may not be one of the four offered presets -
// still shown correctly since ProfileDropdown reads the label straight off
// whatever object it's given, not off a match in `items`.
const selectedDpiOption = computed(() =>
  dpiOptions.value.find((o) => o.dpi === dpi.value) ?? { id: String(dpi.value), name: `${dpi.value} DPI`, dpi: dpi.value })

const selectDpi = (opt) => {
  dpi.value = opt.dpi
  emitSpeeds()
}
// ── Settings dialog ───────────────────────────────────────────────────────────
// The sidebar shows one button that says what is set; everything else lives in
// a centred dialog.
const settingsOpen = ref(false)
const summaryMain = computed(() => {
  const fam = selectedFamily.value
  if (!fam) return t('selectMaterial')
  const th = hasThicknessChoice(fam) ? selectedThickness.value?.label : familyDetail(fam)
  return [fam.name, th].filter(Boolean).join(' ')
})
const summarySub = computed(() => [
  selectedCutter.value?.name, `${dpi.value} DPI`, customMode.value ? t('customMode') : '',
].filter(Boolean).join(' · '))

// "An Ecke ausrichten" - sticky like the view settings, read by ThreeViewer.
const alignCorner = ref(getStoredViewSettings().alignCorner !== false)
const onAlignCornerChange = () => {
  setStoredViewSetting('alignCorner', alignCorner.value)
  eventBus.emit('align-corner-changed', alignCorner.value)
}

const onCustomModeChange = () => {
  setStoredCustomProfile({ customMode: customMode.value })
  emitSpeeds()
}
// edited=true: from here on the values are the user's, not the preset's, and
// survive a reload. Cleared again by resetCustomSpeeds and by a manual
// material/thickness change.
const onCustomSpeedChange = () => {
  customSpeedsEdited.value = true
  setStoredCustomProfile({ customSpeeds: { ...customSpeeds }, customSpeedsEdited: true })
  emitSpeeds()
}

// Puts the fields back on a preset's numbers - used both by "Reset" and by a
// manual material/thickness change, which is why it clears the edited flag.
const applyPresetSpeeds = (speeds) => {
  Object.assign(customSpeeds, speeds)
  customSpeedsEdited.value = false
  setStoredCustomProfile({ customSpeeds: { ...customSpeeds }, customSpeedsEdited: false })
}

// One entry per overridable speed - keeps three structurally identical rows in
// the template down to a single v-for.
const CUSTOM_SPEED_OPS = [
  { key: 'cut', label: 'opCut' },
  { key: 'engrave', label: 'opVectorEngrave' },
  { key: 'raster', label: 'opRasterEngrave' },
]

// Names the preset the Reset button goes back to, so it is obvious that it
// restores the MATERIAL's numbers and not some generic default.
const resetHint = computed(() => (selectedThickness.value
  ? t('resetToPreset', { preset: `${selectedFamily.value?.name ?? ''} ${selectedThickness.value.label}`.trim() })
  : t('resetToDefaults')))

// The speeds the currently-selected preset implies - what the fields get seeded
// with on a new selection, and what "Reset" goes back to. Falls back to the
// built-in defaults only while nothing is selected yet.
const presetCustomSpeeds = computed(() =>
  selectedThickness.value
    ? customSpeedsForPreset(selectedThickness.value, selectedCutter.value)
    : { ...DEFAULT_CUSTOM_PROFILE.customSpeeds })

const resetCustomSpeeds = () => {
  applyPresetSpeeds(presetCustomSpeeds.value)
  emitSpeeds()
}

// Escape closes, like any modal. Click-outside is the backdrop's own job
// (@pointerdown.self), so no document-level pointer listener is needed.
const onSettingsKeydown = (e) => {
  if (e.key === 'Escape' && settingsOpen.value) {
    e.stopPropagation()
    settingsOpen.value = false
  }
}

// Leaving Profi mode also leaves 2-opt: back to the standard order.
const onProMode = (on) => {
  proMode.value = !!on
  if (!on && selectedPathOrderId.value === '2opt') selectPathOrder({ id: 'nn' })
}
// The plain on/off switch: on = the standard order.
const onOptimizeSwitch = (on) => selectPathOrder({ id: on ? 'nn' : 'file' })

// ── Cutter / Material / Thickness selection ───────────────────────────────────
// Resolve + broadcast the head speeds for the current printer + thickness
// preset, then layer the custom profile (DPI / custom speeds) on top.
const emitSpeeds = () => {
  if (!selectedCutter.value || !selectedThickness.value) return
  const resolved = speedsFor(selectedCutter.value, selectedThickness.value)
  const withOverrides = applyCustomProfile(
    resolved, { dpi: dpi.value, customMode: customMode.value, customSpeeds }, selectedCutter.value)
  eventBus.emit('speeds-changed', withOverrides)
}

const selectCutter = (cutter) => {
  selectedCutter.value = cutter
  materials.value = cutter.materials || []
  selectedFamily.value = null
  selectedThickness.value = null
  // Bed size drives the viewer frame + fit check.
  eventBus.emit('cutter-selected', { name: cutter.name, bedWidth: cutter.bedWidth, bedHeight: cutter.bedHeight })
  // Default to this printer's first material (also picks a thickness + emits speeds).
  if (materials.value.length) selectFamily(materials.value[0])
}

const selectFamily = (fam) => {
  selectedFamily.value = fam
  selectedThickness.value = null
  // Auto-pick the first thickness so speeds are valid immediately; the user can
  // change it via the thickness dropdown.
  if (fam.thicknesses.length) selectThickness(fam.thicknesses[0])
}

const selectThickness = (th) => {
  selectedThickness.value = th
  // DPI always follows the newly-selected preset - a manual override made for
  // the PREVIOUS selection does not carry over.
  dpi.value = dpiForPreset(th)
  // The custom speeds follow it too, with one exception: values the user
  // dialled in by hand must survive a page reload, and a reload runs this same
  // code path for the material the app auto-picks at startup. So during
  // bootstrap, hand-edited values are left alone; a MANUAL material/thickness
  // change always reseeds (that IS the user asking for the new material's
  // numbers).
  if (!bootstrapping || !customSpeedsEdited.value) {
    applyPresetSpeeds(customSpeedsForPreset(th, selectedCutter.value))
  }
  emitSpeeds()
}

// ── Upload ────────────────────────────────────────────────────────────────────
const handleUpload = () => {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.svg,.pdf'
  input.onchange = async (e) => {
    const file = e.target.files[0]
    if (file) await uploadFile(file)
  }
  input.click()
}

const uploadFile = async (file) => {
  isLoading.value = true
  try {
    // Read locally (pdf.js in a web worker) - nothing is uploaded.
    const result = await extractFile(file)
    if (result.warnings?.includes('svgText')) alert(t('svgTextWarning'))
    Object.assign(scan, { loaded: true, busy: true, done: 0, counts: {} })
    restOpen.value = false
    eventBus.emit('lines-updated', result.lines)
    resetEdits()   // a fresh design clears any armed/flashing edit state
  } catch (error) {
    console.error('Upload error:', error)
    alert(t('uploadError') + error.message)
  } finally {
    isLoading.value = false
  }
}

// ── Edits ─────────────────────────────────────────────────────────────────────
// One flow for all tools: a click DETECTS - the viewer highlights what would
// change and shows a bar with the spots and an apply button (ThreeViewer
// .hl-nav). The tool button only shows that it is the active one; a second
// click on it, ✕ or Esc in the viewer closes the preview. After applying, the
// button says what happened for a moment and then folds away with the tools
// that have nothing (left) to do.
const bottomButtonsRef = ref(null)

// In the order they're usually needed - and the order the Autopilot runs them
// in (ThreeViewer AUTOPILOT_STEPS must match): strip what doesn't belong first
// (watermark, white, transparency), then fix colours so the overlap check sees the real
// cut/engrave split, drop extraction noise, remove overlaps, and only then join
// - Remove Doubles rebuilds lines and would split joined paths again.
const EDIT_ACTIONS = ['watermarks', 'white', 'transparency', 'colors', 'tinysegs', 'doubles', 'joincurves']
const EDIT_TIP = {
  doubles: 'tipRemoveDoubles', colors: 'tipFixColors', white: 'tipRemoveWhite', tinysegs: 'tipRemoveTinySegs',
  joincurves: 'tipJoinCurves', watermarks: 'tipRemoveWatermarks', transparency: 'tipRemoveTransparency',
}
const EDIT_CFG = {
  doubles:    { idle: 'removeDoubles',    armed: 'doublesArmedN',     none: 'noDoubles',        done: 'doublesDone' },
  colors:     { idle: 'fixColors',        armed: 'colorsArmedN',      none: 'colorsNone',       done: 'colorsDone' },
  white:      { idle: 'removeWhite',      armed: 'whiteArmedN',       none: 'whiteNone',        done: 'whiteDone' },
  transparency: { idle: 'removeTransparency', armed: 'transparencyArmedN', none: 'transparencyNone', done: 'transparencyDone' },
  watermarks: { idle: 'removeWatermarks', armed: 'watermarksArmedN',  none: 'watermarksNone',   done: 'watermarksDone' },
  tinysegs:   { idle: 'removeTinySegs',   armed: 'tinySegsArmedN',    none: 'tinySegsNone',     done: 'tinySegsDone' },
  joincurves: { idle: 'joinCurves',       armed: 'joinCurvesArmedN',  none: 'joinCurvesNone',   done: 'joinCurvesDone' },
}
// flash = '' | 'none': "X analysiert ✓" for a moment, after clicking a tool
// that has nothing to do.
const blankEdit = () => ({ armed: false, busy: false, count: 0, flash: '', badge: '' })
const editState = reactive(Object.fromEntries(Object.keys(EDIT_CFG).map((a) => [a, blankEdit()])))
const LABEL_KINDS = ['idle', 'none']

// File check (ThreeViewer 'edit-scan'): what each tool would find right now,
// one tool after the other with a progress bar. Listed are the tools that find
// something (Kurven verbinden included); the rest wait folded.
const scan = reactive({ loaded: false, busy: false, done: 0, total: 1, counts: {} })
const restOpen = ref(false)
const onScanProgress = ({ done, total }) => Object.assign(scan, { busy: true, done, total })
const onScan = ({ counts }) => Object.assign(scan, { busy: false, done: scan.total, counts })
const scanPct = computed(() => Math.round((100 * scan.done) / Math.max(1, scan.total)))
const found = computed(() => EDIT_ACTIONS.filter((a) => scan.counts[a] > 0))
const rest = computed(() => EDIT_ACTIONS.filter((a) => !found.value.includes(a)))
const shownActions = computed(() => (restOpen.value ? [...found.value, ...rest.value] : found.value))

const labelKind = (a) => editState[a].flash || 'idle'
const badgeText = (a) => {
  const s = editState[a]
  if (s.armed) return String(s.count)
  if (s.flash === 'none') return '✓'
  if (scan.counts[a] > 0) return String(scan.counts[a])   // found by the file check
  return ''
}
const badgeKind = (a) => {
  const s = editState[a]
  if (s.armed) return 'badge-armed'
  if (!s.flash && scan.counts[a] > 0) return 'badge-found'
  return badgeText(a) === '✓' ? 'badge-ok' : 'badge-done'
}

// Disarm every action (optionally keeping one) + drop the preview highlight.
// The viewer closing the preview itself (✕, Esc, applied) only disarms.
const onReviewClosed = () => { for (const a of EDIT_ACTIONS) { editState[a].armed = false; editState[a].count = 0 } }
const cancelArmed = (keep = null) => {
  let cleared = false
  for (const a of EDIT_ACTIONS) {
    if (a === keep) continue
    if (editState[a].armed) { editState[a].armed = false; editState[a].count = 0; cleared = true }
  }
  if (cleared) eventBus.emit('edit-cancel')
}

const flashTimers = {}
const flashEdit = (a, kind, badge = '', ms = 2000) => {
  Object.assign(editState[a], { flash: kind, badge })
  clearTimeout(flashTimers[a])
  flashTimers[a] = setTimeout(() => Object.assign(editState[a], { flash: '', badge: '' }), ms)
}

const onEditClick = (a) => {
  const s = editState[a]
  if (s.busy) return
  if (s.armed) { cancelArmed(); return }  // second click: close the preview
  cancelArmed(a)                          // only one action armed at a time
  s.busy = true
  setTimeout(() => eventBus.emit('edit-detect', { action: a }), 0)   // defer so the spinner paints first
}

const onEditResult = ({ action, count, phase }) => {
  const s = editState[action]
  s.busy = false
  if (phase === 'detect') {
    if (count > 0) { s.armed = true; s.count = count; s.flash = '' }
    else { s.armed = false; flashEdit(action, 'none') }
  } else {
    // Applied: straight into the folded group - the file check that follows
    // confirms it. What it bought shows at the total time (DownloadComponent).
    s.armed = false; s.count = 0
    scan.counts = { ...scan.counts, [action]: 0 }
  }
}

// ── Autopilot: every edit above, in order, with one click ────────────────────
// No detect/confirm step - that's the point of it. The viewer runs all steps on
// the data in one go (ThreeViewer handleAutopilot) and reports each step as a
// normal 'edit-result' plus one 'autopilot-result' summary.
const autopilot = reactive({ busy: false, flash: '', badge: '' })
let autopilotTimer = null
// Every text the Autopilot button can show, with wide stand-in numbers.
const autopilotGhosts = computed(() => [t('autopilot'), t('autopilotDone')])

const onAutopilotClick = () => {
  if (autopilot.busy) return
  cancelArmed()
  autopilot.busy = true
  setTimeout(() => eventBus.emit('edit-autopilot'), 0)   // defer so the spinner paints first
}

const onAutopilotResult = () => {
  // "Optimiert ✓" either way - "4 von 7 Schritten" read as if the autopilot
  // had skipped something. The time saved shows at the total time.
  autopilot.busy = false
  autopilot.flash = t('autopilotDone')
  clearTimeout(autopilotTimer)
  autopilot.badge = '✓'
}

const resetEdits = () => {
  for (const a of EDIT_ACTIONS) { clearTimeout(flashTimers[a]); Object.assign(editState[a], blankEdit()) }
  clearTimeout(autopilotTimer)
  Object.assign(autopilot, { busy: false, flash: '', badge: '' })
}

// ── Lifecycle ─────────────────────────────────────────────────────────────────
// ── Default sidebar width ────────────────────────────────────────────────────
// The width at which every tool button's longest state (in bold, see
// .btn-stack) fits on ONE line. App.vue uses it as the default width as long
// as the user has not dragged the sidebar. Measured with the real font, and
// again when the language changes.
// Measured in the real page layout (a hidden nowrap span in the button), not
// with a canvas: with display scaling (e.g. 125 %) the canvas came out a pixel
// short and the longest label wrapped after all.
const measureFitWidth = () => {
  const btn = bottomButtonsRef.value?.querySelector('.measure-btn')
  const aside = btn?.closest('.sidebar')
  const ghost = btn?.querySelector('.btn-text.ghost')
  if (!btn || !aside || !ghost) return
  const probe = ghost.cloneNode(false)        // clone: keeps Vue's scoped-style attribute (bold)
  Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap', width: 'auto' })
  ghost.parentNode.appendChild(probe)   // inside .btn-stack: same bold rule as the ghosts
  let text = 0
  for (const a of EDIT_ACTIONS) {
    for (const k of LABEL_KINDS) {
      probe.textContent = t(EDIT_CFG[a][k])
      text = Math.max(text, probe.getBoundingClientRect().width)
    }
  }
  probe.remove()
  const bs = getComputedStyle(btn)
  const inner = parseFloat(bs.paddingLeft) + parseFloat(bs.paddingRight) +
                parseFloat(bs.borderLeftWidth) + parseFloat(bs.borderRightWidth)
  const around = aside.getBoundingClientRect().width - btn.getBoundingClientRect().width
  eventBus.emit('sidebar-fit-width', Math.ceil(text + inner + around + 4))   // +4: rounding headroom
}
watch(locale, () => nextTick(measureFitWidth))

onMounted(async () => {
  warmUp()   // start the PDF worker now, so the first file opens quickly
  ;(document.fonts?.ready ?? Promise.resolve()).then(() => nextTick(measureFitWidth))

  // pointerdown (capture) so the dropdowns close on ANY press outside them,
  // sidebar, preview canvas, etc., regardless of stopPropagation downstream.
  document.addEventListener('keydown', onSettingsKeydown, true)
  eventBus.on('edit-result', onEditResult)
  eventBus.on('autopilot-result', onAutopilotResult)
  eventBus.on('undo-applied', resetEdits)   // the ticks no longer describe the drawing
  eventBus.on('edit-scan', onScan)
  eventBus.on('edit-scan-progress', onScanProgress)
  eventBus.on('edit-review-closed', onReviewClosed)
  eventBus.on('pro-mode-changed', onProMode)
  const { printers } = await loadProfiles()
  cutters.value = printers
  // The awaits above already defer past ThreeViewer's onMounted, so its listeners
  // are registered; select the first printer (also picks its first material).
  if (cutters.value.length) selectCutter(cutters.value[0])
  bootstrapping = false   // ab jetzt ist jede Auswahl eine des Nutzers
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onSettingsKeydown, true)
  eventBus.off('edit-result', onEditResult)
  eventBus.off('autopilot-result', onAutopilotResult)
  eventBus.off('undo-applied', resetEdits)
  eventBus.off('edit-scan', onScan)
  eventBus.off('edit-scan-progress', onScanProgress)
  eventBus.off('edit-review-closed', onReviewClosed)
  eventBus.off('pro-mode-changed', onProMode)
})
</script>

<style scoped>
.sidebar-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 10px 0 8px;
  background: var(--panel-bg);
  transition: background 0.25s ease;
  /* The sidebar's own height is fixed (stretched to the app's full height by
     App.vue's flex row), but its content isn't - Custom mode's speed fields
     (or just a lot of materials with long thickness lists further down) can
     grow taller than that. Without this, the overflow used to be silently
     clipped (.app-container has overflow:hidden) instead of reachable -
     scrolling the sidebar itself is what actually fixes that. */
  overflow-y: auto;
  overflow-x: hidden;
  /* Themed scrollbar - same reasoning/rules as ProfileDropdown's .dropdown-list
     and MobileApp's .m-app (the browser default ignores the app's theme). */
  scrollbar-width: thin;
  scrollbar-color: var(--ctrl-border) transparent;
}
.sidebar-container::-webkit-scrollbar { width: 8px; }
.sidebar-container::-webkit-scrollbar-track { background: transparent; }
.sidebar-container::-webkit-scrollbar-thumb {
  background: var(--ctrl-border);
  border-radius: 4px;
}
.sidebar-container::-webkit-scrollbar-thumb:hover { background: var(--text-muted); }

.button-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0 15px;
}

.spacer { flex: 1; }

/* Bottom: the tools, set apart from the file/settings block by a hairline. */
.bottom-buttons {
  position: relative;
  margin: 18px 15px 6px;
  padding: 16px 0 0;
  border-top: 1px solid var(--ctrl-border);
}
/* Stand-in for measureFitWidth: same width as a real tool button, invisible
   and out of the flow (child selector: beats .sidebar-btn's position). */
.bottom-buttons > .measure-btn {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  visibility: hidden;
  pointer-events: none;
}
.tools-empty {
  padding: 14px 12px;
  border: 1px dashed var(--ctrl-border);
  border-radius: 8px;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--text-muted);
  text-align: center;
}

/* ── Settings button + dialog ───────────────────────────────── */
.settings-summary {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 12px;
  background: var(--ctrl-bg);
  border: 1px solid var(--ctrl-border);
  border-radius: 8px;
  color: var(--text-strong);
  text-align: left;
  cursor: pointer;
  transition: background 0.2s;
}
.settings-summary:hover { background: var(--ctrl-hover); }
.ss-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.ss-main { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ss-sub { font-size: 11.5px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ss-icon { flex-shrink: 0; color: var(--text-muted); }
.ss-chevron { flex-shrink: 0; color: var(--text-muted); transition: transform 0.2s ease; }
.open > .ss-chevron { transform: rotate(180deg); }

.custom-speeds-dialog.settings-dialog { max-width: 420px; }
.sd-grid {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px 12px;
}
.sd-label { font-size: 12.5px; color: var(--text-muted); }
.sd-switches { display: flex; flex-direction: column; gap: 12px; margin-top: 4px; }
.sd-speeds {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: -2px 0 0 41px;   /* under the switch's label */
}
.sd-speeds .csd-hint { margin: 0; }
.sd-reset { align-self: flex-start; }
.optimize-row { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
.opt-label { color: var(--text-muted); font-size: 12.5px; }

/* ── File check ─────────────────────────────────────────────── */
.bottom-buttons > .autopilot-btn { order: 0; }
.tools-caption { order: 1; margin: 2px 0 -4px; font-size: 12px; color: var(--text-muted); }
.checks-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  background: transparent;
  border: 1px dashed var(--ctrl-border);
  border-radius: 8px;
  color: var(--text-muted);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background 0.2s;
}
.checks-row:hover:not(.checks-progress) { background: var(--hover-bg); }
.checks-text { flex: 1; }
.checks-ok { flex-shrink: 0; color: #2e9e4f; }
.checks-progress { flex-direction: column; align-items: stretch; gap: 6px; cursor: default; }
.checks-bar { height: 4px; border-radius: 2px; background: var(--track-bg); overflow: hidden; }
.checks-fill { display: block; height: 100%; background: var(--brand-2); transition: width 0.15s ease; }

.opt-text { font-size: 13px; color: var(--text-strong); display: block; }

.custom-switch {
  display: flex;
  align-items: center;
  gap: 9px;
  cursor: pointer;
}
.custom-switch input { position: absolute; opacity: 0; width: 0; height: 0; }
.custom-switch-track {
  position: relative;
  flex-shrink: 0;
  width: 32px;
  height: 18px;
  border-radius: 9px;
  background: var(--ctrl-border);
  transition: background 0.2s ease;
}
.custom-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  transition: transform 0.2s ease;
}
.custom-switch input:checked + .custom-switch-track { background: var(--brand-2); }
.custom-switch input:checked + .custom-switch-track .custom-switch-thumb { transform: translateX(14px); }
.custom-switch input:focus-visible + .custom-switch-track { outline: 2px solid var(--brand-2); outline-offset: 2px; }
.custom-switch .opt-text { margin-bottom: 0; }

/* ── Custom-speeds dialog ───────────────────────────────────
   A real modal, not an anchored flyout: the sidebar has fixed controls below
   the Custom toggle and an anchored panel covered them at any window height.
   Teleported to #cc-portal-root (see the template comment).

   z-index 200 clears every other portal layer (ProfileDropdown/breakdown at
   60, .sidebar at 70) - a modal is meant to sit above all of them. */
.custom-speeds-backdrop {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.42);
  /* Teleported to a SIBLING of .app-container, so it does not inherit the
     app font - same fix as ProfileDropdown's .dropdown-menu. */
  font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
}

.custom-speeds-dialog {
  width: 100%;
  max-width: 380px;
  /* Never taller than the viewport, scroll inside instead of overflowing it. */
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 18px 14px;
  background: var(--dropdown-bg);
  border: 1px solid var(--dropdown-border);
  border-radius: 12px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.32);
}

.csd-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.csd-title {
  flex: 1;
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--text-strong);
}
.csd-close {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease;
}
.csd-close:hover { background: var(--hover-bg); color: var(--text-strong); }

.csd-hint {
  margin: -4px 0 2px;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--text-muted);
}

.csd-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.csd-label {
  flex: 0 0 96px;
  font-size: 12px;
  color: var(--text-strong);
}

/* Slider and number field are two views of ONE value - the slider for a quick
   rough setting, the field for an exact one. */
.csd-slider {
  flex: 1;
  min-width: 0;
  height: 4px;
  margin: 0;
  appearance: none;
  border-radius: 2px;
  background: var(--track-bg);
  cursor: pointer;
}
.csd-slider::-webkit-slider-thumb {
  appearance: none;
  width: 14px;
  height: 14px;
  border: 0;
  border-radius: 50%;
  background: var(--brand-2);
  cursor: pointer;
}
.csd-slider::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border: 0;
  border-radius: 50%;
  background: var(--brand-2);
  cursor: pointer;
}
.csd-slider:focus-visible { outline: 2px solid var(--brand-2); outline-offset: 3px; }

.csd-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--panel-border);
}
.csd-btn {
  padding: 7px 14px;
  border: 1px solid var(--ctrl-border);
  border-radius: 7px;
  background: var(--ctrl-bg);
  color: var(--text-strong);
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease;
}
.csd-btn:hover { background: var(--ctrl-hover); }
.csd-btn-primary {
  border-color: var(--brand-2);
  background: var(--brand-2);
  color: #fff;
}
.csd-btn-primary:hover { background: var(--brand-2-hover); border-color: var(--brand-2-hover); }

/* Backdrop fades, dialog scales up a touch with it - the flyout's scaleY grow
   made no sense once it stopped being anchored to anything. */
.csp-fade-enter-active,
.csp-fade-leave-active { transition: opacity 0.18s ease; }
.csp-fade-enter-from,
.csp-fade-leave-to { opacity: 0; }
.csp-fade-enter-active .custom-speeds-dialog,
.csp-fade-leave-active .custom-speeds-dialog {
  transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}
.csp-fade-enter-from .custom-speeds-dialog,
.csp-fade-leave-to .custom-speeds-dialog { transform: scale(0.94); }

@media (prefers-reduced-motion: reduce) {
  .csp-fade-enter-active,
  .csp-fade-leave-active,
  .csp-fade-enter-active .custom-speeds-dialog,
  .csp-fade-leave-active .custom-speeds-dialog { transition: none; }
}

.custom-speed-input {
  flex: 0 0 auto;
  width: 56px;
  padding: 4px 6px;
  border: 1px solid var(--ctrl-border);
  border-radius: 5px;
  background: var(--panel-bg);
  color: var(--text-strong);
  font-size: 12px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
/* Hide the native number spinner - same reasoning as PlayBack's custom-speed field. */
.custom-speed-input::-webkit-outer-spin-button,
.custom-speed-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.custom-speed-input { appearance: textfield; }
.custom-speed-unit {
  flex-shrink: 0;
  width: 12px;
  font-size: 11px;
  color: var(--text-muted);
}

/* ── Upload button ─────────────────────────────────────────── */
.upload-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  padding: 10px 14px;
  background: var(--brand-1);
  border: 0 transparent;
  border-radius: 8px;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.2s;
}
.upload-btn:hover:not(:disabled) { background: var(--brand-1-hover); }
.upload-icon { display: block; flex-shrink: 0; color: #fff; }
.upload-btn-text { color: #fff; }

/* ── Generic sidebar button ────────────────────────────────── */
.sidebar-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 14px;
  background: var(--ctrl-bg);
  border: 1px solid var(--ctrl-border);
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.2s;
}
.sidebar-btn:hover:not(:disabled) { background: var(--ctrl-hover); }
/* Armed state: duplicates are highlighted, next click removes them. */
.sidebar-btn.armed {
  border-color: var(--hl);
  background: var(--hl-soft);
}
.sidebar-btn.armed .btn-text { color: var(--hl-text); font-weight: 600; }
.btn-text { flex: 1; text-align: left; color: var(--text-strong); }

/* Edit buttons: all state texts stacked in one cell (see template). */
.btn-stack { flex: 1; display: grid; min-width: 0; }
.btn-stack > .btn-text { grid-area: 1 / 1; align-self: center; }   /* one line in a two-line button: centred */
.btn-stack > .btn-text.ghost { visibility: hidden; font-weight: 600; }   /* bold = widest case */
/* Spinner and count sit on the button's top-right corner, outside the text
   flow, so they never take width from the label or move anything. */
.sidebar-btn { position: relative; }
.btn-badge-slot {
  position: absolute;
  top: -7px;
  right: -5px;
  display: flex;
  pointer-events: none;
}
.btn-badge-slot .btn-spinner { background: var(--ctrl-bg); }
.btn-badge {
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  padding: 3px 7px;
  box-shadow: 0 0 0 2px var(--panel-bg);   /* sits on the border: cut it out */
  border-radius: 999px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.badge-armed { background: var(--hl); color: #fff; }
.badge-found { background: var(--found-bg); color: var(--found-text); }   /* found by the file check */
.badge-done { background: var(--active-bg); color: var(--text-strong); }
.badge-ok { background: #2e9e4f; color: #fff; }

/* Autopilot: the one accent button in the edit group (same teal as the
   download button), set slightly apart from the single steps below it. */
.autopilot-btn {
  margin-bottom: 4px;
  background: var(--brand-2);
  border-color: var(--brand-2);
  color: #fff;
}
.autopilot-btn:hover:not(:disabled) { background: var(--brand-2-hover); }
.autopilot-btn .btn-text { color: #fff; font-weight: 600; }
.autopilot-icon { display: block; flex-shrink: 0; }
.autopilot-btn .btn-spinner { border-color: rgba(255, 255, 255, 0.4); border-top-color: #fff; }

/* Small spinner shown while an edit is detecting/applying. */
.btn-spinner {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  border: 2px solid var(--ctrl-border);
  border-top-color: var(--text-strong);
  border-radius: 50%;
  animation: btn-spin 0.7s linear infinite;
}
@keyframes btn-spin { to { transform: rotate(360deg); } }

/* The cutter / material / thickness dropdowns now live in ProfileDropdown.vue. */
</style>
