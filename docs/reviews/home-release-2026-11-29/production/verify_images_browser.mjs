/** Isolated headless desktop Chrome QA. Never operates on the user's tabs. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, writeFile, mkdir, stat, rm } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const output = resolve(root, 'dist/h5'), evidence = resolve(root, process.env.SHANHE_HOME_REVIEW || 'docs/reviews/home-release-2026-11-29/production/home')
let origin
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const directory = await mkdtemp(resolve(tmpdir(), 'shanhe-home-chrome-'))
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' }
let server, chrome, socket
const notes = [], exceptions = []
try {
  server = createServer(async (request, response) => {
    try {
      let path = resolve(output, '.' + decodeURIComponent(new URL(request.url, origin).pathname))
      assert.ok(path === output || path.startsWith(output + sep))
      if ((await stat(path)).isDirectory()) path = resolve(path, 'index.html')
      response.setHeader('Content-Type', mime[extname(path)] || 'application/octet-stream')
      response.end(await readFile(path))
    } catch { response.writeHead(404); response.end('Not found') }
  })
  await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes) })
  origin = 'https://shanhe.binnwu.top'
  const binary = process.env.SHANHE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  chrome = spawn(binary, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${directory}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' })
  chrome.once('error', error => exceptions.push(error.message))
  let port
  for (let attempt = 0; attempt < 120; attempt++) {
    const active = await readFile(resolve(directory, 'DevToolsActivePort'), 'utf8').catch(() => '')
    if (active) { port = active.split('\n')[0]; break }
    if (chrome.exitCode !== null) throw Error(`Chrome已退出：${chrome.exitCode}`)
    await pause(250)
  }
  assert.ok(port, 'Chrome调试入口未就绪')
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json()
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((yes, no) => { socket.addEventListener('open', yes, { once: true }); socket.addEventListener('error', no, { once: true }) })
  let sequence = 0
  const requests = new Map()
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id) { const pending = requests.get(message.id); if (!pending) return; requests.delete(message.id); clearTimeout(pending.timer); message.error ? pending.no(Error(JSON.stringify(message.error))) : pending.yes(message.result) }
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text)
  })
  const send = (method, params = {}) => new Promise((yes, no) => {
    const id = ++sequence
    const timer = setTimeout(() => { requests.delete(id); no(Error(`CDP timeout: ${method}`)) }, 20000)
    requests.set(id, { yes, no, timer }); socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  const until = async expression => {
    for (let attempt = 0; attempt < 120; attempt++) { if (await evaluate(expression)) return; await pause(100) }
    throw Error(`页面条件未满足：${expression}`)
  }
  const ready = (path, key = path) => until(`location.pathname === ${JSON.stringify(path)} && document.documentElement.dataset.routeReady === ${JSON.stringify(key)} && !document.getElementById('prerender')`)
  const navigate = async path => { await send('Page.navigate', { url: origin + path }); await ready(new URL(path, origin).pathname); await evaluate('document.fonts.ready.then(()=>true)');if(path==='/')await until(`document.querySelector('.portrait-wall')?.dataset.state!=='loading'`) }
  const click = text => evaluate(`(()=>{const target=[...document.querySelectorAll('a,button')].find(element=>element.getClientRects().length&&element.textContent.trim()===${JSON.stringify(text)});if(!target)throw Error('找不到控件：'+${JSON.stringify(text)});target.click();return true})()`)
  const pointerClick = async selector => {
    const point = await evaluate(`(()=>{const target=document.querySelector(${JSON.stringify(selector)}),rect=target.getBoundingClientRect();const x=rect.left+rect.width/2,y=rect.top+rect.height/2;return {x,y,reachable:target.contains(document.elementFromPoint(x,y))}})()`)
    assert.ok(point.reachable, `控件必须能从屏幕上直接点中：${selector}`)
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y})
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 })
    }
  }
  await send('Page.enable'); await send('Runtime.enable')
  await mkdir(evidence, { recursive: true })
  const snapshot=()=>evaluate(`(()=>{const v=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();return [...document.querySelectorAll('.portrait-wall-photo')].filter(i=>{const r=i.getBoundingClientRect();return r.bottom>v.top&&r.top<v.bottom&&r.right>v.left&&r.left<v.right}).map(i=>({name:i.alt,complete:i.complete,width:i.naturalWidth,source:i.currentSrc}))})()`)
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false})
  await navigate('/')
  const start=Date.now(),initial=await snapshot()
  await until(`(()=>{const v=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();return [...document.querySelectorAll('.portrait-wall-photo')].filter(i=>{const r=i.getBoundingClientRect();return r.bottom>v.top&&r.top<v.bottom&&r.right>v.left&&r.left<v.right}).every(i=>i.complete&&i.naturalWidth>0&&!i.alt.includes('暂未加载'))})()`)
  const readyMs=Date.now()-start
  await evaluate(`document.querySelector('.portrait-wall-mode').click()`)
  await until(`document.querySelector('.portrait-wall').dataset.state==='static'`)
  const ids=await evaluate(`[...document.querySelectorAll('[data-copy="false"] a')].map(a=>a.dataset.personId)`)
  for(const id of ids){
    await evaluate(`document.querySelector('[data-copy="false"] a[data-person-id="${id}"]').scrollIntoView({block:'nearest'})`)
    await until(`(()=>{const i=document.querySelector('[data-copy="false"] a[data-person-id="${id}"] img');return i.complete&&i.naturalWidth>0&&!i.alt.includes('暂未加载')})()`)
  }
  const fonts=await evaluate(`[...document.fonts].map(f=>({family:f.family,status:f.status}))`)
  assert.ok(fonts.some(f=>f.family.includes('Shanhe')&&f.status==='loaded'))
  await evaluate(`document.querySelector('.portrait-wall-toggle').click();document.querySelector('.home-flow-hero').scrollIntoView({block:'start'})`)
  await until(`document.querySelector('.portrait-wall').dataset.state==='moving'`)
  const save=async name=>writeFile(resolve(evidence,name),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'))
  await pause(250);await save('home-loaded-1440.png')
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  await evaluate(`document.querySelector('.site-header').scrollIntoView({block:'start'})`)
  await until(`document.querySelectorAll('.portrait-wall-column').length===3`)
  await pause(300);await save('home-loaded-390.png')
  assert.deepEqual(exceptions,[])
  const report={status:'passed',origin,initialVisible:initial.length,initialPending:initial.filter(i=>!i.complete||!i.width),visibleReadyAfterMs:readyMs,verifiedCanonicalImages:ids.length,fonts,exceptions,method:'Isolated desktop headless Chrome on production HTTPS; waited for visible images, scrolled all 30 original links to trigger lazy loading, confirmed decoded naturalWidth without fallback and actual font load, then captured loaded views. This is not a cold-network performance benchmark or mobile hardware test.'}
  await writeFile(resolve(evidence,'images-browser.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify(report))
} finally {
  socket?.close()
  if(chrome&&chrome.exitCode===null){chrome.kill('SIGTERM');await Promise.race([new Promise(resolve=>chrome.once('exit',resolve)),pause(3000)]);if(chrome.exitCode===null)chrome.kill('SIGKILL')}
  if(server)await new Promise(resolve=>server.close(resolve))
  await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:300})
}
