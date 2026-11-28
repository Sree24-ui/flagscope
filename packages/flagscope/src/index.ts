export * from './types'
export { instrument } from './instrument'
export type { FlagsmithLike, InstrumentOptions, Instrument } from './instrument'
export * from './doctor'
import { instrument, type FlagsmithLike, type InstrumentOptions } from './instrument'
import { mountOverlay, type OverlayOptions } from './ui/overlay'
export type { OverlayOptions, JourneyReport, JourneyCell } from './ui/overlay'

export interface FlagscopeOptions extends InstrumentOptions, OverlayOptions {}
const MOUNTS = new WeakMap<object, { destroy: () => void }>()

/**
 * Attach Flagscope to a Flagsmith JS SDK instance. DEVELOPMENT TOOL: it wraps SDK methods and shows an overlay; do not ship
 * it to production (see the README for a dev-only import). Call before `init` and pass the returned `fetch` as `fetch` in
 * `flagsmith.init`, so Flagscope can observe real HTTP outcomes. Calling it again for the same SDK instance (HMR, StrictMode)
 * replaces the previous overlay; there is at most one overlay per page. In a non-browser context (SSR) the overlay is skipped.
 */
export function mountFlagscope(flagsmith: FlagsmithLike, options: FlagscopeOptions = {}) {
  const inst = instrument(flagsmith, options)
  MOUNTS.get(flagsmith)?.destroy()
  if (typeof document !== 'undefined') document.querySelectorAll('[data-flagscope]').forEach((h) => h.remove())
  const ui = typeof document === 'undefined' ? null : mountOverlay(inst, options)
  const handle = { destroy: () => ui?.destroy() }
  MOUNTS.set(flagsmith, handle)
  return {
    fetch: inst.fetch, snapshot: inst.snapshot, reset: inst.reset, configure: inst.configure,
    open: () => ui?.open(), close: () => ui?.close(), refresh: async () => { await ui?.refresh() },
    /** Remove the overlay and restore the SDK's original methods. */
    destroy: () => { handle.destroy(); MOUNTS.delete(flagsmith); inst.dispose() },
  }
}
