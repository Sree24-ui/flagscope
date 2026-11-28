import { chromium } from 'playwright'
// Normal path: `npx playwright install chromium`. Fallback for offline/shared machines: reuse any Chromium already in the
// Playwright cache (override with PW_CHROMIUM=/path/to/chrome).
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
function cachedChromium() {
  if (process.env.PW_CHROMIUM) return process.env.PW_CHROMIUM
  const root = join(homedir(), 'Library/Caches/ms-playwright')
  if (!existsSync(root)) return undefined
  for (const d of readdirSync(root).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
    const p = join(root, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
    if (existsSync(p)) return p
  }
}
export async function launch() {
  try { return await chromium.launch() } catch { const exe = cachedChromium(); if (!exe) throw new Error('No Chromium found. Run: npx playwright install chromium'); console.log('Using cached Chromium:', exe); return chromium.launch({ executablePath: exe }) }
}
