#!/usr/bin/env node
// Checks SKILL.md against the Agent Skills specification's hard rules.
import { readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const text = readFileSync(resolve(dir, 'SKILL.md'), 'utf8')
const fm = text.match(/^---\n([\s\S]*?)\n---\n/)
const errs = []
if (!fm) errs.push('missing YAML frontmatter')
else {
  const get = (k) => fm[1].match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1]?.trim()
  const name = get('name'), desc = get('description'), compat = get('compatibility')
  if (!name || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) errs.push('name must be 1-64 chars, lowercase letters/digits, single hyphens')
  if (name !== basename(dir)) errs.push(`name "${name}" must equal directory "${basename(dir)}"`)
  if (!desc || desc.length > 1024) errs.push(`description required, max 1024 chars (is ${desc?.length})`)
  if (compat && compat.length > 500) errs.push('compatibility max 500 chars')
}
const lines = text.split('\n').length
if (lines > 500) errs.push(`SKILL.md has ${lines} lines (recommended max 500)`)
console.log(errs.length ? errs.map((e) => 'FAIL ' + e).join('\n') : `OK  SKILL.md valid (${lines} lines)`)
process.exit(errs.length ? 1 : 0)
