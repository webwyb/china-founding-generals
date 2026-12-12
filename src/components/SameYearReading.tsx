import { useMemo } from 'react'
import Button from './Button'
import Icon from './Icon'
import Portrait from './Portrait'
import { openPage, openSource } from './Shell'
import { people } from '../data/people'
import { sourceTitle, type Topic } from '../data/topics'
import { groupTopicYears, initialTopicYear } from '../services/topicYears'
import { pageHref } from '../services/personLinks'

export default function SameYearReading({ topic, selectedYear, onYearSelect }: { topic: Topic; selectedYear: number; onYearSelect: (year: number) => void }) {
  const groups = useMemo(() => groupTopicYears(topic.entries), [topic])
  const group = groups.find(item => item.year === selectedYear) || groups.find(item => item.year === initialTopicYear(groups))
  if (!group) return null
  const index = groups.indexOf(group)
  const quickYears = [1927, 1928, 1937, 1948, 1950].filter(year => groups.some(item => item.year === year))
  return <section id='shared-year' className='same-year-reading' aria-labelledby='shared-year-title'>
    <div className='same-year-heading'><h2 id='shared-year-title' tabIndex={-1} className='same-year-title serif'>同一年，不同的人生。</h2><p className='same-year-intro'>从十位元帅已收录的经历出发，看看同一时代里，他们各自承担的工作。</p></div>
    <div className='same-year-controls'><div className='same-year-quick' role='group' aria-label='常用年份'>{quickYears.map(year => <Button key={year} className='same-year-shortcut' aria-pressed={group.year === year} onClick={() => onYearSelect(year)}>{year}</Button>)}</div></div>
    <div className='same-year-layout' id='same-year-results'>
      <div className='same-year-date'><div className='same-year-current'><h3 className='same-year-number serif'>{group.year}<span className='same-year-unit'>年</span></h3><p className='same-year-count' role='status'>{group.people.length}位人物的已收录经历</p></div><label className='same-year-picker'>全部年份<select className='same-year-select' value={group.year} onChange={event => onYearSelect(Number(event.target.value))} aria-controls='same-year-results'>{groups.map(item => <option key={item.year} value={item.year}>{item.year}年</option>)}</select></label><div className='same-year-stepper'><Button className='text-link' disabled={index === 0} aria-label='上一个收录年份' onClick={() => onYearSelect(groups[index - 1]?.year || group.year)}><Icon name='back' />前一收录年</Button><Button className='text-link' disabled={index === groups.length - 1} aria-label='下一个收录年份' onClick={() => onYearSelect(groups[index + 1]?.year || group.year)}>后一收录年<Icon name='arrow' /></Button></div></div>
      <div className='same-year-people'>{group.people.map(({ entry, milestones }) => {
        const archive = people.find(person => person.id === entry.archiveId)
        return <article className='same-year-person' key={entry.id}>
          {archive && <Button className='same-year-portrait-link' href={pageHref('person', `id=${archive.id}`)} onClick={() => openPage('person', `id=${archive.id}`)} aria-label={`阅读${entry.name}的完整档案`}><Portrait className='same-year-portrait' src={archive.portrait} name={entry.name} /></Button>}
          <div className='same-year-facts'><h3 className='same-year-name serif'>{entry.name}</h3>{milestones.map((milestone, milestoneIndex) => <p className='same-year-prose serif' key={`${entry.id}-${milestoneIndex}`}>{milestone.text}</p>)}{!!entry.pendingFields.length && <p className='scope-note'>部分资料待核实，详见档案。</p>}
            <div className='same-year-actions'>{archive && <Button className='text-link' href={pageHref('person', `id=${archive.id}`)} onClick={() => openPage('person', `id=${archive.id}`)}>阅读档案<Icon name='arrow' /></Button>}<details className='same-year-evidence'><summary>资料出处</summary><div>{milestones.map((milestone, i) => <Button key={i} className='text-link same-year-source' href={milestone.sourceUrl} onClick={() => openSource(milestone.sourceUrl)} aria-label={`${entry.name}${group.year}年节点的出处`}>{sourceTitle(milestone.sourceUrl)}<Icon name='external' /></Button>)}</div></details></div>
          </div>
        </article>
      })}</div>
    </div>
    <p className='scope-note same-year-scope'>仅呈现有明确年份和出处的节点。未列出不代表当年没有经历，同年呈现也不表示人物之间有直接关系。</p>
  </section>
}
