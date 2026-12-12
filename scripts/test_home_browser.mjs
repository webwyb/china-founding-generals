/** Isolated headless desktop Chrome QA. Never operates on the user's tabs. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, writeFile, mkdir, stat, rm } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = resolve(root, 'dist/h5'), evidence = resolve(root, process.env.SHANHE_HOME_REVIEW || '.cache/museum-review/home')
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
  origin = process.env.SHANHE_HOME_ORIGIN || 'http://127.0.0.1:' + server.address().port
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
  const wallState = () => evaluate(`document.querySelector('.portrait-wall').dataset.state`)
  const transform = () => evaluate(`[...document.querySelectorAll('.portrait-wall-track')].map(e=>getComputedStyle(e).transform)`)
  // The compositor may finish a pending frame after the DOM has switched to paused.
  const pausedTransform = async () => {
    await until(`[...document.querySelectorAll('.portrait-wall-track')].every(track => {
      const animation = track.getAnimations()[0]
      return animation?.playState === 'paused' && !animation.pending
    })`)
    return transform()
  }
  const mouseAway = () => send('Input.dispatchMouseEvent', { type:'mouseMoved', x:5, y:5 })
  const key = async (value, code=value, number) => {
    for (const type of ['keyDown', 'keyUp']) {
      const text = value === 'Enter' && type === 'keyDown' ? '\r' : undefined
      await send('Input.dispatchKeyEvent', {type, key:value, code, windowsVirtualKeyCode:number, text, unmodifiedText:text})
    }
  }
  const screenshot = async name => writeFile(resolve(evidence,name),Buffer.from((await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'))
  for(const width of [320,390,768,1440]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
    await mouseAway();await navigate('/')
    await until(`document.querySelector('.portrait-wall').dataset.state==='moving'`)
    const layout=await evaluate(`(()=>{const w=document.querySelector('.portrait-wall'),v=document.querySelector('.portrait-wall-viewport');return {width:innerWidth,body:document.body.scrollWidth,scroll:document.scrollingElement.scrollWidth,h1:document.querySelectorAll('h1').length,columns:document.querySelectorAll('.portrait-wall-column').length,unique:new Set([...w.querySelectorAll('a')].map(a=>a.pathname)).size,canonical:w.querySelectorAll('[data-copy="false"] a').length,clones:[...w.querySelectorAll('[data-copy="true"] a')].every(a=>a.tabIndex===-1),images:[...w.querySelectorAll('img')].every(i=>getComputedStyle(i).objectFit==='contain'),topics:document.querySelectorAll('.home-reading .topic-link').length,origins:document.querySelectorAll('.home-origin-link').length,height:v.clientHeight,cta:document.querySelector('.home-flow-enter').getBoundingClientRect().bottom}})()`)
    assert.ok(layout.body<=width+1&&layout.scroll<=width+1,JSON.stringify(layout))
    assert.equal(layout.h1,1);assert.equal(layout.columns,width<=760?3:width<=1100?4:6)
    assert.equal(layout.unique,30);assert.equal(layout.canonical,30);assert.ok(layout.clones&&layout.images)
    assert.equal(layout.topics,2);assert.equal(layout.origins,6)
    if(width<=760) {assert.ok(layout.height>=300&&layout.height<=380);assert.ok(layout.cta<550);assert.ok(await evaluate(`getComputedStyle(document.querySelector('.home-flow-selected')).display==='none'`))}
    if(width===768)assert.ok(await evaluate(`document.querySelector('.portrait-wall-frame').getBoundingClientRect().width>=80`))
    if(width<=1100)assert.ok(await evaluate(`[...document.querySelectorAll('.portrait-wall-rank')].every(r=>getComputedStyle(r).display!=='none')`))
    const speeds=await evaluate(`[...document.querySelectorAll('.portrait-wall-track')].map(t=>t.querySelector('[data-copy="false"]').getBoundingClientRect().height/parseFloat(getComputedStyle(t).animationDuration))`)
    assert.ok(speeds.every(v=>Math.abs(v-8)<.05),JSON.stringify({width,speeds}))
    notes.push({check:'各列按实际尺寸保持每秒8px，不随列数和屏幕宽度加速',width,speeds})
    // Sample after Chrome has actually presented the first frame, even on a cold start.
    await until(`!document.hidden && [...document.querySelectorAll('.portrait-wall-track')].every(track => {
      const animation = track.getAnimations()[0]
      return animation?.playState === 'running' && animation.currentTime > 0
    })`)
    const before=await transform();await pause(450);const after=await transform()
    assert.notDeepEqual(before,after,'实际动画必须发生位移')
    const y=value=>Number(value.split(',')[5]?.replace(')','').trim())
    assert.ok(y(after[0])<y(before[0])&&y(after[1])>y(before[1]),'相邻列应反向移动')
    notes.push({check:'响应式真实页面，30位肖像等比显示、两专题与六地域入口，实际交错动画',layout})
    if(width===390||width===768||width===1440) await screenshot(`home-${width}.png`)
  }

  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  await navigate('/');await mouseAway()
  const compact=await evaluate(`({wallBottom:document.querySelector('.portrait-wall').getBoundingClientRect().bottom,storyTop:document.querySelector('.home-story').getBoundingClientRect().top,control:document.querySelector('.portrait-wall-toggle').getBoundingClientRect().bottom})`)
  assert.ok(compact.control<500&&compact.wallBottom<=844,JSON.stringify(compact))
  await screenshot('home-390-short.png')
  notes.push({check:'844px高手机尺寸：人物墙和控制完整可见，默认人物摘要不重复出现，保持单击进入档案',compact})
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await navigate('/');await mouseAway()

  await pointerClick('.portrait-wall-toggle')
  await until(`document.querySelector('.portrait-wall').dataset.state==='manual'`)
  const paused=await pausedTransform();await pause(450);assert.deepEqual(await transform(),paused)
  assert.equal(await evaluate(`document.querySelector('.portrait-wall-toggle').getAttribute('aria-pressed')`),'true')
  const control=await evaluate(`(()=>{const r=document.querySelector('.portrait-wall-toggle').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,width:r.width,height:r.height}})()`)
  assert.ok(control.width>=44&&control.height>=44)
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:control.x,y:control.y})
  await pointerClick('.portrait-wall-toggle')
  await until(`document.querySelector('.portrait-wall').dataset.state==='moving'`)
  assert.equal(await evaluate(`document.querySelector('.portrait-wall-toggle').getAttribute('aria-pressed')`),'false')
  const resumed=await transform();await pause(300);assert.notDeepEqual(await transform(),resumed,'指针停在继续按钮上时也应真正恢复')
  notes.push({check:'真实鼠标点击暂停与恢复，指针仍在44px控制按钮上时实际位移恢复，状态与图标一致',control})
  await mouseAway()

  const hoverTarget=await evaluate(`(()=>{const v=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();const a=[...document.querySelectorAll('.portrait-wall-person')].find(a=>{const r=a.getBoundingClientRect();return r.top>=v.top+8&&r.bottom<=v.bottom-8});const r=a.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,path:a.pathname,name:a.querySelector('.portrait-wall-name').textContent,top:document.querySelector('.home-flow-selected').getBoundingClientRect().top}})()`)
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:hoverTarget.x,y:hoverTarget.y})
  await until(`document.querySelector('.portrait-wall').dataset.state==='hover'`)
  assert.equal(await evaluate(`document.querySelector('.home-selected-name').textContent`),hoverTarget.name)
  assert.equal(await evaluate(`document.querySelector('.portrait-wall-scope strong').textContent`),hoverTarget.name)
  assert.ok(await evaluate(`document.querySelectorAll('.portrait-wall-person[data-pointed="true"]').length===2`))
  await screenshot('home-hover-1440.png')
  assert.equal(await evaluate(`document.querySelector('.home-flow-selected').getBoundingClientRect().top`),hoverTarget.top)
  const hoverPaused=await pausedTransform();await pause(400);assert.deepEqual(await transform(),hoverPaused)
  for(const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,x:hoverTarget.x,y:hoverTarget.y,button:'left',clickCount:1})
  await ready(hoverTarget.path)
  assert.ok(await evaluate(`document.querySelector('.person-name').textContent.includes(${JSON.stringify(hoverTarget.name)})`))
  notes.push({check:'真实鼠标悬停暂停、更新简介且不挤动布局，屏幕坐标点击正确进入人物档案',hoverTarget})

  await mouseAway();await navigate('/')
  await until(`document.querySelector('.portrait-wall').dataset.state==='moving'`)
  // Keyboard order follows the two reading routes and both landscape controls.
  await evaluate(`document.querySelector('.home-flow-enter').focus()`)
  for (const selector of ['.home-marshals', '.scroll-turn:first-of-type', '.scroll-turn:last-of-type']) {
    await key('Tab','Tab',9)
    assert.ok(await evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`), selector)
  }
  await key('Enter','Enter',13)
  await until(`document.querySelector('.museum-place').textContent.includes('黄山') && document.querySelector('.museum-panorama img').alt.includes('黄山')`)
  notes.push({check:'键盘从名录、十位元帅专题进入翻画，按回车切换到黄山，图注与画面一致'})
  await key('Tab','Tab',9)
  assert.equal(await evaluate(`document.activeElement.className`),'portrait-wall-toggle')
  await key('Tab','Tab',9)
  assert.equal(await evaluate(`document.activeElement.className`),'portrait-wall-mode')
  await key('Tab','Tab',9)
  await until(`document.querySelector('.portrait-wall').dataset.state==='keyboard'`)
  const focus=await evaluate(`(()=>{const a=document.activeElement,r=a.getBoundingClientRect(),v=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();return {class:a.className,top:r.top,bottom:r.bottom,vtop:v.top,vbottom:v.bottom,static:document.querySelector('.portrait-wall').dataset.static}})()`)
  assert.ok(focus.class.includes('portrait-wall-person'));assert.equal(focus.static,'true')
  assert.ok(focus.top>=focus.vtop-1&&focus.bottom<=focus.vbottom+1,JSON.stringify(focus))
  for(let i=0;i<29;i++)await key('Tab','Tab',9)
  const lastFocus=await evaluate(`(()=>{const a=document.activeElement,r=a.getBoundingClientRect(),v=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();return {name:a.querySelector('.portrait-wall-name')?.textContent,copy:a.closest('[data-copy]')?.dataset.copy,top:r.top,bottom:r.bottom,vtop:v.top,vbottom:v.bottom}})()`)
  assert.equal(lastFocus.copy,'false');assert.ok(lastFocus.name)
  assert.ok(lastFocus.top>=lastFocus.vtop-1&&lastFocus.bottom<=lastFocus.vbottom+1,JSON.stringify(lastFocus))
  await screenshot('home-keyboard-1440.png')
  await key('Tab','Tab',9)
  assert.ok(await evaluate(`!document.activeElement.closest('.portrait-wall-viewport')`))
  await until(`document.querySelector('.portrait-wall').dataset.static==='false' && document.querySelector('.portrait-wall-viewport').scrollTop===0`)
  notes.push({check:'真实Tab进入静态墙，30个原始链接均可依次阅读，重复链接不进Tab顺序，末项自动滚入视野',focus,lastFocus})

  await navigate('/');await mouseAway()
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  await until(`document.querySelector('.portrait-wall').dataset.state==='reduced'`)
  assert.ok(await evaluate(`!document.querySelector('.portrait-wall-toggle') && !!document.querySelector('.portrait-wall-system')`))
  assert.ok(await evaluate(`[...document.querySelectorAll('.portrait-wall-track')].every(e=>getComputedStyle(e).animationName==='none')`))
  assert.ok(await evaluate(`[...document.querySelectorAll('[data-copy="true"]')].every(e=>getComputedStyle(e).display==='none')`))
  const reducedStart=await transform();await pause(400);assert.deepEqual(await transform(),reducedStart)
  await screenshot('home-reduced-motion-1440.png')
  notes.push({check:'模拟系统减少动态效果：实时切换静态、重复组隐藏、按钮明确标示，肖像可滚动阅读'})
  await send('Emulation.setEmulatedMedia',{features:[]})
  await until(`document.querySelector('.portrait-wall').dataset.state==='moving'`)
  await evaluate(`document.querySelector('.home-origins').scrollIntoView()`)
  await until(`document.querySelector('.portrait-wall').dataset.state==='offscreen'`)
  await pause(100);const offscreen=await transform();await pause(400);assert.deepEqual(await transform(),offscreen)
  await evaluate(`document.querySelector('.home-flow-hero').scrollIntoView({block:'start'})`)
  await until(`document.querySelector('.portrait-wall').dataset.state==='moving'`)
  notes.push({check:'实际滚动离开人物墙暂停，回到首屏恢复，页面可以正常滚动'})

  const background = await send('Target.createTarget',{url:'about:blank'})
  await send('Target.activateTarget',{targetId:background.targetId})
  await until(`document.hidden && document.querySelector('.portrait-wall').dataset.state==='hidden'`)
  await pause(100);const backgroundPaused=await transform();await pause(350);assert.deepEqual(await transform(),backgroundPaused)
  await send('Target.closeTarget',{targetId:background.targetId})
  await send('Target.activateTarget',{targetId:target.id})
  await until(`!document.hidden && document.querySelector('.portrait-wall').dataset.state==='moving'`)
  notes.push({check:'切换隔离Chrome的实际标签页：后台停止位移，返回恢复'})


  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  await navigate('/');await mouseAway()
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1})
  const touchScrollStart=await evaluate(`document.querySelector('.home-front').getBoundingClientRect().top`)
  const touch=await evaluate(`(()=>{const r=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+30}})()`)
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:touch.x,y:touch.y}]})
  for(let step=1;step<=5;step++){await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:touch.x,y:touch.y-step*22}]});await pause(25)}
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await until(`document.querySelector('.portrait-wall').dataset.state==='manual'`)
  await pause(100);const touchPaused=await transform();await pause(350);assert.deepEqual(await transform(),touchPaused)
  assert.ok((await evaluate(`document.querySelector('.home-front').getBoundingClientRect().top`))<touchScrollStart-20,'触点滑动后页面应有真实滚动')
  notes.push({check:'Chrome触点滑动后页面实际滚动且人物墙保持暂停；不代表真机触摸验证'})
  await send('Emulation.setTouchEmulationEnabled',{enabled:false})

  for(const [selector,path] of [['.home-flow-enter','/generals/'],['.home-marshals','/topics/marshals/'],['.home-story-copy .text-link','/people/lizhen/'],['.home-reading .topic-link','/topics/marshals/'],['.home-flow-atlas','/topics/atlas/']]) {
    await navigate('/');await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);await ready(path)
    notes.push({check:'首页入口实际导航可达',selector,path})
  }
  await navigate('/')
  const province=await evaluate(`document.querySelector('.home-origin-link').getAttribute('href')`)
  await evaluate(`document.querySelector('.home-origin-link').click()`)
  await ready('/generals/')
  const region=new URL(province,origin).searchParams.get('province')
  await until(`document.querySelector('#province-filter [aria-pressed="true"]').textContent.includes(${JSON.stringify(region)}) && document.querySelector('.results-heading').textContent.includes(${JSON.stringify(region)})`)
  notes.push({check:'家乡入口实际进入对应地域筛选，结果标题与所选地域一致',province})

  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await navigate('/');await mouseAway()
  await pointerClick('.portrait-wall-mode')
  await until(`document.querySelector('.portrait-wall').dataset.state==='static'`)
  assert.equal(await evaluate(`document.querySelector('.portrait-wall-mode').getAttribute('aria-pressed')`),'true')
  assert.ok(await evaluate(`[...document.querySelectorAll('.portrait-wall-track')].every(t=>getComputedStyle(t).animationName==='none')`))
  const wheelPoint=await evaluate(`(()=>{const r=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`)
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...wheelPoint})
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',...wheelPoint,deltaX:0,deltaY:1800})
  await until(`document.querySelector('.portrait-wall-viewport').scrollTop>100`)
  await pause(200)
  const staticLast=await evaluate(`(()=>{const a=[...document.querySelectorAll('[data-copy="false"] a')].at(-1),r=a.getBoundingClientRect(),v=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();return {top:r.top,bottom:r.bottom,vtop:v.top,vbottom:v.bottom,name:a.querySelector('.portrait-wall-name').textContent,scroll:document.querySelector('.portrait-wall-viewport').scrollTop}})()`)
  assert.ok(staticLast.top>=staticLast.vtop-1&&staticLast.bottom<=staticLast.vbottom+1,JSON.stringify(staticLast))
  await screenshot('home-static-1440.png')
  await pointerClick('.portrait-wall-toggle')
  await until(`document.querySelector('.portrait-wall').dataset.state==='moving'&&document.querySelector('.portrait-wall-viewport').scrollTop===0`)
  assert.equal(await evaluate(`document.querySelector('.portrait-wall-mode').getAttribute('aria-pressed')`),'false')
  notes.push({check:'主动静态浏览，真实滚轮可读到末位；点击继续恢复流动并重置墙内滚动',staticLast})

  await evaluate(`document.querySelector('.scroll-turn:last-of-type').focus()`)
  for(let step=0;step<3;step++)await key('Tab','Tab',9)
  await until(`document.querySelector('.portrait-wall').dataset.state==='keyboard'`)
  const focusedId=await evaluate(`(()=>{const a=document.querySelector('.portrait-wall-column:last-child [data-copy="false"] a:nth-child(3)');a.focus();return a.dataset.personId})()`)
  for(const width of [768,390]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
    await until(`(()=>{const a=document.activeElement,r=a.getBoundingClientRect(),v=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();return a.dataset.personId===${JSON.stringify(focusedId)}&&document.querySelector('.portrait-wall').dataset.state==='keyboard'&&r.top>=v.top-1&&r.bottom<=v.bottom+1})()`)
    const focusBox=await evaluate(`(()=>{const r=document.activeElement.getBoundingClientRect(),v=document.querySelector('.portrait-wall-viewport').getBoundingClientRect();return {top:r.top,bottom:r.bottom,vtop:v.top,vbottom:v.bottom}})()`)
    assert.ok(focusBox.top>=focusBox.vtop-1&&focusBox.bottom<=focusBox.vbottom+1,JSON.stringify({width,focusBox}))
  }
  await screenshot('home-resize-keyboard-390.png')
  notes.push({check:'键盘进入后跨六列、四列、三列断点仍聚焦同一人物，保持可见静态阅读',focusedId})

  for(const [width,height] of [[320,568],[844,390],[1024,768],[1280,720]]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
    await navigate('/');await mouseAway()
    const extraLayout=await evaluate(`({width:innerWidth,body:document.body.scrollWidth,page:document.scrollingElement.scrollWidth,buttons:[...document.querySelectorAll('.portrait-wall-toolbar button')].map(b=>({width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height})),canonical:document.querySelectorAll('[data-copy="false"] a').length})`)
    assert.ok(extraLayout.body<=width+1&&extraLayout.page<=width+1,JSON.stringify(extraLayout))
    assert.ok(extraLayout.buttons.every(b=>b.width>=44&&b.height>=44));assert.equal(extraLayout.canonical,30)
    if(width===320)await screenshot('home-320-short.png')
    notes.push({check:'补查小屏短视口、横屏、平板和桌面边界，控制至少44px且完整30人无横向溢出',width,height,extraLayout})
  }

  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  await send('Network.enable');await send('Network.setCacheDisabled',{cacheDisabled:true})
  await send('Network.setBlockedURLs',{urls:['*p0002.jpg*']})
  await navigate('/');await pointerClick('.portrait-wall-mode')
  await until(`document.querySelector('.portrait-wall').dataset.state==='static'`)
  await evaluate(`document.querySelector('[data-copy="false"] a[data-person-id="p0002"]').scrollIntoView({block:'nearest'})`)
  await until(`document.querySelector('[data-copy="false"] a[data-person-id="p0002"] img').alt.includes('暂未加载')`)
  assert.equal(await evaluate(`document.querySelector('[data-copy="false"] a[data-person-id="p0002"]').getAttribute('href')`),'/people/p0002/')
  await screenshot('home-image-fallback-390.png')
  notes.push({check:'实际阻断一幅肖像请求后显示原有占位，姓名军衔和档案链接保留，没有补画人物'})
  await send('Network.setBlockedURLs',{urls:[]});await send('Network.setCacheDisabled',{cacheDisabled:false})

  const withoutObserver=await send('Page.addScriptToEvaluateOnNewDocument',{source:'window.ResizeObserver=undefined'})
  await navigate('/');await mouseAway()
  await until(`document.querySelector('.portrait-wall').dataset.state==='moving'`)
  const fallbackSpeed=await evaluate(`(()=>{const t=document.querySelector('.portrait-wall-track');return t.querySelector('[data-copy="false"]').getBoundingClientRect().height/parseFloat(getComputedStyle(t).animationDuration)})()`)
  assert.ok(Math.abs(fallbackSpeed-8)<.05)
  await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:withoutObserver.identifier})
  notes.push({check:'实际移除ResizeObserver后仍有正常流动和尺寸测量退路',fallbackSpeed})

  await send('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:false})
  await navigate('/')
  const lowerHome = async width => {
    await evaluate(`document.querySelector('.home-story').scrollIntoView()`)
    await until(`document.querySelector('.home-story-photo').naturalWidth > 0`)
    await screenshot(`home-story-${width}.png`)
    await evaluate(`document.querySelector('.home-reading').scrollIntoView()`)
    await until(`[...document.querySelectorAll('.home-origin-link img')].filter(i => i.naturalWidth > 0).length === 6`)
    await evaluate(`Promise.all([...document.querySelectorAll('.home-origin-link img')].map(img => img.decode()))
      .then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))`)
    await screenshot(`home-reading-${width}.png`)
  }
  await lowerHome(390)
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false})
  await navigate('/');await mouseAway()
  await screenshot('home-final-1440.png')
  await lowerHome(1440)

  // Use only the temporary Chrome profile for a complete catalogue → card visit.
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false})
  await navigate('/')
  await pointerClick('.museum-search')
  await ready('/generals/')
  await until("document.activeElement.matches('.search-input')")
  await send('Input.insertText',{text:'朱德'})
  await until("document.querySelector('.directory-grid .person-tile')?.pathname==='/people/zhude/'")
  await pointerClick('.catalogue-layout .ui-button:last-child')
  await until("!!document.querySelector('.directory-list')")
  await pointerClick('.directory-list .person-tile')
  await ready('/people/zhude/')
  await pointerClick('.person-actions .remember-button')
  await until("document.querySelector('.person-actions .remember-button').getAttribute('aria-pressed')==='true'")
  await pointerClick('.person-main .back-link')
  await ready('/generals/')
  await until("document.querySelector('.search-input')?.value==='朱德' && !!document.querySelector('.directory-list')")
  await pointerClick('.museum-saved')
  await until(`document.querySelector('.catalogue-tabs .ui-button:last-child')?.getAttribute('aria-pressed')==='true'
    && document.querySelectorAll('.directory-grid .person-tile').length===1
    && document.querySelector('.directory-grid .person-tile').pathname==='/people/zhude/'
    && document.querySelector('.search-input').value===''`)
  notes.push({check:'页眉直达搜索、列表返回、当前浏览器铭记与页眉入口联动'})

  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
  await navigate('/people/zhude/')
  await pointerClick('.profile-action-bar .primary-button')
  await ready('/card/','/card/?id=zhude')
  for (const style of ['landscape','portrait']) {
    if (style === 'portrait') await pointerClick('.card-theme-options .ui-button:last-child')
    await until(`document.querySelector('.theme-swatch.${style === 'landscape' ? 'scenic' : 'plain'}').parentElement.getAttribute('aria-pressed')==='true'
      && document.querySelector('.live-card-preview')?.naturalWidth===1200`)
    await pointerClick('.card-preview-open')
    await until("!!document.querySelector('.generated-card-image')")
    assert.ok(await evaluate(`(()=>{const img=document.querySelector('.live-card-preview')
      return img.src===document.querySelector('.generated-card-image').src
        && img.src===document.querySelector('.image-download-link').href && img.naturalHeight===1800})()`))
    await key('Escape','Escape',27)
    await until("!document.querySelector('.generated-card-image')")
    notes.push({check:'预览、放大和下载链接使用同一张1200×1800图片',style})
  }
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:680,deviceScaleFactor:1,mobile:false})
  await navigate('/people/p0262/')
  assert.ok(await evaluate("!document.querySelector('.profile-landscape')"))
  await pointerClick('.profile-action-bar .primary-button')
  await ready('/card/','/card/?id=p0262')
  await until("document.querySelector('.live-card-preview')?.naturalWidth===1200")
  assert.ok(await evaluate(`document.querySelector('.card-theme-options .ui-button:first-child').disabled
    && !document.querySelector('.card-stage-scenery')
    && document.querySelector('.live-card-preview').getBoundingClientRect().bottom
      <= document.querySelector('.card-mobile-actions').getBoundingClientRect().top`))
  notes.push({check:'地域待核实的档案与纪念卡不配景，320×680下预览完整可见'})
  await send('Emulation.setScriptExecutionDisabled',{value:true})
  await send('Page.navigate',{url:origin+'/'})
  await until(`!!document.querySelector('#prerender .portrait-wall[data-static="true"]')`)
  const fallback=await evaluate(`({unique:new Set([...document.querySelectorAll('.portrait-wall-person')].map(a=>a.pathname)).size,duplicatesHidden:[...document.querySelectorAll('[data-copy="true"]')].every(g=>getComputedStyle(g).display==='none'),animations:[...document.querySelectorAll('.portrait-wall-track')].every(t=>getComputedStyle(t).animationName==='none'),controlHidden:getComputedStyle(document.querySelector('.portrait-wall-toggle')).visibility==='hidden'})`)
  assert.equal(fallback.unique,30);assert.ok(fallback.duplicatesHidden&&fallback.animations&&fallback.controlHidden)
  await send('Emulation.setScriptExecutionDisabled',{value:false})
  notes.push({check:'实际关闭页面JavaScript后，预渲染提供30人静态可滚动选辑与原生档案链接，不出现无效播放控件',fallback})
  assert.deepEqual(exceptions,[],'无未捕获运行时异常')
  const report={status:'passed',checkedAt:new Date().toISOString(),origin,browser:await send('Browser.getVersion'),method:'Isolated desktop headless Chrome via CDP: real DOM/layout/animation, pointer and keyboard input, application routing; narrow viewports, reduced motion and touch are emulations. No mobile hardware, WeChat, screen reader, reader study or production deployment.',notes,exceptions}
  await writeFile(resolve(evidence,'browser.json'),JSON.stringify(report,null,2)+'\n')
  console.log(`首页Chrome自动验收通过：${notes.length}项观察，截图及browser.json已保存。未执行手机或微信真机验证。`)
} finally {
  socket?.close()
  if(chrome&&chrome.exitCode===null) {
    chrome.kill('SIGTERM')
    await Promise.race([new Promise(resolve=>chrome.once('exit',resolve)),pause(3000)])
    if(chrome.exitCode===null)chrome.kill('SIGKILL')
  }
  if(server)await new Promise(resolve=>server.close(resolve))
  await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:300})
}
