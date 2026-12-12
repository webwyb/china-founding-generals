/** Compatibility entry for the current independent atlas regression.
 * The 2026-11-28 design-round evidence is immutable; current acceptance uses
 * real WebGL, the geographic elevation transect and the same-year reader.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const requested = process.argv.find(value => value.startsWith('--round='))?.split('=')[1] || process.env.SHANHE_ATLAS_ROUND
const round = requested ? Number(requested) : null
assert.ok(round === null || Number.isInteger(round) && round > 0 && round < 100, 'Use a positive design-round number')
const base = resolve(root, process.env.SHANHE_ATLAS_REVIEW || 'docs/reviews/atlas-ui-2026-11-28')
const destination = round === null ? resolve(base, 'verification') : resolve(base, `round-${round}`)
let fingerprint
if (round !== null) {
  assert.equal(await readFile(resolve(destination, 'browser.json'), 'utf8').catch(() => null), null, 'A completed historical round is preserved. Choose a new round or another evidence directory.')
  const hashes = {}
  for (const path of ['src/pages/atlas/index.tsx', 'src/pages/atlas/atlas.scss', 'src/components/SameYearReading.tsx', 'src/components/EventJourney.tsx', 'src/components/TerrainCanvas.tsx', 'src/components/TerrainProfile.tsx', 'src/components/TerrainWebGL.tsx', 'src/services/webglTerrain.ts', 'src/app.scss']) {
    hashes[path] = createHash('sha256').update(await readFile(resolve(root, path))).digest('hex')
  }
  fingerprint = createHash('sha256').update(JSON.stringify(hashes)).digest('hex')
  if (round > 1) {
    const previous = JSON.parse(await readFile(resolve(base, `round-${round - 1}`, 'browser.json'), 'utf8'))
    assert.notEqual(previous.uiFingerprint, fingerprint, 'A design round requires an actual UI change, not repeated screenshots')
  }
}
const result = spawnSync(process.execPath, [resolve(root, 'scripts/test_terrain_exploration_browser.mjs')], {
  cwd: root, stdio: 'inherit', env: { ...process.env, SHANHE_TERRAIN_REVIEW: destination }
})
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)
if (round !== null) {
  const file = resolve(destination, 'browser.json')
  const report = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(report.status, 'passed')
  Object.assign(report, { round, uiFingerprint: fingerprint, skill: 'docs/skills/frontend-design/SKILL.md' })
  await writeFile(file, JSON.stringify(report, null, 2) + '\n')
}
