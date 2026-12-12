/** Isolated headless desktop Chrome QA. Never operates on the user's tabs. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, writeFile, mkdir, stat, rm } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = resolve(root, 'dist/h5'), evidence = resolve(root, process.env.SHANHE_TOPICS_REVIEW || '.cache/museum-review/topics')
let origin
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const directory = await mkdtemp(resolve(tmpdir(), 'shanhe-topic-chrome-'))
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
  origin = process.env.SHANHE_TOPICS_ORIGIN || 'http://127.0.0.1:' + server.address().port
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
  const navigate = async path => { await send('Page.navigate', { url: origin + path }); await ready(new URL(path, origin).pathname); await evaluate('document.fonts.ready.then(()=>true)') }
  const click = text => evaluate(`(()=>{const target=[...document.querySelectorAll('a,button')].find(element=>element.getClientRects().length&&element.textContent.trim()===${JSON.stringify(text)});if(!target)throw Error('找不到控件：'+${JSON.stringify(text)});target.click();return true})()`)
  const pointerClick = async selector => {
    const point = await evaluate(`(()=>{const target=document.querySelector(${JSON.stringify(selector)}),rect=target.getBoundingClientRect();const x=rect.left+rect.width/2,y=rect.top+rect.height/2;return {x,y,reachable:target.contains(document.elementFromPoint(x,y))}})()`)
    assert.ok(point.reachable, `控件必须能从屏幕上直接点中：${selector}`)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 })
    }
  }
  await send('Page.enable'); await send('Runtime.enable')
  await mkdir(evidence, { recursive: true })
  const topicFiles = (await readdir(resolve(root, 'data/topics'))).filter(file => file.endsWith('.json') && file !== 'sources.json')
  const topicData = await Promise.all(topicFiles.map(async file => JSON.parse(await readFile(resolve(root, 'data/topics', file), 'utf8'))))
  const paths = ['/', '/topics/', ...topicData.map(topic => '/topics/' + topic.id + '/')]
  for (const width of [320, 390, 768, 1440]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
    for (const path of paths) {
      await navigate(path)
      const dimensions = await evaluate(`({width:innerWidth,body:document.body.scrollWidth,scroll:document.scrollingElement.scrollWidth,h1:[...document.querySelectorAll('h1')].filter(e=>e.getClientRects().length).map(e=>e.textContent)})`)
      assert.equal(dimensions.width, width)
      assert.ok(dimensions.body <= width + 1 && dimensions.scroll <= width + 1, JSON.stringify({path,dimensions}))
      assert.equal(dimensions.h1.length, 1)
      notes.push({check:'实际页面无横向溢出且只有一个可见主标题',path,width,dimensions})
      if (path === '/topics/') {
        const links = await evaluate(`[...document.querySelectorAll('.topic-feature,.topic-shelf .topic-link')].map(a=>a.getAttribute('href'))`)
        assert.equal(links.length, topicData.length); assert.equal(new Set(links).size, topicData.length)
        assert.equal(await evaluate(`document.querySelectorAll('.topic-feature-photo').length`),3)
      }
      if (path === '/topics/marshals/') {
        assert.equal(await evaluate(`document.querySelectorAll('.topic-reading-start,.topic-overview,.topic-preferences').length`),0)
        const first = await evaluate(`({paragraph:document.querySelector('.topic-paragraph').getBoundingClientRect().top,heading:document.querySelector('.topic-person-name').textContent,visibleExtras:[...document.querySelectorAll('.topic-entry:first-child .topic-more-content a')].filter(a=>a.checkVisibility()).length})`)
        assert.equal(first.heading,'朱德');assert.ok(first.paragraph < 700, JSON.stringify(first));assert.equal(first.visibleExtras,0)
        notes.push({check:'单一摘要后直接进入正文，附属操作默认收起',width,first})
      }
      if ((width === 390 || width === 1440) && ['/topics/','/topics/marshals/','/topics/military-schools/'].includes(path)) {
        await writeFile(resolve(evidence, `${path === '/topics/' ? 'index' : path.split('/')[2]}-${width}.png`), Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'))
      }
    }
  }
  await send('Emulation.setDeviceMetricsOverride', { width:390,height:900,deviceScaleFactor:1,mobile:false })
  await navigate('/topics/marshals/')
  await pointerClick('.topic-directory-toggle')
  assert.equal(await evaluate(`document.querySelector('.topic-directory-toggle').getAttribute('aria-expanded')`),'true')
  await pointerClick('.topic-directory-link:nth-child(2)')
  await until(`document.activeElement.id === 'topic-entry-p0002' && document.querySelector('.topic-directory-toggle').getAttribute('aria-expanded') === 'false'`)
  await pointerClick('.topic-directory-toggle')
  await evaluate(`document.querySelector('.topic-directory-link').focus()`)
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await until(`document.activeElement.matches('.topic-directory-toggle') && document.activeElement.getAttribute('aria-expanded') === 'false'`)
  const portraitFits = await evaluate(`[...document.querySelectorAll('img.topic-portrait')].map(img=>getComputedStyle(img).objectFit)`)
  assert.equal(portraitFits.length,10);assert.ok(portraitFits.every(fit=>fit==='contain'))
  notes.push({check:'窄屏目录鼠标命中、章节焦点及Escape返回目录按钮；十幅肖像完整等比',portraitFits})
  await navigate('/topics/marshals/#topic-entry-zhude')
  await until(`document.activeElement.id === 'topic-entry-zhude'`)
  await evaluate(`document.querySelector('.topic-references summary').scrollIntoView({block:'center'});document.querySelector('.topic-references summary').focus()`)
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13})
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  assert.equal(await evaluate(`document.querySelector('.topic-references').open`),true)
  const references = await evaluate(`[...document.querySelectorAll('.topic-reference-row')].map(row=>({label:row.textContent,url:row.querySelector('a').getAttribute('href')}))`)
  const expected = topicData.find(topic=>topic.id==='marshals').entries.map(entry=>new Set(entry.paragraphs.flatMap(p=>p.sourceUrls)).size).reduce((a,b)=>a+b,0)
  assert.equal(references.length,expected)
  assert.ok(references[0].label.includes('第1、2、3段'))
  assert.equal(await evaluate(`document.querySelector('.topic-entry .topic-milestones').getClientRects().length > 0`),true)
  assert.ok(await evaluate(`document.body.scrollWidth <= innerWidth && document.scrollingElement.scrollWidth <= innerWidth`))
  await writeFile(resolve(evidence,'sources-390.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'))
  notes.push({check:'原生Enter展开出处，重复URL合并但仍逐段标明，年表可读',references:references.length})
  await click('标记读过')
  await until(`document.querySelector('.topic-progress').textContent.includes('1 / 10')`)
  await navigate('/topics/marshals/')
  await click('继续阅读：彭德怀')
  await until(`document.activeElement.id === 'topic-entry-p0002'`)
  for (let index=1;index<10;index++) {
    await evaluate(`document.querySelectorAll('.topic-mark-read')[${index}].click()`)
    await until(`document.querySelector('.topic-progress').textContent.includes('${index+1} / 10')`)
  }
  await navigate('/topics/marshals/')
  await click('从头重读');await until(`document.activeElement.id === 'topic-entry-zhude'`)
  notes.push({check:'十节全部标记后刷新，可从头重读'})
  await evaluate(`document.querySelectorAll('.topic-entry .topic-more summary')[1].scrollIntoView({block:'center'})`)
  await pointerClick('.topic-entry:nth-child(2) .topic-more summary')
  assert.equal(await evaluate(`document.querySelectorAll('.topic-entry .topic-more')[1].open`),true)
  await click('联读：贺龙')
  await until(`document.activeElement.id === 'topic-entry-p0005'`)
  notes.push({check:'手动已读刷新恢复，继续未标记章节，更多内的有依据联读可达'})
  await evaluate(`document.querySelector('.topic-entry .topic-more summary').click()`)
  await evaluate(`document.querySelector('.topic-entry a[href="/card/?id=zhude"]').click()`)
  await ready('/card/','/card/?id=zhude')
  await until(`document.querySelector('img.live-card-preview')?.src.startsWith('data:image/png')`)
  assert.ok((await evaluate(`document.querySelector('img.live-card-preview').alt`)).includes('朱德'))
  await click('返回朱德的故事');await ready('/people/zhude/')
  await click('十位元帅：从战争到建设');await ready('/topics/marshals/')
  notes.push({check:'更多入口实际进入朱德纪念卡并生成PNG，经档案返回；未下载或真机保存'})
  await evaluate(`document.querySelector('.topic-directory-toggle').click();document.querySelector('.topic-reading-records summary').click()`)
  await click('清除本专题已读标记')
  assert.ok((await evaluate(`document.querySelector('.topic-progress').textContent`)).includes('0 / 10'))
  await evaluate(`document.querySelector('.topic-directory-toggle').click();window.__topicStorageWrite=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('Test storage full','QuotaExceededError')};document.querySelector('.topic-mark-read').scrollIntoView({block:'center'})`)
  await click('标记读过')
  await until(`document.querySelector('.topic-entry .topic-message') !== null`)
  const failure = await evaluate(`(()=>{const m=document.querySelector('.topic-entry .topic-message'),r=m.getBoundingClientRect();return {top:r.top,bottom:r.bottom,text:m.textContent,marked:document.querySelector('.topic-mark-read').getAttribute('aria-pressed')}})()`)
  assert.equal(failure.marked,'false');assert.ok(failure.top>=0&&failure.bottom<=900,JSON.stringify(failure))
  await evaluate(`Storage.prototype.setItem=window.__topicStorageWrite`)
  await click('标记读过');await until(`document.querySelector('.topic-entry .topic-message') === null`)
  await evaluate(`document.querySelector('.topic-directory-toggle').click();window.__topicStorageRemove=Storage.prototype.removeItem;Storage.prototype.removeItem=function(){throw new DOMException('Test storage denied','SecurityError')}`)
  await click('清除本专题已读标记')
  await until(`document.querySelector('.topic-record-content .topic-message') !== null`)
  assert.ok((await evaluate(`document.querySelector('.topic-progress').textContent`)).includes('1 / 10'))
  await evaluate(`Storage.prototype.removeItem=window.__topicStorageRemove`)
  await click('清除本专题已读标记')
  await until(`document.querySelectorAll('.topic-message').length===0`)
  notes.push({check:'存储写入失败提示在当前操作旁可见、计数不误报；清除失败可恢复',failure})
  await evaluate(`document.querySelector('.topic-directory-toggle').click();document.querySelector('.topic-about summary').click()`)
  const about = await evaluate(`document.querySelector('.topic-about').textContent`)
  assert.ok(about.includes('阅读顺序')&&about.includes('不表示排名'))
  const mail = await evaluate(`document.querySelector('.topic-feedback-link').getAttribute('href')`)
  assert.ok(new URL(mail).searchParams.get('body').includes('/topics/marshals/'))
  assert.equal(await evaluate(`document.querySelector('.topic-atlas-link').getAttribute('href')`),'/topics/atlas/')
  notes.push({check:'范围说明仍可展开查阅，反馈草稿与时空导览入口保留；未发送邮件'})
  await navigate('/topics/shanghai/')
  const pending = await evaluate(`(()=>{const e=[...document.querySelectorAll('.topic-entry')].find(e=>e.textContent.includes('宋庆龄'));return {text:e.textContent,note:[...e.querySelectorAll('.historical-note')].every(n=>n.getClientRects().length>0)}})()`)
  assert.ok(pending.text.includes('故居入住年份存在来源差异')&&pending.note)
  notes.push({check:'地方专题地点关系及宋庆龄日期差异保持可见'})
  assert.deepEqual(exceptions, [], '运行时未捕获异常')
  const browser = await send('Browser.getVersion')
  const report = { status: 'passed', checkedAt: new Date().toISOString(), origin, browser, method: 'Isolated headless desktop Chrome through CDP with actual DOM/layout, DOM and pointer clicks, application navigation, local storage and keyboard input. No touch hardware, mobile device, WeChat, screen reader, production visit or reader study.', notes, exceptions }
  await writeFile(resolve(evidence, 'browser.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(`无头Chrome专题验收通过：${notes.length}项观察；截图和browser.json保存在本轮目录。未执行手机、微信真机或真实读者验证。`)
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
