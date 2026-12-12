import { useEffect, useState } from 'react'
import { useDidShow } from '@tarojs/taro'
import Shell, { openPage } from '../../components/Shell'
import Button from '../../components/Button'
import Icon from '../../components/Icon'
import ScrollLandscape from '../../components/ScrollLandscape'
import SameYearReading from '../../components/SameYearReading'
import EventJourney from '../../components/EventJourney'
import { getTopic } from '../../data/topics'
import { usePageMetadata } from '../../seo/usePageMetadata'
import { groupTopicYears, initialTopicYear } from '../../services/topicYears'

const topic = getTopic('marshals')!
const groups = groupTopicYears(topic.entries)
type AtlasView = 'year' | 'event'
function readLocation() {
  const query = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams()
  const year = Number(query.get('year'))
  return { view: query.get('view') === 'event' ? 'event' as const : 'year' as const,
    year: groups.some(group => group.year === year) ? year : initialTopicYear(groups)! }
}
export default function AtlasPage() {
  const [view, setView] = useState<AtlasView>(() => readLocation().view)
  const [year, setYear] = useState(() => readLocation().year)
  usePageMetadata('atlas')
  useDidShow(() => { const next = readLocation(); setView(next.view); setYear(next.year) })
  useEffect(() => {
    const update = () => { const next = readLocation(); setView(next.view); setYear(next.year) }
    window.addEventListener('popstate', update)
    return () => window.removeEventListener('popstate', update)
  }, [])
  function choose(nextView: AtlasView, nextYear = year) {
    setView(nextView); setYear(nextYear)
    const query = new URLSearchParams()
    if (nextView === 'event') query.set('view', 'event')
    if (nextYear !== 1937) query.set('year', String(nextYear))
    window.history.replaceState(window.history.state, '', `/topics/atlas/${query.toString() ? `?${query}` : ''}`)
  }
  return <Shell active='atlas'><main id='atlas-main' className='atlas-main' data-atlas-view={view}>
    <header className='container atlas-heading'>
      <ScrollLandscape province='湖北' />
      <h1 className='page-title serif'>时空导览</h1>
      <p className='page-description'>沿着年份与地点，认识人物的来路。</p>
    </header>
    <div className='container atlas-toolbar'>
      <div className='atlas-tabs' role='tablist' aria-label='导览方式'>{([['year', '同年共读'], ['event', '事件地图']] as const).map(([key, label], index) => <button key={key} type='button' role='tab' id={`atlas-tab-${key}`} aria-selected={view === key} aria-controls={`atlas-panel-${key}`} tabIndex={view === key ? 0 : -1} className={`ui-button atlas-tab ${view === key ? 'is-selected' : ''}`} onClick={() => choose(key)} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const next = event.key === 'Home' ? 'year' : event.key === 'End' ? 'event' : index === 0 ? 'event' : 'year'
        choose(next); document.getElementById(`atlas-tab-${next}`)?.focus()
      }}>{label}</button>)}</div>
      <Button className='text-link atlas-topic-link' href='/topics/marshals/' onClick={() => openPage('topics', 'id=marshals')}>十位元帅专题<Icon name='arrow' /></Button>
    </div>
    <div className='container' id='atlas-panel-year' role='tabpanel' aria-labelledby='atlas-tab-year' hidden={view !== 'year'}><SameYearReading topic={topic} selectedYear={year} onYearSelect={next => choose('year', next)} /></div>
    <div className='container' id='atlas-panel-event' role='tabpanel' aria-labelledby='atlas-tab-event' hidden={view !== 'event'}><EventJourney active={view === 'event'} onYearSelect={next => {
      choose('year', next)
      requestAnimationFrame(() => { const heading = document.getElementById('shared-year-title'); heading?.scrollIntoView({ block: 'start' }); heading?.focus({ preventScroll: true }) })
    }} /></div>
  </main></Shell>
}
