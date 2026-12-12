import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { portraitWallPeople } from '../data/portraitWall'
import { people, type Person } from '../data/people'
import { personPath } from '../services/personLinks'
import { openPage } from './Shell'
import Portrait from './Portrait'

const useBrowserLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect

/** Motion is optional: SSR and keyboard reading use static links. */
export default function PortraitWall({ onSelect }: { onSelect: (person: Person) => void }) {
  const viewport = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef('')
  const currentCount = useRef(6)
  const [ready, setReady] = useState(false)
  const [count, setCount] = useState(6)
  currentCount.current = count
  const [measured, setMeasured] = useState(false)
  const [reduced, setReduced] = useState(false)
  const [manualPaused, setManualPaused] = useState(false)
  const [hovering, setHovering] = useState(false)
  const [keyboard, setKeyboard] = useState(false)
  const [visible, setVisible] = useState(true)
  const [hidden, setHidden] = useState(false)
  const [pointed, setPointed] = useState('')
  const [userStatic, setUserStatic] = useState(false)

  useEffect(() => {
    const smallScreen = window.matchMedia('(max-width: 760px)')
    const mediumScreen = window.matchMedia('(max-width: 1100px)')
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const screenChanged = () => {
      const next = smallScreen.matches ? 3 : mediumScreen.matches ? 4 : 6
      if (next === currentCount.current) return
      const active = document.activeElement as HTMLElement | null
      if (active && viewport.current?.contains(active)) restoreFocus.current = active.dataset.personId || ''
      setMeasured(false); setCount(next)
    }
    const motionChanged = () => setReduced(reducedMotion.matches)
    const visibilityChanged = () => setHidden(document.hidden)
    screenChanged(); motionChanged(); visibilityChanged(); setReady(true)
    smallScreen.addEventListener('change', screenChanged)
    mediumScreen.addEventListener('change', screenChanged)
    reducedMotion.addEventListener('change', motionChanged)
    document.addEventListener('visibilitychange', visibilityChanged)
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    if (viewport.current) observer?.observe(viewport.current)
    return () => {
      smallScreen.removeEventListener('change', screenChanged)
      mediumScreen.removeEventListener('change', screenChanged)
      reducedMotion.removeEventListener('change', motionChanged)
      document.removeEventListener('visibilitychange', visibilityChanged)
      observer?.disconnect()
    }
  }, [])

  useBrowserLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const tracks = [...element.querySelectorAll<HTMLElement>('.portrait-wall-track')]
    const measure = () => {
      let available = true
      tracks.forEach(track => {
        const height = track.querySelector<HTMLElement>('[data-copy="false"]')?.getBoundingClientRect().height || 0
        if (!height) { available = false; return }
        const seconds = height / 8
        track.style.setProperty('--wall-duration', `${seconds.toFixed(3)}s`)
      })
      setMeasured(available)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    tracks.forEach(track => { const group = track.querySelector('[data-copy="false"]'); if (group) observer?.observe(group) })
    window.addEventListener('resize', measure)
    if (restoreFocus.current) {
      const link = [...element.querySelectorAll<HTMLAnchorElement>('[data-copy="false"] a')].find(item => item.dataset.personId === restoreFocus.current)
      restoreFocus.current = ''
      if (link) { setKeyboard(true); link.focus({ preventScroll: true }); link.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }
    }
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure) }
  }, [count])

  const columns = Array.from({ length: count }, (_, index) => portraitWallPeople.filter((_, row) => row % count === index))
  const state = !ready || !measured ? 'loading' : reduced ? 'reduced' : keyboard ? 'keyboard' : userStatic ? 'static' : manualPaused ? 'manual' : hidden ? 'hidden' : !visible ? 'offscreen' : hovering ? 'hover' : 'moving'
  const staticWall = !ready || !measured || reduced || keyboard || userStatic
  const stopped = manualPaused || userStatic
  const preview = pointed && portraitWallPeople.find(person => person.id === pointed)
  const status = state === 'moving' ? '缓慢流动中' : state === 'hover' ? '悬停已暂停' : state === 'keyboard' ? '键盘浏览中' : state === 'reduced' ? '已减少动态效果' : state === 'static' ? '静态浏览中' : state === 'loading' ? '人物选辑' : '已暂停'

  useBrowserLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    if (!staticWall) element.scrollTop = 0
    else if (keyboard && element.contains(document.activeElement)) document.activeElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [staticWall, keyboard, count])

  return <section className='portrait-wall' aria-label='开国将帅人物选辑' aria-describedby='home-wall-hint' data-state={state} data-static={staticWall} data-paused={state !== 'moving'}>
    <div className='portrait-wall-toolbar'>
      <h2 className='portrait-wall-title serif'>将帅群像</h2>
      <span className='portrait-wall-scope'>
        {preview ? <><strong>{preview.name}</strong>{preview.tagline}</> : `收录 ${people.length.toLocaleString()} 位开国将帅档案`}
      </span>
      <span className='portrait-wall-status'>{status}</span>
      <div className='portrait-wall-actions'>{reduced ? <span className='portrait-wall-system'>系统静态模式</span> : <>
      <button type='button' className='portrait-wall-toggle' aria-label={stopped ? '播放人物墙' : '暂停人物墙'} aria-controls='home-portrait-wall' aria-pressed={stopped}
        onClick={() => { setManualPaused(!stopped); setUserStatic(false); setKeyboard(false) }}><svg width='16' height='16' viewBox='0 0 20 20' aria-hidden='true' focusable='false'>{stopped ? <path d='M6 3.5 16 10 6 16.5Z' fill='currentColor' /> : <path d='M6 4v12M14 4v12' fill='none' stroke='currentColor' strokeWidth='2' />}</svg>{stopped ? '继续' : '暂停'}</button>
      <button type='button' className='portrait-wall-mode' aria-controls='home-portrait-wall' aria-pressed={userStatic} onClick={() => { setUserStatic(value => !value); setManualPaused(false); setKeyboard(false) }}>
        <svg width='16' height='16' viewBox='0 0 16 16' fill='none' stroke='currentColor' aria-hidden='true'><path d='M1.5 1.5h5v5h-5zM9.5 1.5h5v5h-5zM1.5 9.5h5v5h-5zM9.5 9.5h5v5h-5z'/></svg>静态浏览
      </button>
    </>}</div></div>
    <div ref={viewport} id='home-portrait-wall' className='portrait-wall-viewport'
      onPointerEnter={event => { if (event.pointerType !== 'touch') setHovering(true) }}
      onPointerLeave={() => { setHovering(false); if (!keyboard) setPointed('') }}
      onPointerDownCapture={event => { if (event.pointerType === 'touch' && !staticWall) setManualPaused(true) }}
      onFocusCapture={event => { if (event.target.matches(':focus-visible')) setKeyboard(true) }}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setKeyboard(false); setPointed('') } }}>
      <div className='portrait-wall-columns'>{columns.map((column, index) => <div className='portrait-wall-column' key={index}>
        <div className='portrait-wall-track'>
          {[false, true].map(copy => <div className='portrait-wall-group' key={String(copy)} aria-hidden={copy || undefined} data-copy={copy}>
            {column.map((person, row) => <a key={person.id} href={personPath(person.id)} className='portrait-wall-person' tabIndex={copy ? -1 : undefined}
              aria-label={`查看${person.name}（${person.rank}）的档案`} data-person-id={person.id} data-pointed={pointed === person.id}
              onPointerEnter={() => { setPointed(person.id); onSelect(person) }} onFocus={() => { setPointed(person.id); onSelect(person) }}
              onClick={event => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault(); void openPage('person', `id=${encodeURIComponent(person.id)}`)
              }}>
              <span className='portrait-wall-frame'><Portrait className='portrait-wall-photo' src={person.portrait} name={person.name} eager={!copy && row < 3} /></span>
              <span className='portrait-wall-label'><span className='portrait-wall-name serif'>{person.name}</span><span className='portrait-wall-rank'>{person.rank}</span></span>
            </a>)}
          </div>)}
        </div>
      </div>)}</div>
    </div>
    <div id='home-wall-hint' className='portrait-wall-caption'>{staticWall ? `滚动人物墙，查看选辑中的${portraitWallPeople.length}位将帅` : `从${people.length.toLocaleString()}位将帅中选录${portraitWallPeople.length}位，点击肖像查看档案`}</div>
  </section>
}
