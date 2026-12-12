import { getProvinceLandscape } from '../data/landscapes'
import Landscape from './Landscape'

/** A chapter frontispiece. The caption identifies the artwork independently of the text. */
export default function ScrollLandscape({ province }: { province: string }) {
  const scene = getProvinceLandscape(province)
  if (process.env.TARO_ENV !== 'h5' || !scene) return null
  return <span className='scroll-landscape'>
    <Landscape landscape={scene} eager />
    <span className='scroll-credit'>{scene.province} · {scene.landmark}　AI生成景观</span>
  </span>
}
