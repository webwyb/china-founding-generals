import { useEffect, useRef, useState } from 'react'
import Taro, { useDidShow, useRouter, useShareAppMessage } from '@tarojs/taro'
import { Text, View } from '@tarojs/components'
import { Main, Box, Heading, Heading2, Heading3, Paragraph, Nav, Link, Disclosure, Summary } from '../../components/Html'
import Shell, { openPage, openSource } from '../../components/Shell'
import Button from '../../components/Button'
import Icon from '../../components/Icon'
import { FeaturedTopic, TopicLinks } from '../../components/TopicLinks'
import Portrait from '../../components/Portrait'
import ScrollLandscape from '../../components/ScrollLandscape'
import { people } from '../../data/people'
import { featuredTopic, getTopic, relatedTopics, sourceTitle, topics, topicPath, type Topic } from '../../data/topics'
import { getTopicReading, resetTopicReading, setTopicRead } from '../../services/topicReading'
import { pageHref, PUBLIC_SITE_URL } from '../../services/personLinks'
import { siteCompliance } from '../../services/compliance'
import { usePageMetadata } from '../../seo/usePageMetadata'

// The open book echoes the site's mark on the cover and the reading page.
function Bookplate() {
  if (process.env.TARO_ENV !== 'h5') return null
  return <svg className='topic-bookplate' aria-hidden='true' focusable='false' viewBox='0 0 640 280' fill='none' stroke='currentColor'>
    {Array.from({ length: 12 }, (_, line) => (
      <path key={line} d={`M-12 ${188 + line * 10} C105 ${84 + line * 15},203 ${122 + line * 10},320 ${207 + line * 5} C437 ${122 + line * 10},535 ${84 + line * 15},652 ${188 + line * 10}`} />
    ))}
  </svg>
}

function useTopicId() {
  const { params } = useRouter()
  const read = () => {
    if (process.env.TARO_ENV !== 'h5') return params.id
    const match = /^\/topics\/([^/]+)\/?$/.exec(window.location.pathname)
    if (!match) return undefined
    try { return decodeURIComponent(match[1]) } catch { return 'invalid' }
  }
  const [id, setId] = useState<string | undefined>(read)
  useDidShow(() => setId(read()))
  useEffect(() => { setId(read()) }, [params.id])
  return id
}

export default function TopicsPage() {
  const id = useTopicId()
  const topic = getTopic(id)
  usePageMetadata(id && !topic ? 'missing' : 'topics', undefined, topic)
  useShareAppMessage(() => ({ title: `${topic?.title || '人物专题'}｜名在山河`, path: `/pages/topics/index${topic ? `?id=${topic.id}` : ''}` }))
  return <TopicView key={id || 'index'} id={id} topic={topic} />
}

function TopicView({ id, topic }: { id?: string; topic?: Topic }) {
  const [reading, setReading] = useState(() => getTopicReading(id || ''))
  const [message, setMessage] = useState<{ area: string; text: string } | null>(null)
  const [directoryExpanded, setDirectoryExpanded] = useState(false)
  const [activeId, setActiveId] = useState(topic?.entries[0]?.id)
  const root = useRef<HTMLElement>(null)
  const activeEntry = topic?.entries.find(entry => entry.id === activeId)
  const nextUnread = topic?.entries.find(entry => !reading.includes(entry.id))
  const entries = topic?.entries.map(entry => ({ entry, archive: people.find(person => person.id === entry.archiveId) })) ?? []

  function jumpTo(targetId: string) {
    if (process.env.TARO_ENV !== 'h5') { void Taro.pageScrollTo({ selector: `#${targetId}`, duration: 0 }); return }
    requestAnimationFrame(() => {
      let target = root.current?.querySelector<HTMLElement>(`#${targetId}`)
      if (target && !target.getClientRects().length) target = root.current?.querySelector<HTMLElement>('.topic-directory-toggle')
      target?.scrollIntoView({ block: 'start' })
      target?.focus({ preventScroll: true })
    })
  }

  function jump(entryId: string) {
    setDirectoryExpanded(false)
    setActiveId(entryId)
    if (process.env.TARO_ENV !== 'h5') { void Taro.pageScrollTo({ selector: `#topic-entry-${entryId}`, duration: 0 }); return }
    const target = root.current?.querySelector<HTMLElement>(`#topic-entry-${entryId}`)
    requestAnimationFrame(() => {
      target?.scrollIntoView({ block: 'start' })
      target?.focus({ preventScroll: true })
    })
  }

  useEffect(() => {
    if (!topic || process.env.TARO_ENV !== 'h5' || !root.current) return
    const element = root.current
    const page = element.closest('.taro_page')
    const headings = Array.from(element.querySelectorAll<HTMLElement>('.topic-person-name'))
    let frame = 0
    function update() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!element.getClientRects().length) return
        const edge = window.matchMedia('(max-width: 760px)').matches ? 80 : 44
        const reached = headings.filter(heading => heading.getBoundingClientRect().top <= edge)
        const current = reached[reached.length - 1] || headings[0]
        if (current) setActiveId(current.id.slice('topic-entry-'.length))
      })
    }
    function followFragment() {
      const entry = topic?.entries.find(item => window.location.hash === `#topic-entry-${item.id}`)
      if (entry) jump(entry.id)
    }
    followFragment()
    update()
    page?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    window.addEventListener('hashchange', followFragment)
    return () => {
      cancelAnimationFrame(frame)
      page?.removeEventListener('scroll', update)
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('hashchange', followFragment)
    }
  }, [topic])

  // Follow the chapter in a short desktop sidebar without scrolling the article
  // or disturbing someone who is navigating the directory with the keyboard.
  useEffect(() => {
    if (!activeId || process.env.TARO_ENV !== 'h5' || window.matchMedia('(max-width: 760px)').matches) return
    const directory = root.current?.querySelector<HTMLElement>('.topic-directory')
    const link = directory?.querySelector<HTMLElement>('[aria-current="location"]')
    if (!directory || !link || directory.contains(document.activeElement)) return
    const bounds = directory.getBoundingClientRect()
    const active = link.getBoundingClientRect()
    if (active.top < bounds.top) directory.scrollTop += active.top - bounds.top
    else if (active.bottom > bounds.bottom) directory.scrollTop += active.bottom - bounds.bottom
  }, [activeId])

  function toggleRead(entryId: string) {
    if (!topic) return
    try { setReading(setTopicRead(topic.id, entryId, !reading.includes(entryId))); setMessage(null) }
    catch { setMessage({ area: entryId, text: '已读标记未能保存。请检查当前浏览器或设备是否允许本地存储，内容仍可继续阅读。' }) }
  }
  const mail = topic && siteCompliance.feedbackEmail ? `mailto:${siteCompliance.feedbackEmail}?subject=${encodeURIComponent(`专题阅读反馈：${topic.title}`)}&body=${encodeURIComponent(`专题：${topic.title}\n链接：${PUBLIC_SITE_URL.replace(/\/$/, '') + topicPath(topic.id)}\n\n我想反馈：\n依据或建议：\n\n无需提供姓名或其他个人信息。`)}` : ''

  if (id && !topic) return <Shell active='topics'><Main className='container explore-main'><Heading className='page-title serif'>暂未找到这篇专题</Heading><Button className='text-link' href='/topics/' onClick={() => openPage('topics')}>浏览全部人物专题</Button></Main></Shell>
  return <Shell active='topics'><Main className={`container topics-main ${topic ? 'topic-reader' : 'topic-index-page'}`} ref={root}>
    {!topic ? <>
      <View className='topic-index-heading'>
        {process.env.TARO_ENV === 'h5' && <ScrollLandscape province='安徽' />}
        <Heading className='page-title serif'>人物专题</Heading>
        <Paragraph>从一个主题出发，读懂人物与时代。</Paragraph>
      </View>
      <View className='topic-cover'><Bookplate /><FeaturedTopic /></View>
      <Heading2 className='topic-shelf-title serif'>更多专题</Heading2>
      <View className='topic-shelf'><TopicLinks items={topics.filter(item => item !== featuredTopic)} /></View>
    </> : <>
      <View className='topic-heading'>
        <Bookplate />
        <View className='topic-heading-nav'>
          <Button className='text-link topic-back' href='/topics/' onClick={() => openPage('topics')}><Icon name='back' />人物专题</Button>
          <Text className='scope-note'>{topic.entries.length}位人物 · 约{topic.readMinutes}分钟</Text>
        </View>
        <Heading className='page-title serif'>{topic.title}</Heading>
        <Paragraph className='topic-intro'>{topic.subtitle}</Paragraph>
        {reading.length > 0 && <Button className='text-link topic-resume' href={`${topicPath(topic.id)}#topic-entry-${(nextUnread || topic.entries[0]).id}`} aria-label={nextUnread ? `从未标记的章节继续阅读：${nextUnread.name}` : '从第一位人物重新阅读'} onClick={() => jump((nextUnread || topic.entries[0]).id)}>{nextUnread ? `继续阅读：${nextUnread.name}` : '从头重读'}<Icon name='arrow' /></Button>}
      </View>
      <View className='topic-reading-layout'>
        <Nav className={`topic-directory ${directoryExpanded ? 'is-expanded' : 'is-collapsed'}`} aria-label='专题人物目录' onKeyDown={event => {
          if (event.key === 'Escape' && directoryExpanded) {
            setDirectoryExpanded(false)
            root.current?.querySelector<HTMLElement>('.topic-directory-toggle')?.focus()
          }
        }}>
          <Heading2 id='topic-directory-title' tabIndex={-1} className='topic-directory-title serif'>人物目录</Heading2>
          <Button className='topic-directory-toggle' aria-controls='topic-directory-panel' aria-expanded={directoryExpanded} onClick={() => setDirectoryExpanded(value => !value)}>
            <Text>目录</Text><Text className='topic-current-name'>{activeEntry?.name}</Text><Icon name='down' />
          </Button>
          <View className='topic-directory-panel' id='topic-directory-panel'>
            <Paragraph className='topic-progress' aria-live='polite'>已标记读过 {reading.length} / {topic.entries.length} 节</Paragraph>
            <View className='topic-directory-names'>{entries.map(({ entry, archive }) => <Button key={entry.id} className={`topic-directory-link ${activeId === entry.id ? 'is-current' : ''}`} href={`${topicPath(topic.id)}#topic-entry-${entry.id}`} onClick={() => jump(entry.id)} aria-current={activeId === entry.id ? 'location' : undefined} aria-label={`${entry.name}${reading.includes(entry.id) ? '，已标记读过' : ''}`}>
              {process.env.TARO_ENV === 'h5' && archive && <Portrait className='topic-directory-photo' src={archive.portrait} name={archive.name} />}
              <Text>{entry.name}</Text>{reading.includes(entry.id) && <Icon name='check' />}
            </Button>)}</View>
            <Disclosure className='topic-reading-records'><Summary className='topic-sources-toggle'>阅读记录<Icon name='down' /></Summary><Box className='topic-record-content'><Paragraph className='scope-note'>已读由你标记，仅保存在当前设备。继续阅读会打开第一个未标记的章节。</Paragraph>{reading.length > 0 && <Button className='text-link topic-reset' onClick={() => { try { resetTopicReading(topic.id); setReading([]); setMessage(null) } catch { setMessage({ area: 'directory', text: '暂时无法清除已读标记，请稍后重试。' }) } }}>清除本专题已读标记</Button>}{message?.area === 'directory' && <Paragraph role='alert' className='topic-message'>{message.text}</Paragraph>}</Box></Disclosure>
          </View>
        </Nav>
        <View className='topic-article'>
          {entries.map(({ entry, archive }) => {
            const references = new Map<string, number[]>()
            entry.paragraphs.forEach((paragraph, index) => paragraph.sourceUrls.forEach(url => references.set(url, [...(references.get(url) || []), index + 1])))
            return <Box className='topic-entry' key={`${topic.id}-${entry.id}`}>
              <View className='topic-entry-heading'>
                {archive && <Portrait className='topic-portrait' src={archive.portrait} name={archive.name} />}
                <View><Heading2 id={`topic-entry-${entry.id}`} tabIndex={-1} className='topic-person-name serif'>{entry.name}</Heading2><Heading3 className='topic-focus serif'>{entry.focus}</Heading3></View>
              </View>
              {archive?.pendingFields?.length ? <Paragraph className='historical-note'>档案部分资料待核实，请查阅完整档案中的差异说明。</Paragraph> : null}
              {entry.connection && <Paragraph className='topic-place'><Text className='detail-label'>{entry.connection.kind}</Text>{entry.connection.place}</Paragraph>}
              {entry.paragraphs.map((paragraph, index) => <Paragraph className='topic-paragraph topic-prose serif' key={index}>{paragraph.text}</Paragraph>)}
              {!!entry.pendingFields.length && <Box className='historical-note'><Text className='historical-note-title'>资料待核实</Text><Paragraph>{entry.fieldNote}</Paragraph><View className='topic-citations'>{entry.fieldSourceUrls?.map(url => <Button key={url} className='text-link' href={url} onClick={() => openSource(url)}>{sourceTitle(url)}<Icon name='external' /></Button>)}</View></Box>}
              <Disclosure className='topic-references'>
                <Summary className='topic-sources-toggle'>资料{entry.milestones.length ? '与年表' : '出处'}<Text className='topic-source-count'>{references.size}项来源</Text><Icon name='down' /></Summary>
                <Box className='topic-reference-list'>
                  {[...references].map(([url, paragraphs]) => <Box key={url} className='topic-reference-row'><Text>第{paragraphs.join('、')}段</Text><Button className='text-link' href={url} onClick={() => openSource(url)} aria-label={`${entry.name}第${paragraphs.join('、')}段资料出处：${sourceTitle(url)}`}>{sourceTitle(url)}<Icon name='external' /></Button></Box>)}
                  {!!entry.milestones.length && <Box className='topic-milestones' aria-label={`${entry.name}的关键节点`}>{entry.milestones.map((milestone, index) => <View className='topic-milestone' key={index}><Text className='topic-milestone-label'>{milestone.label}</Text><Paragraph>{milestone.text}<Button className='text-link' href={milestone.sourceUrl} onClick={() => openSource(milestone.sourceUrl)} aria-label={`${entry.name}${milestone.label}节点的出处`}>出处</Button></Paragraph></View>)}</Box>}
                </Box>
              </Disclosure>
              <View className='topic-entry-actions'>
                {archive && <Button className='text-link topic-archive-link' href={pageHref('person', `id=${archive.id}`)} onClick={() => openPage('person', `id=${archive.id}`)}>完整人物档案<Icon name='external' /></Button>}
                <Button className='text-link topic-mark-read' aria-pressed={reading.includes(entry.id)} onClick={() => toggleRead(entry.id)}>{reading.includes(entry.id) ? '已读这一节' : '标记读过'}{reading.includes(entry.id) && <Icon name='check' />}</Button>
                <Disclosure className='topic-more'><Summary className='topic-sources-toggle'>更多<Icon name='down' /></Summary><Box className='topic-more-content'>
                  {archive && topic.id === 'marshals' && <Button className='text-link' href={pageHref('card', `id=${archive.id}`)} onClick={() => openPage('card', `id=${archive.id}`)}>制作纪念卡<Icon name='arrow' /></Button>}
                  <Button className='text-link' href={`${topicPath(topic.id)}#topic-directory-title`} onClick={() => { setDirectoryExpanded(true); jumpTo('topic-directory-title') }}>返回人物目录</Button>
                  <Paragraph className='topic-question'>{entry.question}</Paragraph>
                  {entry.relatedEntries?.map(relation => {
                    const target = topic.entries.find(item => item.id === relation.id)
                    return target && <Box className='topic-related' key={relation.id}><Paragraph>{relation.reason}</Paragraph><Button className='text-link' href={`${topicPath(topic.id)}#topic-entry-${target.id}`} onClick={() => jump(target.id)}>联读：{target.name}<Icon name='arrow' /></Button><View className='topic-citations'>{relation.sourceUrls.map((url, index) => <Button key={url} className='text-link' href={url} onClick={() => openSource(url)} aria-label={`${entry.name}与${target.name}联读依据${index + 1}`}>联读依据{index + 1}<Icon name='external' /></Button>)}</View></Box>
                  })}
                </Box></Disclosure>
              </View>
              {message?.area === entry.id && <Paragraph role='alert' className='topic-message'>{message.text}</Paragraph>}
            </Box>
          })}
          <View className='topic-finish'><Heading2 className='section-title serif'>接着读</Heading2><TopicLinks items={relatedTopics(topic)} /></View>
          <View className='topic-colophon'>
            <Disclosure className='topic-about'><Summary className='topic-sources-toggle'>专题说明<Icon name='down' /></Summary><Box className='topic-about-content'><Paragraph>{topic.intro}</Paragraph>{topic.scopeNote && <Paragraph>{topic.scopeNote}</Paragraph>}<Paragraph className='scope-note'>内容更新于{topic.updatedAt}。</Paragraph></Box></Disclosure>
            {mail && <Link className='text-link topic-feedback-link' href={mail}>反馈这篇专题<Icon name='external' /></Link>}
            {topic.id === 'marshals' && process.env.TARO_ENV === 'h5' && <Button className='text-link topic-atlas-link' href='/topics/atlas/' onClick={() => openPage('atlas')}>时空导览<Icon name='pin' /></Button>}
          </View>
        </View>
      </View>
    </>}
  </Main></Shell>
}
