/** Offline data and geometry checks; no source-site access or browser claims. */
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const json = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'))
const sha256 = value => createHash('sha256').update(value).digest('hex')
const bundled = await build({ entryPoints: [resolve(root, 'src/services/topicYears.ts')], bundle: true, platform: 'node', format: 'esm', write: false })
const { groupTopicYears, initialTopicYear } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'))
const marshals = await json('data/topics/marshals.json')
const groups = groupTopicYears(marshals.entries)
const years = groups.map(group => group.year)
assert.equal(initialTopicYear(groups), 1937)
assert.equal(initialTopicYear([]), undefined)
assert.deepEqual(years, [...new Set(years)].sort((a, b) => a - b), '按明确年份顺序组织且不重复')
for (const group of groups) {
  const expected = marshals.entries.filter(entry => entry.milestones.some(node => node.label === `${group.year}年` && node.sourceUrl && node.text))
  assert.deepEqual(group.people.map(person => person.entry.id), expected.map(entry => entry.id), '仅收录本人该年有依据的节点')
  for (const person of group.people) {
    const original = marshals.entries.find(entry => entry.id === person.entry.id)
    const nodes = original.milestones.filter(node => node.label === `${group.year}年` && node.sourceUrl && node.text)
    assert.deepEqual(person.milestones, nodes, '正文和同年视图复用同一事实、年份和出处')
    for (const node of nodes) assert.ok(original.paragraphs.some(paragraph => paragraph.sourceUrls.includes(node.sourceUrl)))
  }
}
assert.equal(groups.find(group => group.year === 1937).people.length, 6)
const sample = structuredClone(marshals.entries[0])
sample.milestones = [
  { label: '1937—1938年', text: '区间不推算为单年', sourceUrl: 'https://example.org/source' },
  { label: '1930年代', text: '年代不推算为年份', sourceUrl: 'https://example.org/source' },
  { label: '约1937年', text: '约数不作定值', sourceUrl: 'https://example.org/source' },
  { label: '1937年', text: '没有来源', sourceUrl: '' },
  { label: '1937年', text: '', sourceUrl: 'https://example.org/source' },
]
assert.deepEqual(groupTopicYears([sample]), [], '模糊日期与无依据节点不进入同年视图')
assert.equal(groupTopicYears([]).length, 0)

const fixture = structuredClone(marshals.entries[0])
fixture.pendingFields = ['birth']
fixture.milestones = [
  { label: '1928年', text: '同一人同一年第一条', sourceUrl: 'https://example.org/first' },
  { label: '1928年', text: '同一人同一年第二条', sourceUrl: 'https://example.org/second' },
]
const before = JSON.stringify(fixture)
const samePerson = groupTopicYears([fixture])
assert.equal(samePerson[0].people.length, 1, '同一人同年只出现一次身份信息')
assert.equal(samePerson[0].people[0].milestones.length, 2, '多条有据节点不丢失')
assert.deepEqual(samePerson[0].people[0].entry.pendingFields, ['birth'], '复用条目不消除待核实标记')
assert.equal(JSON.stringify(fixture), before, '阅读聚合不修改源档案')

const geometryBundle = await build({ entryPoints: [resolve(root, 'src/services/terrainGeometry.ts')], bundle: true, platform: 'node', format: 'esm', write: false })
const { validateTerrainGrid, terrainSize, sampleElevation, terrainPosition, projectTerrainPoint, haversineDistanceKm, getTerrainProfile } = await import('data:text/javascript;base64,' + Buffer.from(geometryBundle.outputFiles[0].text).toString('base64'))
const scene = await json('data/spatial/jinggangshan.json')
const gridBytes = await readFile(resolve(root, 'public/spatial/jinggangshan-terrain.json'))
const grid = JSON.parse(gridBytes)
const manifest = await json('data/spatial/terrain-source.json')
assert.ok(validateTerrainGrid(grid), '冻结网格符合运行时数据约束')
assert.equal(scene.id, grid.id)
assert.equal(scene.terrain.sha256, sha256(gridBytes), '发布JSON与编辑来源记录一致')
assert.deepEqual(scene.terrain.bounds, grid.bounds)
assert.equal(grid.width, scene.terrain.width)
assert.equal(grid.height, scene.terrain.height)
assert.equal(grid.width * grid.height, grid.elevations.length)
assert.equal(grid.minElevation, Math.min(...grid.elevations))
assert.equal(grid.maxElevation, Math.max(...grid.elevations))
assert.equal(grid.horizontalCrs, 'EPSG:4326')
assert.equal(grid.elevationUnit, 'm')
assert.equal(grid.ordering, 'row-major; north-to-south rows; west-to-east columns')
assert.deepEqual(grid.sourceMeta.sourceHashes, manifest.tiles.map(tile => tile.sha256))
assert.ok(grid.sourceMeta.limitation && grid.sourceMeta.sampling && manifest.licenseNote && manifest.measurementDateNote)
assert.ok(manifest.tiles.length > 0 && manifest.documentationUrls.length > 0)
for (const tile of manifest.tiles) {
  assert.ok(tile.path.startsWith('data/spatial/evidence/') && !tile.path.includes('..'))
  assert.equal(sha256(await readFile(resolve(root, tile.path))), tile.sha256, '原始DEM输入SHA-256可离线验证')
  assert.equal(new URL(tile.url).protocol, 'https:')
}
const sourceUrls = new Set(scene.sources.map(source => source.url))
for (const source of scene.sources) assert.ok(source.title && source.usedFor && /^\d{4}-\d{2}-\d{2}$/.test(source.checkedAt))
for (const url of scene.sourceUrls) assert.ok(sourceUrls.has(url))
assert.ok(scene.pendingFields.includes('exactDay') && scene.pendingNote, '具体会师日差异独立保留')
assert.equal(scene.dateLabel, '1928年4月', '仅采用有出处且无日定值的月份')
assert.ok(scene.coordinateAttribution && scene.coordinateAttributionUrl && scene.coordinateLicenseUrl)
const placeIds = new Set()
for (const place of scene.places) {
  assert.ok(place.id && !placeIds.has(place.id)); placeIds.add(place.id)
  assert.ok(place.longitude >= grid.bounds.west && place.longitude <= grid.bounds.east)
  assert.ok(place.latitude >= grid.bounds.south && place.latitude <= grid.bounds.north)
  assert.ok(place.coordinateNote && place.coordinateSourceUrls.length && place.sourceUrls.length)
  for (const url of place.sourceUrls) assert.ok(sourceUrls.has(url), '地点叙述有单独用途登记')
  for (const url of place.coordinateSourceUrls) assert.equal(new URL(url).protocol, 'https:')
  const coordinateBytes = await readFile(resolve(root, place.coordinateEvidence.path))
  assert.equal(sha256(coordinateBytes), place.coordinateEvidence.sha256)
  const coordinate = JSON.parse(coordinateBytes).find(row => row.osm_type === place.coordinateEvidence.osmType && row.osm_id === place.coordinateEvidence.osmId)
  assert.ok(coordinate, '冻结坐标响应保留所采用的同一地理对象')
  assert.equal(Number(coordinate.lat), place.latitude, '坐标与冻结原始响应相同')
  assert.equal(Number(coordinate.lon), place.longitude, '坐标与冻结原始响应相同')
  for (const id of place.personIds) assert.ok(marshals.entries.some(entry => entry.archiveId === id), '人物关系来自既有档案')
}
assert.equal(scene.places.find(place => place.id === 'ciping').personIds.length, 0, '区域背景点不自动赋予人物到访关系')
const invalid = [null, {}, { ...grid, elevations: [] }, { ...grid, width: 130 }, { ...grid, width: 1 }, { ...grid, bounds: { ...grid.bounds, west: grid.bounds.east } }, { ...grid, elevations: [NaN, ...grid.elevations.slice(1)] }]
for (const value of invalid) assert.equal(validateTerrainGrid(value), false)
const plane = { id: 'known-slope', bounds: { west: 0, east: 1, south: 0, north: 1 }, width: 2, height: 2, elevations: [100, 200, 300, 400] }
assert.ok(validateTerrainGrid(plane))
assert.equal(sampleElevation(plane, 0, 1), 100, '北侧对应第一行')
assert.equal(sampleElevation(plane, 1, 0), 400, '南侧对应最后一行')
assert.equal(sampleElevation(plane, 0.5, 0.5), 250, '节点之间采用双线性插值')
assert.equal(sampleElevation(plane, -1, 1), 100, '范围外的采样夹到边界')
assert.equal(terrainPosition(plane, 0.5, 0.5).y, 0.25, '米转换为本地公里，与水平单位一致')
const scale = terrainSize(plane)
assert.ok(scale.x > 111 && scale.x < 112 && scale.z > 111 && scale.z < 112)
assert.ok(terrainPosition(plane, 0, 1).x < 0 && terrainPosition(plane, 0, 1).z < 0)
assert.ok(terrainPosition(plane, 1, 0).x > 0 && terrainPosition(plane, 1, 0).z > 0)
const point = { x: 3, y: 4, z: 5 }
for (const azimuth of [-30, 0, 90, 180, 330]) for (const tilt of [40, 65]) {
  const projected = projectTerrainPoint(point, { azimuth, tilt, exaggeration: 1 })
  assert.ok([projected.x, projected.y, projected.depth].every(Number.isFinite))
  assert.ok(Math.abs(projected.x ** 2 + projected.y ** 2 + projected.depth ** 2 - 50) < 1e-10, '正交相机保留三维长度，未扭曲真实高程比例')
}
const projected = projectTerrainPoint({ x: 2, y: 0, z: 0 }, { azimuth: 90, tilt: 40, exaggeration: 1 })
assert.ok(Math.abs(projected.x) < 1e-10 && projected.depth > 0, '旋转改变三维轴方向')
// Independent geographic and hand-computable slope examples. These exercise
// metres/kilometres and accumulated profile changes, not renderer snapshots.
const equatorWest = { longitude: 0, latitude: 0 }, equatorEast = { longitude: 1, latitude: 0 }
assert.ok(Math.abs(haversineDistanceKm(equatorWest, equatorEast) - 111.19508) < 0.00001, '赤道一度约111.195公里，单位不是米')
assert.equal(haversineDistanceKm(equatorWest, equatorWest), 0)
assert.equal(haversineDistanceKm(equatorWest, equatorEast), haversineDistanceKm(equatorEast, equatorWest), '距离不受方向影响')
assert.ok(Math.abs(haversineDistanceKm({ longitude: 179.5, latitude: 0 }, { longitude: -179.5, latitude: 0 }) - 111.19508) < 0.00001, '球面距离正确处理经度周期')
for (const point of [{ longitude: NaN, latitude: 0 }, { longitude: 0, latitude: 91 }, { longitude: 181, latitude: 0 }]) assert.throws(() => haversineDistanceKm(point, equatorEast), RangeError)
const northWest = { longitude: 0, latitude: 1 }, southEast = { longitude: 1, latitude: 0 }
const diagonal = getTerrainProfile(plane, northWest, southEast, 5)
assert.deepEqual(diagonal.samples.map(sample => sample.elevation), [100, 175, 250, 325, 400], '斜面独立例子的五个高程精确可算')
assert.deepEqual(diagonal.samples.map(sample => sample.t), [0, 0.25, 0.5, 0.75, 1])
assert.deepEqual([diagonal.samples[0].longitude, diagonal.samples[0].latitude], [0, 1], '剖面保留精确起点')
assert.deepEqual([diagonal.samples.at(-1).longitude, diagonal.samples.at(-1).latitude], [1, 0], '剖面保留精确终点')
assert.equal(diagonal.samples.at(-1).distanceKm, diagonal.distanceKm)
assert.deepEqual([diagonal.minElevation, diagonal.maxElevation, diagonal.ascent, diagonal.descent], [100, 400, 300, 0])
const reversed = getTerrainProfile(plane, southEast, northWest, 5)
assert.deepEqual(reversed.samples.map(sample => sample.elevation), [400, 325, 250, 175, 100])
assert.deepEqual([reversed.ascent, reversed.descent], [0, 300])
const ridge = { ...plane, width: 3, elevations: [100, 500, 200, 100, 500, 200] }
const overRidge = getTerrainProfile(ridge, { longitude: 0, latitude: 0.5 }, { longitude: 1, latitude: 0.5 }, 5)
assert.deepEqual(overRidge.samples.map(sample => sample.elevation), [100, 300, 500, 350, 200])
assert.deepEqual([overRidge.minElevation, overRidge.maxElevation, overRidge.ascent, overRidge.descent], [100, 500, 400, 300], '独立山脊例子区分累计升降与两端高差')
const stationary = getTerrainProfile(plane, northWest, northWest, 3)
assert.deepEqual([stationary.distanceKm, stationary.ascent, stationary.descent, stationary.minElevation, stationary.maxElevation], [0, 0, 0, 100, 100])
for (const count of [1, 2.5, 2050, Infinity, NaN]) assert.throws(() => getTerrainProfile(plane, northWest, southEast, count), RangeError)
for (const point of [{ longitude: -0.1, latitude: 1 }, { longitude: 0.1, latitude: 1.1 }, { longitude: NaN, latitude: 0 }]) assert.throws(() => getTerrainProfile(plane, point, southEast), RangeError, '越界剖面不靠边界夹值伪造')
assert.throws(() => getTerrainProfile({ ...plane, elevations: [] }, northWest, southEast), RangeError)
const gridBeforeProfile = JSON.stringify(grid)
const realProfile = getTerrainProfile(grid, scene.places[0], scene.places[1])
assert.equal(JSON.stringify(grid), gridBeforeProfile, '高程分析不修改冻结网格')
assert.equal(realProfile.samples.length, 101)
assert.equal(realProfile.samples[0].elevation, sampleElevation(grid, scene.places[0].longitude, scene.places[0].latitude))
assert.equal(realProfile.samples.at(-1).elevation, sampleElevation(grid, scene.places[1].longitude, scene.places[1].latitude))
assert.ok(realProfile.distanceKm > 20 && realProfile.distanceKm < 30, '当前区域两代表点直线球面距离处于合理范围')
for (let index = 0; index < realProfile.samples.length; index++) {
  const sample = realProfile.samples[index]
  assert.ok(sample.elevation >= grid.minElevation && sample.elevation <= grid.maxElevation)
  assert.ok(Number.isFinite(sample.distanceKm) && Number.isFinite(sample.elevation))
  if (index) assert.ok(sample.distanceKm >= realProfile.samples[index - 1].distanceKm)
}
assert.ok(Math.abs(realProfile.ascent - realProfile.descent - (realProfile.samples.at(-1).elevation - realProfile.samples[0].elevation)) < 1e-9, '累计升降与终点减起点的高差守恒')
const python = spawnSync(process.execPath, [resolve(root, 'scripts/python.mjs'), 'scripts/prepare_terrain.py', '--check'], { cwd: root, encoding: 'utf8' })
assert.equal(python.status, 0, python.stderr || python.stdout || '冻结DEM离线再生成失败')
const report = {
  status: 'passed', topic: marshals.id, years: years.length, spatialEvent: scene.id,
  grid: { width: grid.width, height: grid.height, samples: grid.elevations.length, minElevation: grid.minElevation, maxElevation: grid.maxElevation, sha256: sha256(gridBytes) },
  checks: ['明确单年节点聚合、顺序与来源一致', '模糊日期、缺失事实及出处不进入同年视图', '同人多节点、待核实标记与不修改输入', '空资料和默认年份可恢复', '原始DEM与坐标SHA-256、发布网格哈希', `离线逐字节再生成${grid.elevations.length}个高程`, '历史/坐标/地形来源分开、具体会师日差异保留', '地理范围、北南行顺序、双线性采样与公里单位', '无效网格拒绝、正交相机长度与旋转', '球面距离单位、零值、对称与经度周期', '已知斜面／山脊剖面、端点、高差守恒与越界拒绝'],
  method: 'Offline data and pure-service validation. Not a browser, mobile-device or historical-certification test.',
}
await mkdir(resolve(root, 'data/testing'), { recursive: true })
await writeFile(resolve(root, 'data/testing/spatial.json'), JSON.stringify(report, null, 2) + '\n')
const exploration = {
  status: 'passed', derivedAt: '2026-11-29', method: report.method,
  grid: report.grid,
  sourcePixelMetresAtCentre: grid.sourceMeta.sourcePixelMetresAtCentre,
  gridSpacingMetresAtCentre: grid.sourceMeta.gridSpacingMetresAtCentre,
  profile: { start: scene.places[0].id, end: scene.places[1].id, samples: realProfile.samples.length,
    distanceKm: realProfile.distanceKm, startElevation: realProfile.samples[0].elevation, endElevation: realProfile.samples.at(-1).elevation,
    minElevation: realProfile.minElevation, maxElevation: realProfile.maxElevation, ascent: realProfile.ascent, descent: realProfile.descent },
  interpretation: 'Derived profile of the local geographic segment between contemporary area representative points, not a road, travel estimate, historical route, field survey, or causal explanation of an event. Denser display sampling does not improve measurement accuracy.',
}
await writeFile(resolve(root, 'data/testing/terrain-exploration.json'), JSON.stringify(exploration, null, 2) + '\n')
console.log(`同年与空间资料离线校验通过：${years.length}个明确年份、${grid.elevations.length}个真实高程样本。`)
