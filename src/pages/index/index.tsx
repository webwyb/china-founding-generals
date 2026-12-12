import { useState } from 'react'
import { useShareAppMessage } from '@tarojs/taro'
import { Text, View } from '@tarojs/components'
import { homeTopics } from '../../data/topics'
import { people } from '../../data/people'
import { homeStory } from '../../data/homeStory'
import { portraitWallPeople } from '../../data/portraitWall'
import { getProvinceLandscape } from '../../data/landscapes'
import { BRAND_ICON } from '../../services/brand'
import { pageHref, personPath } from '../../services/personLinks'
import { usePageMetadata } from '../../seo/usePageMetadata'
import { Heading, Heading2, Inline, Main, Paragraph, Section } from '../../components/Html'
import Shell, { openPage } from '../../components/Shell'
import Button from '../../components/Button'
import Icon from '../../components/Icon'
import Portrait from '../../components/Portrait'
import PortraitWall from '../../components/PortraitWall'
import { TopicLinks } from '../../components/TopicLinks'
import Frontispiece from './Frontispiece'
import Landscape from '../../components/Landscape'

const provinceCounts = new Map<string, number>()
for (const person of people) provinceCounts.set(person.province, (provinceCounts.get(person.province) || 0) + 1)
const provinces = [...provinceCounts.keys()].filter(province => getProvinceLandscape(province)).sort((a, b) => provinceCounts.get(b)! - provinceCounts.get(a)!).slice(0, 6)
const story = { ...people.find(person => person.id === homeStory.id)!, tagline: homeStory.title, story: homeStory.body }

export default function Index() {
  usePageMetadata('index')
  useShareAppMessage(() => ({ title: '名在山河｜名字留在山河，记忆有其来处。', path: '/pages/index/index', imageUrl: BRAND_ICON }))
  const [selected, setSelected] = useState(portraitWallPeople[0])
  return <Shell showTagline={false}><Main className='home-front'>
    <Section className='home-flow-hero'>
      {process.env.TARO_ENV === 'h5' ? <Frontispiece /> : <View className='home-flow-copy'>
        <Text className='home-flow-intro'>开国将帅数字纪念馆</Text>
        <Heading className='home-flow-title serif'>名字留在山河，<Inline>记忆有其来处。</Inline></Heading>
        <Paragraph className='home-flow-description'>从一张面孔，走近一个名字。<Inline>再从一个名字，读到他的来路。</Inline></Paragraph>
        <Button className='primary-button home-flow-enter' href='/generals/' onClick={() => openPage('explore')}>寻找一个名字<Icon name='search' /></Button>
        <Text className='home-flow-scope'>完整姓名名录收录 {people.length.toLocaleString()} 位开国将帅</Text>
      </View>}
      <PortraitWall onSelect={setSelected} />
      <View className='home-flow-selected'>
        <View className='home-selected-heading'><Text className='home-selected-name serif'>{selected.name}</Text><Text className='home-selected-rank'>{selected.rank}</Text><Button className='text-link' href={personPath(selected.id)} onClick={() => openPage('person', `id=${selected.id}`)}>走近这位人物<Icon name='arrow' /></Button></View>
        <Text className='home-selected-description'>{selected.tagline}</Text>
      </View>
    </Section>

    <Section className='home-story' aria-labelledby='home-story-title'>
      <View className='home-story-portrait'><Portrait className='home-story-photo' src={story.portrait} name={story.name} /></View>
      <View className='home-story-copy'>
        <View className='home-story-heading'><Text className='home-section-note'>人物故事</Text><Heading2 id='home-story-title' className='home-story-title serif'>{story.tagline}</Heading2></View>
        <Paragraph className='home-story-text'>{story.story}</Paragraph>
        <Button className='text-link' href={personPath(story.id)} onClick={() => openPage('person', `id=${story.id}`)}>阅读李贞的档案与资料来源<Icon name='arrow' /></Button>
      </View>
    </Section>

    <Section className='home-reading' aria-labelledby='home-reading-title'>
      <View className='home-section-heading'><Heading2 id='home-reading-title' className='home-section-title serif'>沿着专题，继续读</Heading2><Button className='text-link' href='/topics/' onClick={() => openPage('topics')}>全部人物专题<Icon name='arrow' /></Button></View>
      <TopicLinks items={homeTopics.slice(0, 2)} />
      {process.env.TARO_ENV === 'h5' && <Button className='text-link home-flow-atlas' href='/topics/atlas/' onClick={() => openPage('atlas')}><Icon name='compass' /><span>沿着年份与地点，走进时空导览</span><Icon name='arrow' /></Button>}
    </Section>

    <Section className='home-origins' aria-labelledby='home-origins-title'>
      <View className='home-origins-copy'><Heading2 id='home-origins-title' className='home-section-title serif'>从你的家乡出发</Heading2><Paragraph>看看哪些名字，与你来自同一片土地。</Paragraph><Button className='text-link' href={pageHref('explore', 'focus=hometown')} onClick={() => openPage('explore', 'focus=hometown')}>选择更多地方<Icon name='arrow' /></Button></View>
      <View className='home-origin-links'>{provinces.map(province => <Button key={province} className='home-origin-link' href={pageHref('explore', `province=${encodeURIComponent(province)}`)} onClick={() => openPage('explore', `province=${encodeURIComponent(province)}`)}>
        {process.env.TARO_ENV === 'h5' && <Landscape landscape={getProvinceLandscape(province)!} />}
        <Text className='serif'>{province}</Text><Icon name='arrow' />
      </Button>)}</View>
      {process.env.TARO_ENV === 'h5' && <span className='home-origin-credit'>背景景观由AI生成</span>}
    </Section>
  </Main></Shell>
}
