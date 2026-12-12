import { Box, Inline, Heading, Paragraph } from '../../components/Html'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Input, Text, View } from '@tarojs/components'
import Taro, { useDidShow, usePageScroll, useReachBottom, useRouter, useShareAppMessage } from '@tarojs/taro'
import Button from '../../components/Button'
import Icon from '../../components/Icon'
import Landscape from '../../components/Landscape'
import ScrollLandscape from '../../components/ScrollLandscape'
import Shell from '../../components/Shell'
import PersonTile from '../../components/PersonTile'
import { people } from '../../data/people'
import { getProvinceLandscape } from '../../data/landscapes'
import { getRemembered } from '../../services/collection'
import { defaultCatalogueState, readCatalogueState, saveCatalogueState, type CatalogueState } from '../../services/catalogueState'
import { applyCatalogueFilters, filterPeople, provinceFacets, regionFromQuery } from '../../services/catalogue'
import { usePageMetadata } from '../../seo/usePageMetadata'
import { useCatalogueSearch } from '../../services/useCatalogueSearch'
import { personPath } from '../../services/personLinks'

const ranks = ['全部', '元帅', '大将', '上将', '中将', '少将']
const provinces = Array.from(new Set(people.map(person => person.province)))
const layouts = [
  { mode: 'gallery', label: '肖像', path: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z' },
  { mode: 'list', label: '列表', path: 'M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12' },
] as const

export default function Explore() {
  const { params } = useRouter()
  const [state, setState] = useState<CatalogueState>(() => {
    if (params.focus === 'search' || params.focus === 'remembered') {
      return { ...defaultCatalogueState, rememberedOnly: params.focus === 'remembered' }
    }
    if (params.province) {
      return { ...defaultCatalogueState, province: regionFromQuery(params.province, provinces) }
    }
    const saved = readCatalogueState()
    return { ...saved, province: provinces.includes(saved.province) ? saved.province : '全部' }
  })
  const [provinceExpanded, setProvinceExpanded] = useState(false)
  const [remembered, setRemembered] = useState(getRemembered)
  const firstShow = useRef(true)
  const catalogueRoot = useRef<HTMLDivElement>(null)
  const loadTrigger = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const scrollPosition = useRef(state.scrollTop)
  const returnFocusId = useRef(state.returnFocusId)
  const restoring = useRef(true)
  const focusNewBatch = useRef<number | null>(null)
  const [searchDraft, setSearchDraft] = useState(state.search)
  const search = useCatalogueSearch(state.search)
  const composing = useRef(false)
  const current = useRef(state)
  current.current = state
  // Keep this visit's return position in memory; never persist filter tabs.
  useEffect(() => {
    saveCatalogueState({ ...current.current, scrollTop: scrollPosition.current, returnFocusId: returnFocusId.current })
  }, [state])
  useEffect(() => {
    if (process.env.TARO_ENV !== 'h5' || (!params.province && !params.focus)) return
    // Header and home links are entry hints, not saved filter state. Consume the
    // hint so refreshing this catalogue also starts at “全部”.
    const url = new URL(window.location.href)
    url.searchParams.delete('province'); url.searchParams.delete('focus')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }, [])
  useEffect(() => {
    if (process.env.TARO_ENV !== 'h5') return
    const page = catalogueRoot.current?.closest<HTMLElement>('.taro_page')
    let timer: ReturnType<typeof setTimeout>
    const save = () => saveCatalogueState({ ...current.current, scrollTop: scrollPosition.current, returnFocusId: returnFocusId.current })
    const onScroll = () => {
      if (restoring.current || !catalogueRoot.current?.getClientRects().length) return
      scrollPosition.current = Math.max(window.scrollY, page?.scrollTop || 0)
      clearTimeout(timer)
      timer = setTimeout(save, 180)
    }
    const onPageHide = () => { clearTimeout(timer); save() }
    page?.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pagehide', onPageHide)
    return () => {
      clearTimeout(timer); save()
      page?.removeEventListener('scroll', onScroll)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [])
  usePageMetadata('explore')
  useDidShow(() => {
    const focusHometown = firstShow.current && params.focus === 'hometown'
    const focusSearch = firstShow.current && params.focus === 'search'
    restoring.current = true
    setRemembered(getRemembered())
    if (process.env.TARO_ENV === 'h5' && (!firstShow.current || (!params.province && !params.focus))) {
      const saved = readCatalogueState()
      const active = current.current
      if (saved.search === active.search && saved.province === active.province && saved.rank === active.rank && saved.rememberedOnly === active.rememberedOnly && saved.display === active.display) {
        scrollPosition.current = saved.scrollTop
      }
    }
    if (process.env.TARO_ENV === 'h5') requestAnimationFrame(() => requestAnimationFrame(() => {
      if (focusHometown) document.getElementById('province-filter')?.scrollIntoView({ block: 'center' })
      else {
        void Taro.pageScrollTo({ scrollTop: scrollPosition.current, duration: 0 })
        if (focusSearch) searchInput.current?.focus({ preventScroll: true })
        else if (returnFocusId.current) catalogueRoot.current?.querySelector<HTMLElement>(`.person-tile[href="${personPath(returnFocusId.current)}"]`)?.focus({ preventScroll: true })
      }
      restoring.current = false
    }))
    if (process.env.TARO_ENV === 'weapp') void Taro.nextTick(() => { void Taro.pageScrollTo({ scrollTop: scrollPosition.current, duration: 0 }); restoring.current = false })
    firstShow.current = false
  })
  usePageScroll(({ scrollTop }) => { if (process.env.TARO_ENV === 'weapp' && !restoring.current) { scrollPosition.current = scrollTop; saveCatalogueState({ ...current.current, scrollTop }) } })
  useReachBottom(() => { if (process.env.TARO_ENV === 'weapp') setState(previous => ({ ...previous, visibleCount: Math.min(previous.visibleCount + 24, filtered.length) })) })
  const filtered = useMemo(() => filterPeople(people, state, remembered, search.index), [state.rank, state.province, state.search, state.rememberedOnly, remembered, search.index])
  const regions = useMemo(() => provinceFacets(people, state, remembered, search.index), [state.rank, state.search, state.rememberedOnly, remembered, search.index])
  const visiblePeople = filtered.slice(0, state.visibleCount)
  const hasMore = visiblePeople.length < filtered.length
  useEffect(() => {
    if (process.env.TARO_ENV !== 'h5' || !hasMore || !loadTrigger.current || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting) || restoring.current || document.activeElement?.closest('.load-more-section')) return
      observer.disconnect()
      setState(previous => ({ ...previous, visibleCount: Math.min(previous.visibleCount + 24, filtered.length) }))
    }, { root: catalogueRoot.current?.closest('.taro_page'), rootMargin: '0px 0px 480px 0px' })
    observer.observe(loadTrigger.current)
    return () => observer.disconnect()
  }, [state.visibleCount, filtered])
  useEffect(() => {
    if (focusNewBatch.current === null) return
    const firstNew = catalogueRoot.current?.querySelectorAll<HTMLElement>('.directory-grid .person-tile')[focusNewBatch.current]
    focusNewBatch.current = null
    if (process.env.TARO_ENV !== 'h5') return
    firstNew?.focus({ preventScroll: true })
  }, [state.visibleCount])
  const regionOptions = state.province !== '全部' && !regions.some(item => item.province === state.province)
    ? [...regions, { province: state.province, count: 0 }] : regions
  const collapsedProvinces = regionOptions.filter((item, index) => index < 6 || item.province === state.province)
  const visibleProvinces = provinceExpanded ? regionOptions : collapsedProvinces
  const landscape = getProvinceLandscape(state.province)
  const noMemories = state.rememberedOnly && !remembered.length
  const coverProvince = state.province === '全部' && (!state.rememberedOnly || noMemories) && !state.search.trim() ? '山东' : landscape?.province
  const display = state.display || 'gallery'
  const resultsTitle = state.rememberedOnly ? '我的铭记'
    : state.province === '全部' ? (state.rank === '全部' ? '人物档案' : `${state.rank}名录`)
    : landscape ? `${state.province}的${state.rank === '全部' ? '名字' : state.rank}` : state.province
  function change(value: Partial<CatalogueState>) {
    scrollPosition.current = 0
    returnFocusId.current = undefined
    if (value.search !== undefined) setSearchDraft(value.search)
    setState(previous => applyCatalogueFilters(people, previous, value, remembered))
  }
  function reset() { scrollPosition.current = 0; returnFocusId.current = undefined; setSearchDraft(''); setState({ ...defaultCatalogueState, display }) }
  function capturePosition(id: string) {
    returnFocusId.current = id
    const page = process.env.TARO_ENV === 'h5' ? catalogueRoot.current?.closest<HTMLElement>('.taro_page') : null
    scrollPosition.current = process.env.TARO_ENV === 'h5' ? Math.max(window.scrollY, page?.scrollTop || 0) : scrollPosition.current
    saveCatalogueState({ ...current.current, scrollTop: scrollPosition.current, returnFocusId: id })
  }
  const hasFilters = state.rank !== '全部' || state.province !== '全部' || !!state.search
  useShareAppMessage(() => ({ title: '名在山河｜寻找家乡的开国将帅', path: '/pages/explore/index' }))
  return <Shell active='explore'>
    <Box className={`container explore-main catalogue-page${noMemories ? ' catalogue-no-memories' : ''}`} ref={catalogueRoot} role='main'>
      {process.env.TARO_ENV === 'h5' ? <Box className='explore-intro'>
        {coverProvince && <ScrollLandscape province={coverProvince} />}
        <Heading className='page-title serif'>将帅名录</Heading>
        <Paragraph className='page-description'>每一个名字，都值得被记住。</Paragraph>
      </Box> : <View className='explore-intro'><View><Text className='eyebrow'>开国将帅名录</Text><Heading className='page-title serif'>每一个名字，<Inline className='mobile-block'>都值得被记住。</Inline></Heading><Text className='page-description'>从姓名与家乡出发，走近 {people.length.toLocaleString()} 位将帅的人生。</Text></View><Text className='catalogue-inscription serif'>铭记来路</Text></View>}
      <View className='catalogue-tools'>
        <View className='catalogue-tabs'>
          <Button className={state.rememberedOnly ? '' : 'selected'} aria-pressed={!state.rememberedOnly} onClick={() => change({ rememberedOnly: false })}>全部名录<Text>{people.length.toLocaleString()}</Text></Button>
          <Button className={state.rememberedOnly ? 'selected' : ''} aria-pressed={state.rememberedOnly} onClick={() => change({ rememberedOnly: true })}><Icon name='bookmark' />我的铭记<Text>{remembered.length}</Text></Button>
        </View>
        <View className='search-bar' id='catalogue-search'>
          <Icon name='search' />
          {process.env.TARO_ENV === 'h5' ? <input ref={searchInput} type='search' onFocus={search.warm} className='search-input' value={searchDraft}
            onChange={event => { setSearchDraft(event.target.value); if (!composing.current) change({ search: event.target.value }) }}
            onCompositionStart={() => { composing.current = true }}
            onCompositionEnd={event => { composing.current = false; change({ search: event.currentTarget.value }) }}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }}
            placeholder='搜索姓名、家乡或生平关键词' maxLength={100} enterKeyHint='search' autoComplete='off' aria-label='搜索姓名、家乡或生平' />
            : <Input className='search-input' value={state.search} onInput={event => change({ search: event.detail.value })} placeholder='搜索姓名、家乡或关键词' maxlength={100} confirmType='search' aria-label='搜索姓名、家乡或生平' />}
          {searchDraft && <Button className='search-clear' aria-label='清空搜索' onClick={() => { change({ search: '' }); searchInput.current?.focus({ preventScroll: true }) }}><Icon name='close' /></Button>}
        </View>
      </View>
      <View className='directory-filters'>
        <Box className='filter-row' role='group' aria-label='军衔'>
          <Text className='filter-label'>军衔</Text>
          <View className='filter-options'>
            {ranks.map(item => <Button className={`filter-button ${state.rank === item ? 'selected' : ''}`} key={item}
              onClick={() => change({ rank: item })} aria-pressed={state.rank === item}>{item}</Button>)}
          </View>
        </Box>
        <Box className='filter-row province-filter' id='province-filter' role='group' aria-label='家乡'>
          <Text className='filter-label'>家乡</Text>
          <View className='filter-options' id='region-options'>
            <Button className={`filter-button ${state.province === '全部' ? 'selected' : ''}`}
              onClick={() => change({ province: '全部' })} aria-pressed={state.province === '全部'}>全部</Button>
            {visibleProvinces.map(({ province, count }) => <Button className={`filter-button ${state.province === province ? 'selected' : ''}`} key={province}
              onClick={() => change({ province })} aria-pressed={state.province === province}>
              {province}<Text className='region-filter-count'>{search.pending || search.error ? '…' : count}</Text>
            </Button>)}
            {regionOptions.length > collapsedProvinces.length && <Button className='region-expand-button' aria-expanded={provinceExpanded}
              aria-controls='region-options' onClick={() => setProvinceExpanded(value => !value)}
              aria-label={provinceExpanded ? '收起地区列表' : `展开全部${regionOptions.length}个地区`}>
              {provinceExpanded ? '收起' : '全部地区'}<Icon name='down' className={provinceExpanded ? 'rotated' : ''} />
            </Button>}
          </View>
        </Box>
      </View>
      {process.env.TARO_ENV !== 'h5' && landscape && <View className='directory-landscape'><Landscape landscape={landscape} /><View><Text className='directory-landscape-province serif'>{landscape.province}</Text><Text>{landscape.landmark} · 家乡山河意象</Text></View></View>}
      <View className='results-heading'>
        <Paragraph aria-live='polite'>
          <Inline className='results-title serif'>{resultsTitle}</Inline>
          <Inline className='results-count'>{search.pending ? '正在检索…' : search.error ? '检索暂未完成' : `共 ${filtered.length.toLocaleString()} 位`}</Inline>
        </Paragraph>
        {hasFilters && <Button className='clear-filters text-link' onClick={() => change({ rank: '全部', province: '全部', search: '' })}>清除筛选<Icon name='close' /></Button>}
        {process.env.TARO_ENV === 'h5' && <Box className='catalogue-layout' role='group' aria-label='名录显示方式'>
          {layouts.map(({ mode, label, path }) => <Button key={mode} aria-pressed={display === mode} aria-label={`${label}视图`}
            onClick={() => setState(previous => ({ ...previous, display: mode }))}>
            <svg className='icon' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinejoin='round' strokeLinecap='round' aria-hidden='true' focusable='false'><path d={path} /></svg>
            <Inline>{label}</Inline>
          </Button>)}
        </Box>}
      </View>
      {!noMemories && (search.pending || search.error) ? <Box className='catalogue-search-status' role='status'><Inline>{search.error || '正在检索…'}</Inline>{search.error && <Button className='text-link' onClick={search.retry}>重新检索</Button>}</Box> : filtered.length ? <>
        <View className={`directory-grid directory-${display}`}>{visiblePeople.map((person, index) => <PersonTile key={person.id} person={person} index={index} onNavigate={() => capturePosition(person.id)} />)}</View>
        <Box className='load-more-section' ref={loadTrigger}><Paragraph className='scope-note' role='status' aria-live='polite'>已呈现 {visiblePeople.length.toLocaleString()} / {filtered.length.toLocaleString()} 位{!hasMore && '，已浏览全部结果'}</Paragraph>{hasMore && <Button className='outline-button load-more-button' onClick={() => { focusNewBatch.current = visiblePeople.length; setState(previous => ({ ...previous, visibleCount: Math.min(previous.visibleCount + 24, filtered.length) })) }}>再认识 {Math.min(24, filtered.length - state.visibleCount)} 位<Icon name='down' /></Button>}<Button className='text-link return-filters' onClick={() => { if (process.env.TARO_ENV !== 'h5') { void Taro.pageScrollTo({ scrollTop: 0 }); return }; document.getElementById('catalogue-search')?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); searchInput.current?.focus({ preventScroll: true }) }}>返回搜索与筛选<Icon name='back' /></Button></Box>
      </> : <View className='empty-state'>
        <Icon name={state.rememberedOnly ? 'bookmark' : 'search'} />
        <Box role='status'>
          <Text className='empty-title serif'>{noMemories ? '还没有铭记的人物' : '暂未找到匹配的人物'}</Text>
          <Text className='empty-copy'>{noMemories ? '在人物档案中点击书签，就能在这里再次找到这个名字。' : '可缩短关键词，或清除军衔和家乡筛选后再试。'}</Text>
        </Box>
        <Button className='primary-button' onClick={reset}>浏览全部名录<Icon name='arrow' /></Button>
      </View>}
      <View className='directory-end'><View className='end-rule' /><Text>每一次认识，都是一次铭记。</Text><View className='end-rule' /></View>
    </Box>
  </Shell>
}
