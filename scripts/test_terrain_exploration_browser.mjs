/** Real WebGL terrain / elevation-transect regression in isolated desktop Chrome.
 * Software WebGL is allowed only in this temporary profile and is reported as such.
 * This is not mobile hardware, actual GPU performance, historical or reader-study QA. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, mkdir, stat, rm } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const visualOnly = process.argv.includes('--visual-only')
const output = resolve(root, process.env.SHANHE_TERRAIN_BUILD || 'dist/h5')
const evidence = resolve(root, process.env.SHANHE_TERRAIN_REVIEW || 'docs/reviews/terrain-exploration-2026-11-29', visualOnly ? 'preview' : '.')
const scene = JSON.parse(await readFile(resolve(root, 'data/spatial/jinggangshan.json'), 'utf8'))
const topic = JSON.parse(await readFile(resolve(root, 'data/topics/marshals.json'), 'utf8'))
const grid = JSON.parse(await readFile(resolve(root, 'public/spatial/jinggangshan-terrain.json'), 'utf8'))
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha = value => createHash('sha256').update(value).digest('hex')
const sourceHashes = {}
for (const path of ['src/pages/atlas/index.tsx', 'src/components/SameYearReading.tsx', 'src/components/EventJourney.tsx', 'src/components/TerrainProfile.tsx', 'src/components/TerrainWebGL.tsx', 'src/services/webglTerrain.ts', 'src/services/terrainGeometry.ts', 'src/pages/atlas/atlas.scss', 'src/app.scss', 'data/spatial/jinggangshan.json', 'public/spatial/jinggangshan-terrain.json', 'package-lock.json']) {
  const data = await readFile(resolve(root, path)).catch(() => null)
  if (data) sourceHashes[path] = sha(data)
}
const directory = await mkdtemp(resolve(tmpdir(), 'shanhe-terrain-chrome-'))
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' }
let origin, server, chrome, socket, failTerrain = false
const notes = [], exceptions = [], consoleMessages = [], terrainRequests = [], resourceRequests = [], serverErrors = [], screenshots = []
const chromeArgs = ['--headless=new', '--enable-unsafe-swiftshader', '--remote-debugging-port=0', `--user-data-dir=${directory}`, '--no-first-run', '--no-default-browser-check', 'about:blank']

// Independent UI-binding expectations from the frozen source grid, in metres.
function elevationAt(longitude, latitude) {
  const b = grid.bounds
  const x = (longitude - b.west) / (b.east - b.west) * (grid.width - 1)
  const y = (b.north - latitude) / (b.north - b.south) * (grid.height - 1)
  const left = Math.floor(x), right = Math.min(left + 1, grid.width - 1), top = Math.floor(y), bottom = Math.min(top + 1, grid.height - 1)
  const a = grid.elevations[top * grid.width + left] * (1 - (x - left)) + grid.elevations[top * grid.width + right] * (x - left)
  const c = grid.elevations[bottom * grid.width + left] * (1 - (x - left)) + grid.elevations[bottom * grid.width + right] * (x - left)
  return a * (1 - (y - top)) + c * (y - top)
}

try {
  server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, origin)
      if (url.pathname.endsWith('/jinggangshan-terrain.json')) {
        terrainRequests.push({ path: url.pathname, simulatedFailure: failTerrain })
        if (failTerrain) { response.writeHead(503); response.end('QA unavailable'); return }
      }
      let path = resolve(output, '.' + decodeURIComponent(url.pathname))
      assert.ok(path === output || path.startsWith(output + sep))
      if ((await stat(path)).isDirectory()) path = resolve(path, 'index.html')
      response.setHeader('Content-Type', mime[extname(path)] || 'application/octet-stream')
      response.end(await readFile(path))
    } catch (error) { serverErrors.push({ path:request.url,message:error.message }); response.writeHead(404); response.end('Not found') }
  })
  await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes) })
  origin = 'http://127.0.0.1:' + server.address().port
  const articleResponse = await fetch(origin + '/topics/marshals/')
  const articleHtml = await articleResponse.text()
  assert.equal(articleResponse.status,200,JSON.stringify({status:articleResponse.status,body:articleHtml.slice(0,120),serverErrors}))
  assert.ok(!articleHtml.includes('id="shared-year"') && !articleHtml.includes('id="event-journey"') && articleHtml.includes('/topics/atlas/'), 'The article retains a light link without embedded exploration modules')
  const atlasHtml = await (await fetch(origin + '/topics/atlas/')).text()
  assert.ok(atlasHtml.includes('时空导览') && atlasHtml.includes('id="shared-year"'), 'The independent reader has useful static HTML')
  const binary = process.env.SHANHE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  chrome = spawn(binary, chromeArgs, { stdio: 'ignore' })
  chrome.once('error', error => exceptions.push(error.message))
  let port
  for (let attempt = 0; attempt < 120; attempt++) {
    const active = await readFile(resolve(directory, 'DevToolsActivePort'), 'utf8').catch(() => '')
    if (active) { port = active.split('\n')[0]; break }
    if (chrome.exitCode !== null) throw Error(`Chrome exited: ${chrome.exitCode}`)
    await pause(250)
  }
  assert.ok(port, 'Chrome debugging endpoint is ready')
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json()
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((yes, no) => { socket.addEventListener('open', yes, { once: true }); socket.addEventListener('error', no, { once: true }) })
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id) {
      const request = pending.get(message.id)
      if (!request) return
      pending.delete(message.id); clearTimeout(request.timer)
      message.error ? request.no(Error(JSON.stringify(message.error))) : request.yes(message.result)
    }
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text)
    if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) consoleMessages.push({ type: message.params.type, message: message.params.args.map(argument => argument.value || argument.description || '').join(' ') })
    if (message.method === 'Network.requestWillBeSent') resourceRequests.push({ url: message.params.request.url, type: message.params.type })
  })
  const send = (method, params = {}) => new Promise((yes, no) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); no(Error(`CDP timeout: ${method}`)) }, 25000)
    pending.set(id, { yes, no, timer }); socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  const until = async expression => {
    for (let attempt = 0; attempt < 160; attempt++) { if (await evaluate(expression)) return; await pause(100) }
    throw Error(`Unmet browser condition: ${expression}`)
  }
  const ready = path => until(`location.pathname === ${JSON.stringify(path)} && document.documentElement.dataset.routeReady === ${JSON.stringify(path)} && !document.getElementById('prerender')`)
  const navigate = async (path = '/topics/atlas/') => { await send('Page.navigate', { url: origin + path }); await ready(new URL(path, origin).pathname); await evaluate('document.fonts.ready.then(()=>true)') }
  const clickSelector = selector => evaluate(`(()=>{const node=[...document.querySelectorAll(${JSON.stringify(selector)})].find(item=>item.getClientRects().length);if(!node)throw Error('Missing visible control: '+${JSON.stringify(selector)});node.click();return true})()`)
  const clickText = (scope, label) => evaluate(`(()=>{const node=[...document.querySelectorAll(${JSON.stringify(scope + ' button,' + scope + ' a')})].find(item=>item.getClientRects().length&&item.textContent.trim()===${JSON.stringify(label)});if(!node)throw Error('Missing visible control: '+${JSON.stringify(label)});node.click();return true})()`)
  const enter = async () => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  }
  const webgl = '.terrain-webgl-canvas'
  const rendered = () => until(`document.querySelector('${webgl}')?.dataset.rendered === 'webgl'`)
  const canvasState = () => evaluate(`(()=>{const c=document.querySelector('${webgl}');return c?{...c.dataset}:null})()`)
  const canvasPoint = async () => {
    await evaluate(`document.querySelector('${webgl}').scrollIntoView({block:'center'})`)
    return evaluate(`(()=>{const c=document.querySelector('${webgl}'),r=c.getBoundingClientRect();const point=[[.35,.60],[.68,.60],[.50,.75],[.48,.50]].map(([x,y])=>({x:r.left+r.width*x,y:r.top+r.height*y})).find(p=>document.elementFromPoint(p.x,p.y)===c);if(!point)throw Error('No exposed canvas location for genuine pointer navigation');return{...point,width:r.width,height:r.height,left:r.left,top:r.top}})()`)
  }
  const capture = async name => {
    await pause(120)
    const image = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(resolve(evidence, name + '.png'), Buffer.from(image.data, 'base64')); screenshots.push(name + '.png')
  }
  const canvasHash = async () => {
    const point = await canvasPoint()
    const clip = { x: point.left, y: point.top, width: point.width, height: point.height, scale: 1 }
    const image = await send('Page.captureScreenshot', { format: 'png', clip })
    return sha(Buffer.from(image.data, 'base64'))
  }
  const noOverflow = async width => {
    const dimensions = await evaluate(`({width:innerWidth,body:document.body.scrollWidth,page:document.scrollingElement.scrollWidth,blocks:[...document.querySelectorAll('#atlas-main,#event-journey,.journey-reading,.journey-visual,.terrain-profile')].filter(e=>e.getClientRects().length).map(e=>({name:e.id||e.className,client:e.clientWidth,scroll:e.scrollWidth}))})`)
    assert.equal(dimensions.width, width)
    assert.ok(dimensions.body <= width + 1 && dimensions.page <= width + 1 && dimensions.blocks.every(block => block.scroll <= block.client + 1), JSON.stringify(dimensions))
    return dimensions
  }
  const showEvent = async () => {
    await clickSelector('#atlas-tab-event')
    await until(`!document.querySelector('#atlas-panel-event').hidden`)
    await until(`Boolean(document.querySelector('.journey-canvas')?.dataset.rendered || document.querySelector('${webgl}')?.dataset.rendered)`)
  }
  const show3D = async () => {
    await showEvent()
    const label = await evaluate(`[...document.querySelectorAll('.journey-modes button')].find(button=>button.getClientRects().length&&(button.textContent.includes('三维')||button.textContent.includes('3D')))?.textContent.trim()`)
    assert.ok(label, 'The event has an explicit 3D reading mode')
    await clickText('.journey-modes', label)
    await rendered()
  }
  const chooseYear = async year => {
    await evaluate(`(()=>{const select=document.querySelector('.same-year-select');select.value=${JSON.stringify(String(year))};select.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    await until(`document.querySelector('.same-year-select').value === '${year}'`)
    const actual = await evaluate(`[...document.querySelectorAll('.same-year-person')].map(row=>({name:row.querySelector('.same-year-name').textContent,texts:[...row.querySelectorAll('.same-year-prose')].map(node=>node.textContent),sources:[...row.querySelectorAll('.same-year-source')].map(link=>link.getAttribute('href'))}))`)
    const expected = topic.entries.flatMap(entry => { const nodes=entry.milestones.filter(node=>node.label===year+'年');return nodes.length?[{name:entry.name,texts:nodes.map(node=>node.text),sources:nodes.map(node=>node.sourceUrl)}]:[] })
    assert.deepEqual(actual, expected, 'The independent reader preserves sourced facts for year '+year)
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Page.bringToFront')
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await mkdir(evidence, { recursive: true })

  // Concrete selector contracts are kept here rather than changing the product
  // merely to satisfy the test. The visible controls remain ordinary DOM.
  const controls = { profile: '.terrain-profile-slider', current: '.terrain-profile-current', preset: '.terrain-camera-presets', exaggeration: '.terrain-exaggeration' }
  const openViewOptions = async () => {
    const needed=await evaluate(`Boolean(document.querySelector('.terrain-view-options')&&!document.querySelector('.terrain-view-options').open)`)
    if(needed){await evaluate(`document.querySelector('.terrain-view-options summary').focus()`);await enter();await until(`document.querySelector('.terrain-view-options').open`)}
  }
  const profileReadout = () => evaluate(`(()=>{const e=document.querySelector('${controls.current}');return{text:e.textContent,...e.dataset}})()`)
  const probeMarker = () => evaluate(`(()=>{const e=document.querySelector('.terrain-webgl-probe-dot'),r=e?.getBoundingClientRect();return e?{hidden:e.hidden,width:r.width,height:r.height,transform:e.style.transform,profileT:e.dataset.profileT}:null})()`)
  const checkProjectedLabels = async () => {
    const labels=await evaluate(`[...document.querySelectorAll('.terrain-webgl-label,.terrain-webgl-probe')].filter(e=>!e.hidden&&e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return{text:e.textContent,left:r.left,right:r.right,top:r.top,bottom:r.bottom}})`)
    for(let i=0;i<labels.length;i++)for(let j=i+1;j<labels.length;j++){
      const a=labels[i],b=labels[j]
      assert.ok(a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top,'Projected labels do not overlap: '+JSON.stringify([a,b]))
    }
    return labels
  }
  const checkMobileProfilePair = async name => {
    await clickText(controls.preset,'沿剖面');await pause(200)
    const pair=await evaluate(`(()=>{const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return{top:r.top,bottom:r.bottom,height:r.height}};return{width:innerWidth,height:innerHeight,canvas:rect('${webgl}'),slider:rect('${controls.profile}'),profile:rect('.terrain-profile'),optionsOpen:document.querySelector('.terrain-view-options')?.open}})()`)
    const marker=await probeMarker()
    await capture(name)
    notes.push({check:'Mobile profile action exposes the real 3D scene and profile input in the same viewport with a clearly sized independent cursor',pair,marker})
    assert.equal(pair.optionsOpen,false,'Secondary view controls remain collapsed for the mobile reading pair')
    assert.ok(pair.canvas.top>=0&&pair.canvas.bottom<=pair.height&&pair.slider.top>=0&&pair.slider.bottom<=pair.height,JSON.stringify(pair))
    assert.ok(marker&&!marker.hidden&&marker.width>=8&&marker.height>=8,'The mobile sampling point remains visible even when its text label yields to another label')
  }
  if (visualOnly) {
    for (const width of process.argv.includes('--mobile-preview') ? [390] : [1440, 390]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 960, deviceScaleFactor: 1, mobile: false })
      await navigate('/topics/atlas/?view=event'); await show3D()
      const labels = width === 1440 ? ['查看此处', '区域总览', '沿剖面'] : ['查看此处']
      for (const [index, label] of labels.entries()) {
        await clickText(controls.preset, label); await pause(180)
        const point = await canvasPoint()
        const clip = { x: point.left, y: point.top, width: point.width, height: point.height, scale: 1 }
        const shot = await send('Page.captureScreenshot', { format: 'png', clip })
        const name = `scene-${['place', 'overview', 'profile'][index]}-${width}.png`
        await writeFile(resolve(evidence, name), Buffer.from(shot.data, 'base64')); screenshots.push(name)
        notes.push({view:label,width,state:await canvasState(),labels:await checkProjectedLabels(),dimensions:await noOverflow(width)})
      }
      await evaluate(`window.scrollTo(0,0);document.querySelector('.taro_page')?.scrollTo(0,0)`)
      if (width === 390) await capture('page-390')
      if(width===390){
        await send('Emulation.setDeviceMetricsOverride', { width, height:844, deviceScaleFactor:1,mobile:false })
        await checkMobileProfilePair('profile-pair-390')
      }
    }
    await writeFile(resolve(evidence, 'preview.json'), JSON.stringify({ status:'captured', fullRegression:false, checkedAt:new Date().toISOString(), browser:await send('Browser.getVersion'), notes,screenshots,exceptions,consoleMessages,sourceHashes },null,2)+'\n')
    console.log(`WebGL scene previews captured, not a complete regression: ${evidence}`)
  } else {
  const threeRequests = () => resourceRequests.filter(request => request.url.includes('terrain-3d') && new URL(request.url).pathname.endsWith('.js'))
  await navigate('/'); await pause(300)
  assert.equal(threeRequests().length, 0, 'The homepage does not request the separately split three-dimensional engine')
  for (const width of [320, 390, 768, 1440]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 960, deviceScaleFactor: 1, mobile: false })
    const requestsBefore = terrainRequests.length
    const threeBefore = threeRequests().length
    await navigate()
    await pause(250)
    assert.equal(await evaluate(`document.querySelector('.same-year-select').value`), '1937')
    assert.ok(await evaluate(`document.querySelector('.header-nav a[href="/topics/atlas/"][aria-current="page"]')?.getClientRects().length > 0`),'The independent reader remains a global navigation destination')
    assert.equal(terrainRequests.length, requestsBefore, 'Opening year reading does not preload terrain')
    assert.equal(await evaluate(`document.querySelectorAll('${webgl}').length`), 0, 'The three-dimensional renderer is not created for year reading')
    assert.equal(threeRequests().length, threeBefore, 'The year reader does not request terrain-3d, including from the browser cache')
    for (const year of [1927, 1937, 1948, 1950]) await chooseYear(year)
    await chooseYear(1937)
    if(width===1440){
      const names=topic.entries.filter(entry=>entry.milestones.some(node=>node.label==='1937年')).map(entry=>entry.name)
      assert.equal(await evaluate(`document.querySelectorAll('.same-year-portrait').length`),names.length)
      for(const [index,name] of names.entries()){
        await evaluate(`document.querySelectorAll('.same-year-portrait')[${index}].scrollIntoView({block:'center'})`)
        await until(`document.querySelectorAll('.same-year-portrait')[${index}].complete && document.querySelectorAll('.same-year-portrait')[${index}].naturalWidth > 0`)
        const picture=await evaluate(`(()=>{const e=document.querySelectorAll('.same-year-portrait')[${index}];return{alt:e.alt,fit:getComputedStyle(e).objectFit}})()`)
        assert.equal(picture.alt,name+'历史肖像');assert.equal(picture.fit,'contain')
      }
      notes.push({check:'All same-year historical portraits load with complete contain framing and correctly attributed names'})
    }
    await show3D()
    assert.equal(threeRequests().length - threeBefore, 1, 'Entering event exploration requests exactly one separate terrain-3d engine chunk')
    for (const place of scene.places) {
      await clickSelector(`.journey-place-button[data-place-id="${place.id}"]`)
      await until(`document.querySelector('${webgl}').dataset.activePlace === '${place.id}' && document.querySelector('#journey-place-detail').dataset.activePlace === '${place.id}'`)
      const label = await evaluate(`document.querySelector('.terrain-webgl-label[data-place-id="${place.id}"]')?.textContent`)
      assert.ok(label && label.includes(String(Math.round(elevationAt(place.longitude, place.latitude)))), `${place.name}: WebGL label presents the sampled elevation in metres`)
    }
    assert.match(await evaluate(`document.querySelector('.terrain-profile').textContent`), /(不是|非|不代表|并非).*(行军路线|历史路线)/, 'The transect is explicitly distinct from a historical path')
    const attributionLinks=await evaluate(`[...document.querySelectorAll('.journey-attribution a')].map(link=>link.getAttribute('href'))`)
    assert.ok(attributionLinks.includes(scene.coordinateAttributionUrl)&&attributionLinks.includes(scene.terrain.attributionUrl),'The map and DEM attribution remain available beside the visual')
    assert.ok(await evaluate(`document.querySelector('#journey-scope').textContent.includes(${JSON.stringify(scene.pendingNote)})`),'The disagreement about the historical date remains disclosed')
    if([320,768].includes(width)){
      await evaluate(`document.querySelector('.journey-date-note').focus()`);await enter()
      await until(`document.querySelector('#journey-scope').open && document.activeElement === document.querySelector('#journey-scope summary')`)
      await evaluate(`document.querySelector('.journey-place-evidence summary').focus()`);await enter()
      assert.ok(await evaluate(`document.querySelector('.journey-place-evidence').open && document.querySelector('.journey-place-evidence .journey-sources a').getClientRects().length > 0`))
    }
    notes.push({ check: 'Real WebGL, correct source-grid elevation labels, shared place and geographic-transect boundary at actual CSS viewport', width, dimensions: await noOverflow(width) })
    await evaluate(`document.querySelector('${webgl}').scrollIntoView({block:'center'})`)
    if ([390, 1440].includes(width)) await capture('webgl-' + width)
    await evaluate(`document.querySelector('.terrain-profile').scrollIntoView({block:'center'})`)
    if ([390, 1440].includes(width)) await capture('profile-' + width)
    if(width===390){
      await send('Emulation.setDeviceMetricsOverride', { width,height:844,deviceScaleFactor:1,mobile:false })
      await checkMobileProfilePair('profile-pair-390')
    }
  }

  const gpu = await evaluate(`(()=>{const canvas=document.querySelector('${webgl}'),gl=canvas.getContext('webgl2')||canvas.getContext('webgl');const info=gl?.getExtension('WEBGL_debug_renderer_info');return{webgl2:typeof WebGL2RenderingContext!=='undefined'&&gl instanceof WebGL2RenderingContext,renderer:info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):gl?.getParameter(gl.RENDERER),vendor:info?gl.getParameter(info.UNMASKED_VENDOR_WEBGL):gl?.getParameter(gl.VENDOR)}})()`)

  await clickSelector('#atlas-tab-year')
  const years=[...new Set(topic.entries.flatMap(entry=>entry.milestones.filter(node=>/^[12]\d{3}年$/.test(node.label)&&node.sourceUrl&&node.text).map(node=>Number(node.label.slice(0,-1)))))].sort((a,b)=>a-b)
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.same-year-select option')].map(option=>Number(option.value))`),years)
  await chooseYear(years[0]);assert.equal(await evaluate(`document.querySelector('.same-year-stepper button').disabled`),true)
  await chooseYear(years.at(-1));assert.equal(await evaluate(`[...document.querySelectorAll('.same-year-stepper button')].at(-1).disabled`),true)
  await chooseYear(1937)
  await evaluate(`[...document.querySelectorAll('.same-year-stepper button')].at(-1).focus()`);await enter()
  await until(`Number(document.querySelector('.same-year-select').value) === ${years[years.indexOf(1937)+1]}`)
  await evaluate(`document.querySelector('.same-year-evidence summary').focus()`);await enter()
  assert.ok(await evaluate(`document.querySelector('.same-year-evidence').open && document.querySelector('.same-year-evidence .same-year-source').getClientRects().length > 0`))
  await evaluate(`document.querySelector('#atlas-tab-year').focus()`)
  for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39})
  await until(`!document.querySelector('#atlas-panel-event').hidden && document.activeElement.id === 'atlas-tab-event' && document.querySelector('#atlas-tab-event').getAttribute('aria-selected') === 'true'`)
  await clickSelector('.journey-year-link')
  await until(`!document.querySelector('#atlas-panel-year').hidden && document.querySelector('.same-year-select').value === '1928' && document.activeElement.id === 'shared-year-title'`)
  notes.push({check:'Native year-stepper Enter, source disclosure Enter, tab ArrowRight and the return-to-1928 action preserve sourced-year bounds and intentional focus'})
  await chooseYear(1948)
  const personId=topic.entries.find(entry=>entry.milestones.some(node=>node.label==='1948年')).archiveId
  await evaluate(`document.querySelector('.same-year-actions a').focus()`); await enter(); await ready(`/people/${personId}/`)
  const yearHistory=await send('Page.getNavigationHistory'), previousYear=yearHistory.entries[yearHistory.currentIndex-1]
  assert.ok(previousYear && new URL(previousYear.url).pathname==='/topics/atlas/' && new URL(previousYear.url).searchParams.get('year')==='1948')
  await send('Page.navigateToHistoryEntry',{entryId:previousYear.id});await ready('/topics/atlas/')
  assert.equal(await evaluate(`document.querySelector('.same-year-select').value`),'1948')
  await show3D()
  notes.push({check:'The same-year facts/sources, independent static pages, lightweight topic link and a real 1948 archive/browser return remain intact'})
  const settled = await canvasState(); await pause(650)
  const idle = await canvasState()
  assert.ok(Number(idle.renderCount) - Number(settled.renderCount) <= 1, 'An idle view does not run a permanent render loop')
  notes.push({ check: 'WebGL implementation is reported and idle rendering is demand-driven', gpu, before: settled.renderCount, after: idle.renderCount })

  let image = await canvasHash()
  let state = await canvasState()
  const initialNorth=await evaluate(`document.querySelector('.terrain-webgl-north').dataset.angle`)
  const point = await canvasPoint()
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 })
  for (let step = 1; step <= 6; step++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x + step * 10, y: point.y + step * 3, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x + 60, y: point.y + 18, button: 'left', buttons: 0, clickCount: 1 })
  await until(`Number(document.querySelector('${webgl}').dataset.renderCount) > ${Number(state.renderCount)}`)
  await pause(120)
  assert.notEqual(await canvasHash(), image, 'Actual pointer drag changes the three-dimensional scene image')
  const afterDrag = await canvasState()
  assert.notEqual(afterDrag.cameraPosition, state.cameraPosition, 'Dragging changes the real perspective camera')
  const draggedNorth=await evaluate(`document.querySelector('.terrain-webgl-north').dataset.angle`)
  assert.notEqual(draggedNorth,initialNorth,'The actual north-direction projection follows the perspective camera rotation')
  assert.ok(await evaluate(`document.querySelector('.terrain-webgl-north-arrow').style.transform.includes('rotate')`),'The north-arrow display rotates rather than only exposing a changed data value')
  image = await canvasHash(); state = await canvasState()
  const wheel = await canvasPoint()
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wheel.x, y: wheel.y, deltaX: 0, deltaY: -280 })
  await until(`Number(document.querySelector('${webgl}').dataset.renderCount) > ${Number(state.renderCount)}`)
  await pause(120)
  assert.notEqual(await canvasHash(), image, 'Actual wheel input zooms the scene')
  assert.notEqual((await canvasState()).cameraPosition, state.cameraPosition)
  notes.push({ check: 'Real mouse drag and wheel change WebGL pixels and PerspectiveCamera position; the visible north direction changes with camera rotation',northBefore:initialNorth,northAfter:draggedNorth })

  const presetImages = []
  for (const label of ['区域总览', '查看此处', '沿剖面']) {
    await clickText(controls.preset, label); await pause(160)
    presetImages.push(await canvasHash())
    await checkProjectedLabels()
    assert.equal(await evaluate(`[...document.querySelectorAll('${controls.preset} button')].find(button=>button.textContent.trim()===${JSON.stringify(label)}).getAttribute('aria-pressed')`),'true','The current viewpoint is also available as native pressed state')
    assert.equal((await canvasState()).sectionCut, String(label === '沿剖面'), 'The along-profile view cuts the scene, and other views restore the complete terrain')
  }
  assert.equal(new Set(presetImages).size, 3, 'Purposeful camera presets present three different scene images')
  notes.push({ check: 'Region, selected-place and along-transect viewpoints change actual camera imagery' })

  const beforeButton=await canvasState()
  await openViewOptions()
  await evaluate(`[...document.querySelectorAll('.journey-camera button')].find(button=>button.textContent.trim()==='向左旋转').focus()`); await enter()
  await until(`document.querySelector('${webgl}').dataset.cameraPosition !== ${JSON.stringify(beforeButton.cameraPosition)}`)
  await clickText('.journey-camera','放大'); await pause(120)
  notes.push({check:'Native camera button Enter and zoom buttons provide the same three-dimensional navigation without dragging'})

  const beforeProfile = await canvasState(), beforeProbeImage = await canvasHash(), beforeRangeMarker=await probeMarker()
  await evaluate(`document.querySelector('${controls.profile}').focus()`)
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
  await until(`document.querySelector('${webgl}').dataset.profileT !== ${JSON.stringify(beforeProfile.profileT)}`)
  const current = await profileReadout()
  const profileT = Number((await canvasState()).profileT)
  const start = scene.places[0], end = scene.places[1]
  const expectedHeight = elevationAt(start.longitude + (end.longitude - start.longitude) * profileT, start.latitude + (end.latitude - start.latitude) * profileT)
  assert.ok(current.text.includes(String(Math.round(expectedHeight))), 'Profile readout binds to the same real grid position as the three-dimensional cursor')
  assert.ok(Math.abs(Number(current.elevation) - expectedHeight) < 0.6, 'The current-value data attribute retains metre units')
  assert.notEqual(await canvasHash(), beforeProbeImage, 'Moving the profile selection changes the actual three-dimensional sampling cursor image')
  const rangeMarker=await probeMarker()
  assert.ok(rangeMarker&&!rangeMarker.hidden)
  assert.notEqual(rangeMarker.transform,beforeRangeMarker.transform,'The independently visible 3D cursor moves after a real range key press')
  await evaluate(`document.querySelector('${controls.profile}').scrollIntoView({block:'center'})`)
  await capture('profile-keyboard-cursor')
  notes.push({ check: 'Real range ArrowRight moves the profile selection and three-dimensional sampling cursor; metre readout matches the frozen DEM', profileT, expectedHeight: Math.round(expectedHeight), current })

  const beforeChartImage=await canvasHash()
  const beforeChartMarker=await probeMarker()
  await evaluate(`document.querySelector('.terrain-profile-graph').scrollIntoView({block:'center'})`)
  const graph=await evaluate(`(()=>{const r=document.querySelector('.terrain-profile-graph').getBoundingClientRect();return{left:r.left,width:r.width,y:r.top+r.height*.5}})()`)
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:graph.left+graph.width*.25,y:graph.y,button:'left',buttons:1,clickCount:1})
  await until(`Math.abs(Number(document.querySelector('${webgl}').dataset.profileT)-.25) < .01`)
  const pointerStart=await profileReadout()
  for(const t of [.35,.50,.65,.70])await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:graph.left+graph.width*t,y:graph.y,button:'left',buttons:1})
  await until(`Math.abs(Number(document.querySelector('${webgl}').dataset.profileT)-.70) < .01`)
  const pointerEnd=await profileReadout()
  assert.notEqual(pointerStart.distanceKm,pointerEnd.distanceKm,'Dragging the actual chart updates kilometre readout continuously after pointer-down')
  assert.notEqual(pointerStart.elevation,pointerEnd.elevation,'Dragging the actual chart updates the sampled elevation')
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:graph.left+graph.width*.70,y:graph.y,button:'left',buttons:0,clickCount:1})
  const afterRelease=await canvasState()
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:graph.left+graph.width*.15,y:graph.y,button:'none',buttons:0})
  await pause(100)
  assert.equal((await canvasState()).profileT,afterRelease.profileT,'Pointer movement after release does not keep dragging the profile')
  assert.notEqual(await canvasHash(),beforeChartImage,'The actual chart drag also changes the three-dimensional sampling cursor pixels')
  const chartMarker=await probeMarker()
  assert.ok(chartMarker&&!chartMarker.hidden)
  assert.notEqual(chartMarker.transform,beforeChartMarker.transform,'The independent 3D cursor moves with the actual chart drag')
  assert.equal(chartMarker.profileT,afterRelease.profileT)
  notes.push({check:'Actual chart pointer-down and captured drag update the profile and real 3D cursor; pointer-up ends selection tracking',from:pointerStart,to:pointerEnd,profileT:afterRelease.profileT,marker:chartMarker})

  let peak={t:0,elevation:-Infinity}
  for(let i=0;i<=100;i++){const t=i/100,elevation=elevationAt(start.longitude+(end.longitude-start.longitude)*t,start.latitude+(end.latitude-start.latitude)*t);if(elevation>peak.elevation)peak={t,elevation}}
  await evaluate(`document.querySelector('.terrain-profile-peak').focus()`);await enter()
  await until(`Number(document.querySelector('${webgl}').dataset.profileT) === ${peak.t} && document.querySelector('${webgl}').dataset.sectionCut === 'true'`)
  await canvasPoint();await capture('section-cut-peak-1440')
  await evaluate(`document.querySelector('.terrain-view-options summary').focus()`);await enter()
  await until(`!document.querySelector('.terrain-view-options').open`)
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1200,deviceScaleFactor:1,mobile:false})
  await evaluate(`document.querySelector('#terrain-explorer').scrollIntoView({block:'center'})`);await pause(160)
  await evaluate(`document.activeElement?.blur()`)
  const explorerClip=await evaluate(`(()=>{const r=document.querySelector('#terrain-explorer').getBoundingClientRect();return{x:r.left,y:r.top,width:r.width,height:r.height,scale:1}})()`)
  assert.ok(explorerClip.y>=0&&explorerClip.y+explorerClip.height<=1200,'The paired desktop artifact captures the entire explorer without cutting away its profile')
  const explorerImage=await send('Page.captureScreenshot',{format:'png',clip:explorerClip})
  await writeFile(resolve(evidence,'terrain-profile-pair-1440.png'),Buffer.from(explorerImage.data,'base64'));screenshots.push('terrain-profile-pair-1440.png')
  notes.push({check:'A single actual desktop image retains the complete 3D cut section, geographic profile, selected high point, true units and source caption',viewport:{width:1440,height:1200},clip:explorerClip,profileT:peak.t})
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false})
  await openViewOptions()
  notes.push({check:'The sampled-high-point action uses real Enter to locate the DEM maximum on the transect and expose the corresponding three-dimensional cut section',peak:{t:peak.t,elevation:Math.round(peak.elevation)}})

  const originalLabel = await evaluate(`document.querySelector('.terrain-webgl-label[data-place-id="ciping"]').textContent`)
  const originalProfile = await profileReadout(), originalScaleImage = await canvasHash()
  const exaggerationLabels = await evaluate(`[...document.querySelectorAll('${controls.exaggeration} button')].map(button=>button.textContent.trim())`)
  assert.equal(exaggerationLabels.length, 2)
  await clickText(controls.exaggeration, exaggerationLabels[1]); await until(`document.querySelector('${webgl}').dataset.exaggeration === '2'`)
  assert.ok(await evaluate(`document.querySelector('#event-journey').textContent.includes('2倍')`), 'Vertical magnification is explicitly stated')
  assert.ok(await evaluate(`document.querySelector('.terrain-scale-state').getClientRects().length && document.querySelector('.terrain-scale-state').textContent.includes('2倍')`),'The 2x indicator remains visible outside the optional controls')
  assert.equal(await evaluate(`document.querySelector('.terrain-webgl-label[data-place-id="ciping"]').textContent`), originalLabel, 'Vertical display magnification does not double the stated real height')
  assert.deepEqual(await profileReadout(),originalProfile,'Vertical display magnification leaves the actual profile elevation and distance unchanged')
  assert.notEqual(await canvasHash(),originalScaleImage,'The explicit 2x setting changes actual three-dimensional pixels')
  await capture('section-cut-2x-1440')
  await clickText(controls.exaggeration, exaggerationLabels[0]); await until(`document.querySelector('${webgl}').dataset.exaggeration === '1'`)
  assert.deepEqual(await profileReadout(),originalProfile,'Returning to the original scale preserves the actual profile elevation and distance')
  notes.push({ check: 'Explicit 1x/2x display magnification changes WebGL pixels while real metre elevations and kilometre profile distances stay unchanged',profile:originalProfile })

  const beforeMapProfile=await profileReadout()
  const mapPlace=(await canvasState()).activePlace==='longshi'?'ciping':'longshi'
  await clickText('.journey-modes','平面地图')
  await until(`document.querySelector('.journey-canvas')?.dataset.rendered`)
  await clickSelector(`.journey-place-button[data-place-id="${mapPlace}"]`)
  await until(`document.querySelector('#journey-place-detail').dataset.activePlace === '${mapPlace}'`)
  assert.deepEqual(await profileReadout(),beforeMapProfile,'Map and terrain keep one geographic profile selection')
  await clickText('.journey-modes','三维地形');await rendered()
  assert.equal((await canvasState()).activePlace,mapPlace,'A different place selected on the real map remains selected in 3D')
  notes.push({check:'Selecting a place in the two-dimensional map and returning to terrain preserves the common place and geographic-profile state'})

  await clickSelector('.journey-place-button[data-place-id="longshi"]')
  await until(`document.querySelector('${webgl}').dataset.activePlace === 'longshi'`)
  const beforeArchive = await canvasState()
  await clickSelector('.journey-person-links a')
  await ready('/people/' + scene.places[0].personIds[0] + '/')
  const archiveHistory = await send('Page.getNavigationHistory')
  const previousEvent = archiveHistory.entries[archiveHistory.currentIndex - 1]
  assert.ok(previousEvent && new URL(previousEvent.url).pathname === '/topics/atlas/' && new URL(previousEvent.url).searchParams.get('view') === 'event', 'The browser history retains the event reader')
  await send('Page.navigateToHistoryEntry', { entryId: previousEvent.id }); await ready('/topics/atlas/'); await rendered()
  const afterArchive = await canvasState()
  for (const key of ['activePlace', 'profileT', 'preset', 'exaggeration']) assert.equal(afterArchive[key], beforeArchive[key], `Archive return preserves ${key}`)
  notes.push({ check: 'A real archive visit and browser-history return preserve the three-dimensional event, selected place, profile selection and display magnification', before: beforeArchive, after: afterArchive })

  const requests = terrainRequests.length
  const engineRequests = threeRequests().length
  const saved = await canvasState()
  await clickSelector('#atlas-tab-year'); await pause(180)
  const hiddenBefore = await canvasState(); await pause(500)
  const hiddenAfter = await canvasState()
  assert.ok(!hiddenBefore || !hiddenAfter || Number(hiddenAfter.renderCount) - Number(hiddenBefore.renderCount) <= 1, 'The hidden three-dimensional view does not render continuously')
  await show3D()
  assert.equal(terrainRequests.length, requests, 'Changing reader panels reuses the successful terrain data')
  assert.equal(threeRequests().length, engineRequests, 'Switching panels reuses the already imported three-dimensional engine')
  assert.equal((await canvasState()).activePlace, saved.activePlace)
  assert.equal((await canvasState()).exaggeration, saved.exaggeration)
  for (let cycle = 0; cycle < 3; cycle++) { await clickText('.journey-modes', '平面地图'); await clickText('.journey-modes', '三维地形'); await rendered() }
  assert.equal(await evaluate(`document.querySelectorAll('${webgl}').length`), 1, 'Repeated map/3D switching leaves exactly one current renderer canvas')
  notes.push({ check: 'Hidden rendering stops, cached data and selected-place state survive panel changes; repeated view switches do not accumulate renderer canvases' })

  await clickSelector('.atlas-topic-link');await ready('/topics/marshals/')
  assert.ok(await evaluate(`document.querySelector('.topics-main.topic-reader')?.getClientRects().length > 0`),'The actual topic reader is present after article navigation')
  assert.equal(await evaluate(`document.querySelector('.topics-main.topic-reader').querySelectorAll('#shared-year,#event-journey').length`),0,'The article never embeds exploration controls; retained Taro pages are outside its container')
  await clickSelector('.header-nav a[href="/topics/atlas/"]');await ready('/topics/atlas/')
  for(const [hash,panel] of [['shared-year','year'],['event-journey','event']]){
    await send('Page.navigate',{url:origin+'/topics/marshals/#'+hash})
    await ready('/topics/atlas/')
    assert.ok(await evaluate(`!document.querySelector('#atlas-panel-${panel}').hidden`),'Legacy topic hash migrates to the correct independent panel')
  }
  notes.push({check:'The actual topic has a lightweight atlas link, global return works, and both legacy exploration hashes migrate to the independent panels'})

  // Initialization failure: actual WebGL context creation is refused in this
  // isolated page, while Canvas 2D and the native reading controls remain usable.
  const unavailableScript = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(kind,...args){return String(kind).includes('webgl')?null:get.call(this,kind,...args)}})()` })
  await navigate('/topics/atlas/?view=event')
  const threeLabel = await evaluate(`[...document.querySelectorAll('.journey-modes button')].find(button=>button.textContent.includes('三维')||button.textContent.includes('3D'))?.textContent.trim()`)
  await clickText('.journey-modes', threeLabel)
  await until(`[...document.querySelectorAll('#event-journey [role="status"]')].some(node=>node.textContent.includes('三维')||node.textContent.includes('3D'))`)
  assert.ok(await evaluate(`document.querySelector('#journey-place-detail .journey-prose').textContent.length > 0 && Boolean(document.querySelector('.terrain-profile')) && document.querySelectorAll('.journey-attribution a').length >= 2 && document.querySelectorAll('#journey-place-detail .journey-sources a').length > 0`), 'The profile, historical prose and sources remain available without WebGL')
  await until(`Boolean(document.querySelector('.journey-canvas')?.dataset.rendered)`)
  const fallbackProfile=await profileReadout()
  await evaluate(`document.querySelector('${controls.profile}').focus()`)
  for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39})
  await until(`document.querySelector('${controls.current}').dataset.elevation !== ${JSON.stringify(fallbackProfile.elevation)}`)
  assert.notEqual((await profileReadout()).elevation,fallbackProfile.elevation,'The geographic profile stays interactive without WebGL')
  await capture('webgl-unavailable-fallback')
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: unavailableScript.identifier })
  notes.push({ check: 'Actual WebGL initialization failure preserves the profile, native place choices and historical reading, with a readable fallback state' })

  await navigate('/topics/atlas/?view=event'); await show3D()
  const lost = await evaluate(`(()=>{const c=document.querySelector('${webgl}'),gl=c.getContext('webgl2')||c.getContext('webgl'),extension=gl.getExtension('WEBGL_lose_context');if(!extension)return false;extension.loseContext();return true})()`)
  assert.equal(lost, true, 'The test environment exposes the standard context-loss extension')
  await until(`[...document.querySelectorAll('#event-journey [role="status"]')].some(node=>node.textContent.includes('三维')||node.textContent.includes('3D'))`)
  assert.ok(await evaluate(`document.querySelector('#journey-place-detail .journey-prose').textContent.length > 0 && Boolean(document.querySelector('.terrain-profile'))`))
  await until(`Boolean(document.querySelector('.journey-canvas')?.dataset.rendered)`)
  await clickText('.terrain-unavailable','重试三维');await rendered()
  notes.push({ check: 'The standard WEBGL_lose_context extension causes real context loss and a usable two-dimensional/profile/text fallback; the visible retry creates a working fresh WebGL context' })

  failTerrain = true
  await navigate('/topics/atlas/?view=event')
  await until(`document.querySelector('.journey-error')?.textContent.includes('重新载入地形')`)
  assert.ok(await evaluate(`document.querySelector('#journey-place-detail .journey-prose').textContent.length > 0`))
  failTerrain = false; await clickText('.journey-error', '重新载入地形')
  await until(`Boolean(document.querySelector('.journey-canvas')?.dataset.rendered || document.querySelector('${webgl}')?.dataset.rendered)`)
  notes.push({ check: 'Actual HTTP503 preserves historical reading, and restoring the local terrain service permits retry' })

  assert.deepEqual(exceptions, [], 'No uncaught page exceptions')
  const report = { status: 'passed', checkedAt: new Date().toISOString(), sourceHashes, browser: await send('Browser.getVersion'), chromeArgs: chromeArgs.filter(argument => !argument.startsWith('--user-data-dir')), gpu, method: 'Isolated headless desktop Chrome; actual WebGL pixels via browser screenshots, PerspectiveCamera state, real mouse/keyboard input, Network requests, context creation/loss and HTTP-failure injection. SwiftShader may provide software rendering. Not a visible-browser, physical GPU performance, touch/mobile/WeChat device, historical-certification or reader-study test.', notes, screenshots, terrainRequests, threeEngineRequests:threeRequests(), exceptions, consoleMessages,serverErrors }
  await writeFile(resolve(evidence, 'browser.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(`Interactive terrain regression passed: ${notes.length} observations and ${screenshots.length} screenshots; ${evidence}`)
  }
} catch(error) {
  await mkdir(evidence,{recursive:true})
  await writeFile(resolve(evidence,'failure-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json'),JSON.stringify({status:'failed',checkedAt:new Date().toISOString(),error:error.stack||String(error),notes,screenshots,exceptions,consoleMessages,serverErrors,sourceHashes},null,2)+'\n')
  throw error
} finally {
  socket?.close()
  if (chrome && chrome.exitCode === null) {
    chrome.kill('SIGTERM')
    await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), pause(3000)])
    if (chrome.exitCode === null) chrome.kill('SIGKILL')
  }
  if (server) await new Promise(resolve => server.close(resolve))
  await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
}
