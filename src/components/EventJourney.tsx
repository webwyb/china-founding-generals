import { useCallback, useEffect, useMemo, useState } from 'react'
import eventData from '../../data/spatial/jinggangshan.json'
import Button from './Button'
import Icon from './Icon'
import Portrait from './Portrait'
import TerrainCanvas from './TerrainCanvas'
import TerrainWebGL from './TerrainWebGL'
import TerrainProfile from './TerrainProfile'
import { openPage, openSource } from './Shell'
import { assetUrl } from '../services/assets'
import { pageHref } from '../services/personLinks'
import { people } from '../data/people'
import { getTerrainProfile, sampleElevation, validateTerrainGrid, type TerrainCamera, type TerrainGrid } from '../services/terrainGeometry'

const event = eventData
const defaultCamera: TerrainCamera = { azimuth: -30, tilt: 40, exaggeration: 1 }
const terrainUrl = assetUrl(event.terrain.path.replace(/^\/static\//, './static/'))
export default function EventJourney({ active = true, onYearSelect }: { active?: boolean; onYearSelect?: (year: number) => void }) {
  const [activeId, setActiveId] = useState(event.places[0].id)
  const [mode, setMode] = useState<'map' | 'terrain'>('terrain')
  const [exaggeration, setExaggeration] = useState<1 | 2>(1)
  const [profileT, setProfileT] = useState(0.5)
  const [viewPreset, setViewPreset] = useState<{ type: 'overview' | 'place' | 'profile'; revision: number }>({ type: 'overview', revision: 0 })
  const [cameraAction, setCameraAction] = useState<{ type: 'left' | 'right' | 'up' | 'down' | 'zoom-in' | 'zoom-out'; revision: number }>({ type: 'left', revision: 0 })
  const [webglFailed, setWebglFailed] = useState(false)
  const [grid, setGrid] = useState<TerrainGrid | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const [attempt, setAttempt] = useState(0)
  const place = event.places.find(item => item.id === activeId) || event.places[0]
  const profile = useMemo(() => grid ? getTerrainProfile(grid, event.places[0], event.places[1]) : null, [grid])
  const unavailable = useCallback(() => { setWebglFailed(true); setMode('map') }, [])
  function preset(type: 'overview' | 'place' | 'profile', focusExplorer = false) {
    setWebglFailed(false); setMode('terrain'); setViewPreset(value => ({ type, revision: value.revision + 1 }))
    if (focusExplorer && window.matchMedia('(max-width: 760px)').matches) requestAnimationFrame(() => document.getElementById('terrain-explorer')?.scrollIntoView({ block: 'start' }))
  }
  useEffect(() => {
    if (!active || grid) return
    const controller = new AbortController()
    let current = true
    const timeout = setTimeout(() => controller.abort(), 15000)
    setStatus('loading')
    void fetch(terrainUrl, { signal: controller.signal }).then(response => {
      if (!response.ok) throw Error('terrain response')
      return response.json() as Promise<unknown>
    }).then(value => {
      if (!validateTerrainGrid(value) || value.id !== event.id || event.places.some(item => item.longitude < value.bounds.west || item.longitude > value.bounds.east || item.latitude < value.bounds.south || item.latitude > value.bounds.north)) throw Error('terrain grid')
      if (current) { setGrid(value); setStatus('idle') }
    }).catch(() => { if (current) setStatus('error') }).finally(() => clearTimeout(timeout))
    return () => { current = false; clearTimeout(timeout); controller.abort() }
  }, [active, grid, attempt])
  return <section id='event-journey' className='event-journey' aria-labelledby='event-journey-title'>
    <header className='journey-heading'><div><p className='journey-date'>{event.dateLabel}<Button className='journey-date-note' aria-controls='journey-scope' onClick={() => { const scope = document.getElementById('journey-scope') as HTMLDetailsElement | null; if (scope) { scope.open = true; const heading = scope.querySelector('summary'); heading?.scrollIntoView({ block: 'center' }); heading?.focus({ preventScroll: true }) } }}>具体日记载有差异<Icon name='down' /></Button></p><h2 id='event-journey-title' tabIndex={-1} className='same-year-title serif'>{event.title.split('：')[0]}</h2><p className='journey-intro'>从会师地区的砻市出发，看懂高低变化，再沿剖面观察两地之间的起伏。</p></div></header>
    <div className='journey-location-bar'><div className='journey-places' role='group' aria-label='选择地理观察点'>{event.places.map((item, index) => <button type='button' key={item.id} data-place-id={item.id} className='ui-button journey-place-button' aria-pressed={activeId === item.id} aria-controls='journey-place-detail' onClick={() => setActiveId(item.id)}><span className='journey-place-number'>{index + 1}</span>{item.name.split('（')[0]}</button>)}</div><p className='journey-location-kind' role='status'>{place.kind}</p></div>
    <div className='journey-layout'>
      <div id='terrain-explorer' className='journey-visual'><div className='journey-map-toolbar'><span>井冈山地区</span><div className='journey-modes' role='group' aria-label='地形展示方式'><Button className='journey-mode' aria-pressed={mode === 'map'} onClick={() => setMode('map')}>平面地图</Button><Button className='journey-mode' aria-pressed={mode === 'terrain'} onClick={() => { setWebglFailed(false); setMode('terrain') }}>三维地形</Button></div></div>
        {mode === 'terrain' && <div className='terrain-camera-presets' role='group' aria-label='从不同角度读地形'><Button className='terrain-preset' aria-pressed={viewPreset.type === 'overview'} onClick={() => preset('overview')}>区域总览</Button><Button className='terrain-preset' aria-pressed={viewPreset.type === 'place'} onClick={() => preset('place')}>查看此处</Button><Button className='terrain-preset' aria-pressed={viewPreset.type === 'profile'} onClick={() => preset('profile', true)}>沿剖面</Button></div>}
        <div className='journey-canvas-stage'>{status === 'loading' && <p className='journey-loading' role='status'>正在载入地形，地点文字可继续阅读。</p>}{status === 'error' && <div className='journey-error' role='status'><p>地形暂未载入，地点与出处仍可阅读。</p><Button className='text-link' onClick={() => setAttempt(value => value + 1)}>重新载入地形<Icon name='arrow' /></Button></div>}
          {grid && active && (mode === 'terrain' && !webglFailed ? <TerrainWebGL grid={grid} places={event.places} activeId={activeId} exaggeration={exaggeration} profileT={profileT} viewPreset={viewPreset} cameraAction={cameraAction} onSelect={setActiveId} onUnavailable={unavailable} /> : <TerrainCanvas grid={grid} places={event.places} activeId={activeId} mode='map' camera={defaultCamera} onSelect={setActiveId} analysis={profile ? { profile, t: profileT } : undefined} />)}
        </div>
        {webglFailed && <p className='terrain-unavailable' role='status'>当前浏览器无法显示三维，已保留平面地图与高程剖面。<Button className='text-link' onClick={() => preset('overview')}>重试三维</Button></p>}
        {mode === 'terrain' && <><details className='terrain-view-options'><summary>调整视角与高程显示<Icon name='down' /></summary><div className='journey-camera' role='group' aria-label='三维地形视角'>{([['left', '向左旋转'], ['right', '向右旋转'], ['zoom-in', '放大'], ['zoom-out', '缩小']] as const).map(([type, label]) => <Button key={type} className='text-link' onClick={() => setCameraAction(value => ({ type, revision: value.revision + 1 }))}>{label}</Button>)}</div><div className='terrain-exaggeration' role='group' aria-label='高程显示比例'><span>高程显示</span><Button className='text-link' aria-pressed={exaggeration === 1} onClick={() => setExaggeration(1)}>原比例</Button><Button className='text-link' aria-pressed={exaggeration === 2} onClick={() => setExaggeration(2)}>高程×2</Button><span className='terrain-exaggeration-note'>{exaggeration === 2 ? '纵向放大2倍，读数仍为原网格估算值' : '水平与高程使用同一比例'}</span></div></details><p className='terrain-gesture-hint'><span className='terrain-scale-state'>{exaggeration === 2 ? '高程放大2倍' : '原比例'}</span> · {viewPreset.type === 'profile' ? '剖切观察，隐藏测线一侧地形以查看断面。' : '拖动旋转，滚轮或双指缩放。'}</p></>}
        {profile && <TerrainProfile profile={profile} places={event.places} t={profileT} onChange={t => { setProfileT(t); if (mode === 'terrain' && viewPreset.type !== 'profile') preset('profile') }} onPeak={t => { setProfileT(t); preset('profile', true) }} />}
        <div className='journey-map-caption'><p>当代地形示意，非历史原貌。朱砂线为高程测线。</p><p className='journey-attribution'><a href={event.coordinateAttributionUrl}>© OpenStreetMap contributors</a> · <a href={event.terrain.attributionUrl}>Mapzen / Tilezen · USGS</a></p></div>
      </div>
      <div className='journey-reading'>
        <article id='journey-place-detail' className='journey-detail' data-active-place={place.id} aria-live='polite'><p className='journey-place-kind'>{place.kind}</p><h3 className='serif'>{place.name}</h3>
          {grid && <div className='terrain-place-height'><p>区域代表点的网格估计高程</p><strong>约{Math.round(sampleElevation(grid, place.longitude, place.latitude))}<span>米</span></strong><Button className='text-link' onClick={() => preset('place')}>靠近地形观察<Icon name='arrow' /></Button></div>}
          {profile && <p className='terrain-reading-insight'>两处代表点高程相差约{Math.round(Math.abs(profile.samples[0].elevation - profile.samples[profile.samples.length - 1].elevation))}米；直线测线中，沿线采样最高约{Math.round(profile.maxElevation)}米。拖动剖面游标，查看这些起伏对应的三维位置。</p>}
          <p className='journey-prose serif'>{place.text}</p>{!!place.personIds.length && <div className='journey-person-links'>{place.personIds.map(id => { const person = people.find(item => item.id === id); return person && <Button key={id} className='journey-person-link' href={pageHref('person', `id=${person.id}`)} onClick={() => openPage('person', `id=${person.id}`)}><Portrait className='journey-person-portrait' src={person.portrait} name={person.name} /><span>{person.name}</span><Icon name='arrow' /></Button> })}</div>}
          <details className='journey-place-evidence'><summary>地点说明与出处</summary><p className='scope-note'>{place.coordinateNote}</p><div className='journey-sources'>{place.sourceUrls.map(url => <Button key={url} className='text-link' href={url} onClick={() => openSource(url)}>{event.sources.find(source => source.url === url)?.title || '历史与地点资料'}<Icon name='external' /></Button>)}{place.coordinateSourceUrls.map((url, index) => <Button key={url} className='text-link' href={url} onClick={() => openSource(url)}>位置依据{index + 1}<Icon name='external' /></Button>)}</div></details>
          <Button className='text-link journey-year-link' onClick={() => onYearSelect?.(event.year)}>看{event.year}年人物经历<Icon name='arrow' /></Button>
        </article>
      </div>
    </div>
    <details id='journey-scope' className='journey-evidence'><summary>资料来源与展示范围<Icon name='down' /></summary><div className='journey-evidence-content'><p>{event.scopeNote}</p>{!!event.pendingFields.length && <p className='historical-note'>{event.pendingNote}</p>}<p>地形获取于{event.terrain.retrievedAt}，该日期不是测量日期。{grid && `本次网格高程为${Math.min(...grid.elevations)}—${Math.max(...grid.elevations)}米，默认按真实比例呈现；采样范围不代表整个井冈山地区的最高与最低点。`}高程剖面是当代数据的直线地理测线，不是道路、行军路线或历史行动因果依据。模型底座和剖切面用于标明数字地形边界，不表示地下地层。2倍显示只改变画面纵向比例，不改变高程数值。</p><p>{event.coordinateAttribution}，<a href={event.coordinateLicenseUrl}>查阅许可</a>。{event.terrain.attribution}。</p><div className='journey-sources'>{event.sourceUrls.map(url => <Button key={url} className='text-link' href={url} onClick={() => openSource(url)}>{event.sources.find(source => source.url === url)?.title || '事件资料'}<Icon name='external' /></Button>)}<a className='text-link' href={terrainUrl}>地形数据与出处<Icon name='external' /></a><a className='text-link' href={assetUrl('./static/licenses/three-MIT.txt')}>Three.js许可</a></div></div></details>
  </section>
}
