import { useEffect, useRef, useState } from 'react'
import type { TerrainGrid, TerrainPlace } from '../services/terrainGeometry'
import type { TerrainCameraAction, TerrainSceneController, TerrainViewPreset } from '../services/webglTerrain'

export type { TerrainCameraAction, TerrainViewPreset } from '../services/webglTerrain'
interface Props {
  grid: TerrainGrid
  places: TerrainPlace[]
  activeId: string
  exaggeration: 1 | 2
  profileT: number
  viewPreset: TerrainViewPreset
  cameraAction?: TerrainCameraAction
  onSelect: (id: string) => void
  onUnavailable?: () => void
  onReady?: () => void
}

/** The 3D runtime is loaded only when this active view is mounted. Nothing
 * from Three.js executes during static rendering or enters the mini page. */
export default function TerrainWebGL(props: Props) {
  const wrapper = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), labels = useRef<HTMLDivElement>(null)
  const controller = useRef<TerrainSceneController | null>(null)
  const latest = useRef(props)
  latest.current = props
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  useEffect(() => {
    let current = true
    setStatus('loading')
    const fail = () => {
      if (!current) return
      controller.current?.dispose(); controller.current = null
      setStatus('unavailable'); latest.current.onUnavailable?.()
    }
    void Promise.all([import('three'), import('three/addons/controls/OrbitControls.js'), import('../services/webglTerrain')]).then(([three, { OrbitControls }, { createTerrainScene }]) => {
      if (!current || !host.current || !labels.current || !wrapper.current) return
      controller.current = createTerrainScene({
        three, OrbitControls, host: host.current, labels: labels.current, wrapper: wrapper.current,
        grid: props.grid, places: props.places, state: latest.current,
        onSelect: id => latest.current.onSelect(id),
        onReady: () => { if (current) { setStatus('ready'); latest.current.onReady?.() } },
        onUnavailable: fail
      })
    }).catch(fail)
    return () => { current = false; controller.current?.dispose(); controller.current = null }
  }, [props.grid, props.places])
  useEffect(() => { controller.current?.update(props) }, [props.activeId, props.exaggeration, props.profileT, props.viewPreset, props.cameraAction])
  return <div ref={wrapper} className='terrain-webgl' style={{ position: 'relative', width: '100%', height: 'var(--terrain-height, 420px)' }}>
    <div ref={host} className='terrain-webgl-scene' style={{ position: 'absolute', inset: 0 }} hidden={status === 'unavailable'} />
    <div ref={labels} className='terrain-webgl-label-layer' style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }} hidden={status === 'unavailable'} />
    {status === 'loading' && <p className='terrain-webgl-status' role='status'>正在准备可交互地形…</p>}
    {status === 'unavailable' && <p className='terrain-webgl-status' role='status'>三维暂不可用，仍可阅读平面地形、地点和高程剖面。</p>}
  </div>
}
