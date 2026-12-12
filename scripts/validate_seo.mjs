import { spawnSync } from 'node:child_process'
import { writeFile, readFile, readdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { resolve } from 'node:path'
import { root, loadSeoRenderer } from './seo_bundle.mjs'
const { people, topics, pageMetadata, legacyAtlasDestination, legacyDestination } = await loadSeoRenderer()
const assert = (await import('node:assert/strict')).default
const brand = JSON.parse(await readFile(resolve(root, 'config/brand.json'), 'utf8'))
for (const path of ['index.html', 'generals/index.html', 'about/index.html', 'people/index.html', 'card/index.html', 'topics/atlas/index.html',
  'topics/index.html', ...topics.map(topic => `topics/${topic.id}/index.html`), ...people.map(person => `people/${person.id}/index.html`)]) {
  const html = await readFile(resolve(root, 'dist/h5', path), 'utf8')
  assert.ok(html.includes(brand.name) && html.includes(brand.tagline), `${path}: unified brand and tagline`)
  assert.ok(!html.includes('山河有名'), `${path}: stale public brand`)
  assert.ok(html.includes('/static/brand/favicon.png') || html.includes('/favicon.png'), `${path}: approved avatar favicon`)
  assert.equal((html.match(/data-shanhe-analytics/g) || []).length, 1, `${path}: exactly one analytics entry`)
  assert.ok(html.includes('name="referrer" content="strict-origin-when-cross-origin"'), `${path}: cross-origin referrer policy`)
  if (path === 'about/index.html' || path === 'people/index.html') {
    assert.equal((html.match(/<script[^>]+src=/g) || []).length, 1, `${path}: no app runtime added`)
  }
}
assert.equal(legacyDestination('#/pages/person/index?id=suyu'),'/people/suyu/')
assert.equal(legacyDestination('#/pages/card/index?id=xuxiangqian'),'/card/?id=xuxiangqian')
assert.equal(legacyDestination('#/pages/explore/index?province=%E5%B1%B1%E4%B8%9C'),'/generals/?province=%E5%B1%B1%E4%B8%9C')
for(const hash of ['#profile-sources','#https://outside.example','#/pages/other/index'])assert.equal(legacyDestination(hash),undefined)
assert.equal(legacyAtlasDestination('/topics/marshals/', '#shared-year'), '/topics/atlas/#shared-year')
assert.equal(legacyAtlasDestination('/topics/marshals/', '#event-journey'), '/topics/atlas/?view=event#event-journey')
assert.equal(legacyAtlasDestination('/topics/shanghai/', '#shared-year'), undefined)
assert.equal(legacyAtlasDestination('/topics/marshals/', '#topic-entry-zhude'), undefined)
assert.equal(pageMetadata('atlas').canonical, new URL('/topics/atlas/', JSON.parse(await readFile(resolve(root, 'config/site.json'), 'utf8')).origin).href)
assert.ok(pageMetadata('person').robots.includes('noindex'))
assert.equal(pageMetadata('person').canonical,undefined)
assert.ok(pageMetadata('card',people[0]).robots.includes('noindex'))
const expected=resolve(root,'.cache/seo/expected.json')
await writeFile(expected,JSON.stringify(people))
const result=spawnSync(process.execPath,[resolve(root,'scripts/python.mjs'),resolve(root,'scripts/test_seo.py'),expected],{cwd:root,stdio:'inherit'})
if(result.status!==0)process.exit(result.status??1)
const bundles=[]
for(const name of (await readdir(resolve(root,'dist/h5/js'))).filter(name=>name.endsWith('.js'))){
  const bytes=await readFile(resolve(root,'dist/h5/js',name))
  bundles.push({name,bytes:bytes.length,gzipBytes:gzipSync(bytes).length})
}
assert.ok(bundles.find(file=>file.name.startsWith('common.'))?.bytes<1200000,'公共脚本超出1.2MB预算，检查是否重新打入完整生平。')
const optionalTerrain = bundles.filter(file => /^terrain-3d\./.test(file.name))
const application = bundles.filter(file => !optionalTerrain.includes(file))
assert.ok(application.reduce((sum,file)=>sum+file.bytes,0)<2000000,'非三维运行库的应用脚本超出原2MB预算，检查数据和代码分包。')
assert.equal(optionalTerrain.length,1,'Three.js应有独立的按需分包，不能混入首屏vendors。')
assert.ok(optionalTerrain.reduce((sum,file)=>sum+file.bytes,0)<900000,'可选三维库超出900KB预算。')
assert.ok(optionalTerrain.reduce((sum,file)=>sum+file.gzipBytes,0)<240000,'可选三维库gzip超出240KB预算。')
for (const path of ['index.html','topics/atlas/index.html']) {
  const html = await readFile(resolve(root,'dist/h5',path),'utf8')
  assert.ok(!/<(?:script|link)[^>]+(?:src|href)=["'][^"']*terrain-3d\./.test(html),`${path}:可选三维库不能出现在初始script或preload中。`)
}
await writeFile(resolve(root,'data/testing/client-bundle.json'),JSON.stringify({status:'passed',bundles,totalBytes:bundles.reduce((sum,file)=>sum+file.bytes,0),totalGzipBytes:bundles.reduce((sum,file)=>sum+file.gzipBytes,0),applicationBytes:application.reduce((sum,file)=>sum+file.bytes,0),optionalTerrain,method:'All production JavaScript is accounted for. Existing application budget remains 2MB; the separately loaded optional 3D runtime has its own 900KB/240KB-gzip cap and is absent from initial HTML preloads. Sizes are not browser timings.'},null,2)+'\n')
