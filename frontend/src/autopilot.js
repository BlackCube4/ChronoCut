// The edit tools as plain functions on an object list, no drawing - shared by
// the desktop viewer (ThreeViewer.vue: single tools and the Autopilot) and the
// mobile view (MobileApp.vue: Autopilot only), so both do exactly the same.
import {
  fixColors, computeDoubleRemoval, removeWhite, removeTinySegments, joinCurves,
  removeTransparency, removeWatermarks, alignTopLeft,
} from './toolpath'

// In the order they're usually needed (Sidebar.vue EDIT_ACTIONS explains why):
// strip what doesn't belong first, fix colours, drop extraction noise, remove
// overlaps, and only then join.
export const AUTOPILOT_STEPS = ['watermarks', 'white', 'transparency', 'colors', 'tinysegs', 'doubles', 'joincurves']
const AUTOPILOT_MAX_ROUNDS = 6

/**
 * One edit on `data`. Returns { data, count, paths? }; `data` is the input
 * itself when nothing changed.
 * @param {{ alignCorner?: boolean }} opts  watermark removal re-aligns the
 *   drawing 5 mm from the top-left corner when on
 */
export function runEdit(action, data, { alignCorner = true } = {}) {
  if (action === 'doubles') {
    const r = computeDoubleRemoval(data)
    return r.removed.length ? { data: r.data, count: r.removed.length } : { data, count: 0 }
  }
  if (action === 'colors') {
    const fixed = fixColors(data)
    let count = 0
    for (let i = 0; i < fixed.length; i++) if (fixed[i] !== data[i]) count++
    return { data: count ? fixed : data, count }
  }
  if (action === 'transparency') return removeTransparency(data)
  if (action === 'white') {
    const d = removeWhite(data)
    return { data: d, count: data.length - d.length }
  }
  if (action === 'tinysegs') {
    const d = removeTinySegments(data)
    return { data: d, count: data.length - d.length }
  }
  if (action === 'watermarks') return removeWatermarks(data, undefined, alignCorner)
  if (action === 'joincurves') return joinCurves(data)
  return { data, count: 0 }
}

/**
 * Every tool in a row. At the end the drawing is aligned 5 mm from the
 * top-left corner (when `alignCorner`) - not only after a watermark came off:
 * plenty of files sit right on the page edge, and a later step (Remove White)
 * may have taken away the outermost object.
 * @returns {{ data, results: {action, count, paths?}[], moved: boolean }}
 */
export function runAutopilot(input, { alignCorner = true } = {}) {
  let data = input
  const results = []
  for (const action of AUTOPILOT_STEPS) {
    const r = runEdit(action, data, { alignCorner })
    data = r.data
    results.push({ action, count: r.count, paths: r.paths })
  }
  // Remove Doubles and Join Curves feed each other: joining smooths doubled
  // arcs into curves that only then show up as doubles, and removing an
  // overlap can leave two paths meeting end to end. The buttons stay separate
  // on purpose; only the autopilot goes back and forth until both are done.
  const doubles = results.find((r) => r.action === 'doubles')
  const join = results.find((r) => r.action === 'joincurves')
  for (let round = 0; round < AUTOPILOT_MAX_ROUNDS; round++) {
    const d = runEdit('doubles', data)
    data = d.data
    const j = runEdit('joincurves', data)
    data = j.data
    doubles.count += d.count
    join.count += j.count
    if (!d.count && !j.count) break
  }
  // Paths made in this run that are still there at the end (a later round can
  // merge an earlier round's paths), not just the last round's.
  const isJoinPid = (pid) => typeof pid === 'string' && pid[0] === 'j'
  const oldPaths = new Set(input.filter((o) => isJoinPid(o.pid)).map((o) => o.pid))
  join.paths = new Set(data.filter((o) => isJoinPid(o.pid) && !oldPaths.has(o.pid)).map((o) => o.pid)).size
  const aligned = alignCorner ? alignTopLeft(data) : data
  return { data: aligned, results, moved: aligned !== data }
}
