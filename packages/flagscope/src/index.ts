export * from './types'
export { instrument } from './instrument'
export type { FlagsmithLike, InstrumentOptions, Instrument } from './instrument'
export * from './doctor'
import { instrument, type FlagsmithLike, type InstrumentOptions } from './instrument'
import { mountOverlay, type OverlayOptions } from './ui/overlay'
export type { OverlayOptions, JourneyReport, JourneyCell } from './ui/overlay'

export interface FlagscopeOptions extends InstrumentOptions, OverlayOptions {}
/**
 * Attach Flagscope to a Flagsmith JS SDK instance. Pass the returned `fetch` as `fetch` in `flagsmith.init`
 * so Flagscope can observe real HTTP outcomes. Call before `init`.
 */
export function mountFlagscope(flagsmith: FlagsmithLike, options: FlagscopeOptions = {}) {
  const inst = instrument(flagsmith, options)
  const ui = mountOverlay(inst, options)
  return { fetch: inst.fetch, snapshot: inst.snapshot, reset: inst.reset, configure: inst.configure, ...ui, destroy: () => { ui.destroy(); inst.dispose() } }
}
