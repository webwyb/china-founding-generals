import { useEffect, useRef, useState } from 'react'
import { projectTerrainPoint, terrainPosition, terrainSize, type TerrainCamera, type TerrainGrid, type TerrainPlace, type TerrainProfile } from '../services/terrainGeometry'

interface Props {
  grid: TerrainGrid
  places: TerrainPlace[]
  activeId: string
  mode: 'map' | 'terrain'
  camera: TerrainCamera
  onSelect: (id: string) => void
  analysis?: { profile: TerrainProfile; t: number }
}

/** Canvas is progressive enhancement: the adjacent native buttons and text
 * remain the complete reading interface if drawing is unavailable. */
export default function TerrainCanvas({ grid, places, activeId, mode, camera, onSelect, analysis }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hitPoints = useRef<{ id: string; x: number; y: number }[]>([])
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let context: CanvasRenderingContext2D | null = null
    try { context = canvas.getContext('2d') } catch { /* Keep the textual reading path. */ }
    if (!context) { setUnavailable(true); return }
    setUnavailable(false)
    const ctx = context
    let frame = 0
    function draw() {
      if (!canvas) return
      const bounds = canvas.getBoundingClientRect()
      if (bounds.width <= 0 || bounds.height <= 0) return
      const width = Math.max(1, bounds.width), height = Math.max(1, bounds.height)
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.fillStyle = '#e9efe7'; ctx.fillRect(0, 0, width, height)
      const size = terrainSize(grid), min = Math.min(...grid.elevations), max = Math.max(...grid.elevations)
      const surface = grid.elevations.map((elevation, index) => {
        const column = index % grid.width, row = Math.floor(index / grid.width)
        const position = { x: (column / (grid.width - 1) - 0.5) * size.x, y: elevation / 1000, z: (row / (grid.height - 1) - 0.5) * size.z }
        return position
      })
      const vertices = surface.map(position => mode === 'map' ? { x: position.x, y: position.z, depth: 0 } : projectTerrainPoint(position, camera))
      // Fit every permitted camera into a fixed geographic envelope so the
      // apparent scale stays stable while rotating; leave room for labels.
      const span = Math.hypot(size.x, size.z)
      const scale = mode === 'map' ? Math.min((width - 65) / size.x, (height - 65) / size.z)
        : Math.min((width - 65) / span, (height - 70) / (span * Math.sin(camera.tilt * Math.PI / 180) + max / 1000 * camera.exaggeration))
      const offset = mode === 'map' ? height / 2 : height / 2 + max / 1000 * camera.exaggeration * scale / 3
      const screen = (point: { x: number; y: number }) => ({ x: width / 2 + point.x * scale, y: offset + point.y * scale })
      const triangles: { indices: number[]; depth: number; elevation: number }[] = []
      for (let row = 0; row < grid.height - 1; row++) for (let column = 0; column < grid.width - 1; column++) {
        const a = row * grid.width + column, b = a + 1, c = a + grid.width, d = c + 1
        for (const indices of [[a, c, b], [b, c, d]]) triangles.push({ indices,
          depth: indices.reduce((sum, i) => sum + vertices[i].depth, 0) / 3,
          elevation: indices.reduce((sum, i) => sum + grid.elevations[i], 0) / 3 })
      }
      if (mode === 'terrain') triangles.sort((a, b) => a.depth - b.depth)
      for (const triangle of triangles) {
        const points = triangle.indices.map(index => screen(vertices[index]))
        const elevationShade = (triangle.elevation - min) / Math.max(1, max - min)
        const [a, b, c] = triangle.indices.map(index => surface[index])
        const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
        const length = Math.hypot(nx, ny, nz)
        // A fixed north-west light reveals the sampled slopes, without
        // changing any height or applying vertical exaggeration.
        const light = Math.max(0, (-0.45 * nx + 0.82 * ny - 0.35 * nz) / Math.max(length, 0.000001))
        const brightness = (79 - elevationShade * 24) * (0.73 + 0.27 * light)
        ctx.fillStyle = `hsl(${143 - elevationShade * 11} 15% ${brightness}%)`
        ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); ctx.lineTo(points[1].x, points[1].y); ctx.lineTo(points[2].x, points[2].y); ctx.closePath(); ctx.fill()
        // Same-colour stroke seals subpixel seams without decorative wireframe.
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.5; ctx.stroke()
      }
      if (analysis) {
        const projected = analysis.profile.samples.map(sample => {
          const position = terrainPosition(grid, sample.longitude, sample.latitude)
          return screen(mode === 'map' ? { x: position.x, y: position.z } : projectTerrainPoint(position, camera))
        })
        ctx.beginPath(); projected.forEach((point, index) => { if (index) ctx.lineTo(point.x, point.y); else ctx.moveTo(point.x, point.y) })
        ctx.setLineDash([5, 4]); ctx.strokeStyle = '#a23f32'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([])
        const selected = projected[Math.round(Math.max(0, Math.min(1, analysis.t)) * (projected.length - 1))]
        ctx.beginPath(); ctx.arc(selected.x, selected.y, 5, 0, Math.PI * 2); ctx.fillStyle = '#a23f32'; ctx.fill(); ctx.strokeStyle = '#f4f7f3'; ctx.lineWidth = 2; ctx.stroke()
      }
      const points = places.map(place => {
        const position = terrainPosition(grid, place.longitude, place.latitude)
        return { ...place, ...screen(mode === 'map' ? { x: position.x, y: position.z } : projectTerrainPoint(position, camera)) }
      })
      hitPoints.current = points.map(point => ({ id: point.id, x: point.x, y: point.y }))
      points.forEach((point, index) => {
        const active = point.id === activeId
        ctx.beginPath(); ctx.arc(point.x, point.y, active ? 10 : 7, 0, 2 * Math.PI)
        ctx.fillStyle = active ? '#a23f32' : '#203d43'; ctx.fill(); ctx.strokeStyle = '#f4f7f3'; ctx.lineWidth = 2; ctx.stroke()
        ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#f4f7f3'; ctx.fillText(String(index + 1), point.x, point.y)
        const name = point.name.split('（')[0]
        ctx.font = '14px system-ui, sans-serif'
        const textWidth = ctx.measureText(name).width
        const onLeft = point.x + 15 + textWidth > width - 12
        ctx.textAlign = onLeft ? 'right' : 'left'; ctx.font = '14px system-ui, sans-serif'
        const labelX = point.x + (onLeft ? -15 : 15), labelY = point.y
        ctx.strokeStyle = '#f4f7f3'; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeText(name, labelX, labelY)
        ctx.fillStyle = '#203d43'; ctx.fillText(name, labelX, labelY)
      })
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#203d43'; ctx.font = '12px system-ui, sans-serif'
      ctx.fillText(mode === 'map' ? '北 ↑' : '三维地形 · 原比例', 16, 24)
      ctx.fillText(`${Math.round(min)}—${Math.round(max)} 米 · 低海拔浅，高海拔深`, 12, height - 14)
      if (mode === 'map') {
        const target = Math.min(width / 4, 100) / scale
        const kilometres = [1, 2, 5, 10, 20, 50].filter(value => value <= target).pop() || 1
        const length = kilometres * scale, right = width - 18, left = right - length, y = height - 40
        ctx.strokeStyle = '#203d43'; ctx.lineWidth = 1
        ctx.beginPath(); ctx.moveTo(left, y - 4); ctx.lineTo(left, y); ctx.lineTo(right, y); ctx.lineTo(right, y - 4); ctx.stroke()
        ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#203d43'
        ctx.fillText(`约${kilometres}公里`, (left + right) / 2, y - 9)
      }
      canvas.dataset.rendered = mode
    }
    const resize = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw) }
    draw()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize)
    observer?.observe(canvas)
    window.addEventListener('resize', resize)
    return () => { observer?.disconnect(); window.removeEventListener('resize', resize); cancelAnimationFrame(frame) }
  }, [grid, places, activeId, mode, camera, analysis])

  return <>
    <canvas ref={canvasRef} className='journey-canvas' role='img' aria-label={`${mode === 'map' ? '井冈山地区当代地形地图，北向上' : '井冈山地区当代地形三维视图'}。范围东西约${Math.round(terrainSize(grid).x)}公里、南北约${Math.round(terrainSize(grid).z)}公里。网格海拔${Math.round(Math.min(...grid.elevations))}至${Math.round(Math.max(...grid.elevations))}米，低处颜色浅、高处深。编号和地名对应上方地点按钮；可通过这些按钮选择相同地点。`} hidden={unavailable} onClick={event => {
      const bounds = event.currentTarget.getBoundingClientRect()
      const x = event.clientX - bounds.left, y = event.clientY - bounds.top
      const closest = [...hitPoints.current].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0]
      if (closest && Math.hypot(closest.x - x, closest.y - y) <= 24) onSelect(closest.id)
    }}>地点与资料可在下方逐项阅读。</canvas>
    {unavailable && <p className='historical-note' role='status'>当前浏览器无法绘制地形，地点说明和资料出处仍可完整阅读。</p>}
  </>
}
