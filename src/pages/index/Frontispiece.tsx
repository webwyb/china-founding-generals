import { useEffect, useState } from 'react'
import { BRAND_NAME, BRAND_TAGLINE } from '../../services/brand'
import { getProvinceLandscape } from '../../data/landscapes'
import { openPage } from '../../components/Shell'
import Icon from '../../components/Icon'
import Button from '../../components/Button'
import Landscape from '../../components/Landscape'

const paintings = ['北京', '安徽', '广西', '四川'].map(province => getProvinceLandscape(province)!)

function Flight() {
  return <svg className='scroll-flight' viewBox='0 0 270 105' aria-hidden='true' focusable='false'>
    <path d='M3 62q12 1 17 7 3-10 21-16-13 9-16 18l-5 3Q13 67 3 62M66 54q7 1 11 4 2-6 15-12-10 7-11 13l-4 3zM100 78q10-2 17 1 4-9 20-12-13 5-16 14l-4 2zM104 24q10 0 17 6 1-13 25-26-17 13-21 28l-5 3zM158 50q10-1 16 2 7-10 22-11-14 3-19 13l-3 2zM208 30q6-1 10 2 3-7 11-9-5 3-9 10l-2 1zM239 12q5-1 9 2 2-6 10-10-6 5-8 11l-2 1z'/>
  </svg>
}

export default function Frontispiece() {
  const [index, setIndex] = useState(0)
  const [target, setTarget] = useState(0)
  const [failed, setFailed] = useState(false)
  const scene = paintings[index]
  const turn = (step: number) => setTarget(current => (current + step + paintings.length) % paintings.length)

  // Keep the displayed landscape and its credit together, even on a slow connection.
  useEffect(() => {
    if (target === index) return
    let active = true
    setFailed(false)
    const next = new Image()
    next.src = paintings[target].image
    next.decode().then(() => { if (active) setIndex(target) }).catch(() => {
      if (active) { setFailed(true); setTarget(index) }
    })
    return () => { active = false }
  }, [target, index])

  return <div className='home-flow-copy'>
    <div className={`museum-panorama scene-${scene.id}`}>
      <Landscape key={scene.id} landscape={scene} eager />
      <span className='scroll-sun' aria-hidden='true' />
      <Flight />
    </div>
    <div className='museum-inscription'>
      <div className='home-flow-intro serif'><span aria-hidden='true' />开国将帅数字纪念馆</div>
      <div className='museum-lettering'><h1 className='home-flow-title'>{BRAND_NAME}</h1><span className='museum-stamp serif' aria-hidden='true'>铭记</span></div>
      <p className='home-flow-description serif'>{BRAND_TAGLINE}</p>
      <div className='museum-actions'>
        <Button className='primary-button home-flow-enter' href='/generals/' onClick={() => openPage('explore')}><Icon name='book' />浏览将帅名录</Button>
        <Button className='outline-button home-marshals' href='/topics/marshals/' onClick={() => openPage('topics', 'id=marshals')}>十位元帅专题<Icon name='arrow' /></Button>
      </div>
    </div>
    <div className='museum-paging' role='group' aria-label='山河画卷'>
      <span className='museum-place' aria-live='polite' aria-atomic='true'>
        <Icon name='pin' />{scene.province} · {scene.landmark}<span>AI生成景观</span>
      </span>
      {failed && <span className='scroll-notice' role='status'>画卷未能载入，请重试</span>}
      {target !== index && <span className='scroll-notice' role='status'>正在载入画卷…</span>}
      <Button className='scroll-turn' aria-label='上一幅山河画卷' onClick={() => turn(-1)}><Icon name='prev' /></Button>
      <Button className='scroll-turn' aria-label='下一幅山河画卷' onClick={() => turn(1)}><Icon name='next' /></Button>
    </div>
  </div>
}
