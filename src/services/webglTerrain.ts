import type * as Three from 'three'
import type { OrbitControls as Controls } from 'three/addons/controls/OrbitControls.js'
import { getTerrainProfile, terrainPosition, terrainSize, type TerrainGrid, type TerrainPlace } from './terrainGeometry'

export interface TerrainViewPreset { type: 'overview' | 'place' | 'profile'; revision: number }
export interface TerrainCameraAction { type: 'left' | 'right' | 'up' | 'down' | 'zoom-in' | 'zoom-out'; revision: number }
export interface TerrainSceneState {
  activeId: string
  exaggeration: 1 | 2
  profileT: number
  viewPreset: TerrainViewPreset
  cameraAction?: TerrainCameraAction
}
interface Options {
  three: typeof Three
  OrbitControls: typeof Controls
  host: HTMLDivElement
  labels: HTMLDivElement
  wrapper: HTMLDivElement
  grid: TerrainGrid
  places: TerrainPlace[]
  state: TerrainSceneState
  onSelect: (id: string) => void
  onReady: () => void
  onUnavailable: () => void
}
export interface TerrainSceneController { update: (state: TerrainSceneState) => void; dispose: () => void }

/** Real, locally frozen DEM positions in kilometres. The baseline is a model
 * boundary, not an interpretation of underground geology. */
export function createTerrainScene(options: Options): TerrainSceneController {
  const { three: T, host, labels, wrapper, grid, places } = options
  const size = terrainSize(grid), maximum = Math.max(...grid.elevations) / 1000
  const minimum = Math.min(...grid.elevations) / 1000
  const baseline = Math.min(0, minimum - 0.2)
  const scene = new T.Scene()
  scene.background = new T.Color('#e9efe7')
  const camera = new T.PerspectiveCamera(43, 1, 0.02, 600)
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = T.SRGBColorSpace
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.9
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.localClippingEnabled = true
  const canvas = renderer.domElement
  canvas.className = 'terrain-webgl-canvas'
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none'
  canvas.tabIndex = 0
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', '井冈山地区交互式三维地形。拖动旋转，滚轮或双指缩放；也可使用图外的地点、视角和缩放按钮。朱砂线表示地理直线的高程剖面测线，不是历史行军路线。')
  host.append(canvas)
  let controls: Controls | undefined
  let observer: ResizeObserver | undefined
  let frame = 0, disposed = false, ready = false, renders = 0, width = 0, height = 0
  let state = { ...options.state }
  const geometries: Three.BufferGeometry[] = [], materials: Three.Material[] = [], shadows: Three.LightShadow[] = []
  const clippedMaterials: Three.Material[] = []
  let sectionMaterial: Three.MeshBasicMaterial | undefined
  let sectionPlane: Three.Plane | undefined
  const geometry = <G extends Three.BufferGeometry>(value: G): G => { geometries.push(value); return value }
  const material = <M extends Three.Material>(value: M): M => { materials.push(value); return value }
  const region = new T.Group()
  scene.add(region)
  const pointer = new T.Vector2(), raycaster = new T.Raycaster()
  const world = new T.Vector3()
  const north = document.createElement('div')
  north.className = 'terrain-webgl-north'; north.setAttribute('role', 'img'); north.setAttribute('aria-label', '北向，随当前视角变化')
  north.style.cssText = 'position:absolute;right:12px;bottom:12px;width:44px;height:52px;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none'
  const northArrow = document.createElement('span'); northArrow.className = 'terrain-webgl-north-arrow'; northArrow.textContent = '↑'; northArrow.setAttribute('aria-hidden', 'true')
  northArrow.style.cssText = 'display:block;transform-origin:center'
  const northName = document.createElement('span'); northName.className = 'terrain-webgl-north-name'; northName.textContent = '北'
  north.append(northArrow, northName); labels.append(north)
  const labelsToProject: { element: HTMLElement; anchor: Three.Object3D; placeId?: string; probe?: boolean }[] = []
  const pins: { id: string; head: Three.Mesh; stem: Three.Mesh; ring: Three.Mesh; element: HTMLButtonElement; elevation: number }[] = []
  let terrain: Three.Mesh
  let probe: Three.Mesh
  let probeStem: Three.Line
  let probeLabel: HTMLDivElement
  let probeDot: HTMLSpanElement | undefined
  let profile = places.length >= 2 ? getTerrainProfile(grid, places[0], places[1], 101) : null
  let lastDown: { x: number; y: number; button: number } | null = null

  function setData(name: string, value: string) { canvas.dataset[name] = value; wrapper.dataset[name] = value }
  function requestRender() {
    if (disposed || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (disposed || width <= 0 || height <= 0) return
      scene.updateMatrixWorld(true)
      renderer.render(scene, camera)
      if (probeDot) {
        probe.getWorldPosition(world); world.project(camera)
        probeDot.hidden = state.viewPreset.type !== 'profile' || world.z <= -1 || world.z >= 1 || Math.abs(world.x) > 1 || Math.abs(world.y) > 1
        if (!probeDot.hidden) probeDot.style.transform = `translate(${((world.x * 0.5 + 0.5) * width).toFixed(1)}px,${((0.5 - world.y * 0.5) * height).toFixed(1)}px) translate(-50%,-50%)`
        probeDot.dataset.profileT = String(state.profileT)
      }
      const centreProjection = controls!.target.clone().project(camera)
      const northProjection = controls!.target.clone().add(new T.Vector3(0, 0, -1)).project(camera)
      const northAngle = Math.atan2(-(northProjection.y - centreProjection.y) * height, (northProjection.x - centreProjection.x) * width) + Math.PI / 2
      northArrow.style.transform = `rotate(${northAngle.toFixed(5)}rad)`
      north.dataset.angle = northAngle.toFixed(5)
      const occupied: { left: number; top: number; right: number; bottom: number }[] = [{ left: width - 62, top: height - 72, right: width - 6, bottom: height - 6 }]
      const orderedLabels = [...labelsToProject].sort((a, b) => (a.probe ? 2 : a.placeId === state.activeId ? 0 : 1) - (b.probe ? 2 : b.placeId === state.activeId ? 0 : 1))
      for (const label of orderedLabels) {
        label.anchor.getWorldPosition(world)
        world.project(camera)
        const visible = world.z > -1 && world.z < 1 && Math.abs(world.x) < 1.04 && Math.abs(world.y) < 1.04
          && !(label.probe && (state.viewPreset.type !== 'profile' || state.profileT < 0.08 || state.profileT > 0.92))
          && !(state.viewPreset.type === 'place' && label.placeId && label.placeId !== state.activeId)
        label.element.hidden = !visible
        if (!visible) continue
        const x = Math.max(12, Math.min(width - 12, (world.x * 0.5 + 0.5) * width))
        const y = Math.max(label.element.offsetHeight + 8, Math.min(height - 8, (0.5 - world.y * 0.5) * height))
        const labelWidth = label.element.offsetWidth, labelHeight = label.element.offsetHeight, half = labelWidth / 2
        const clampedX = Math.max(half + 8, Math.min(width - half - 8, x))
        const candidates = [
          [clampedX, y], [clampedX, y - labelHeight - 10], [clampedX, y + labelHeight + 10],
          [clampedX - half - 16, y], [clampedX + half + 16, y]
        ]
        const placement = candidates.map(([cx, cy]) => ({ x: cx, y: cy, left: cx - half, right: cx + half, top: cy - labelHeight, bottom: cy }))
          .find(rect => rect.left >= 6 && rect.right <= width - 6 && rect.top >= 6 && rect.bottom <= height - 6
            && !occupied.some(other => rect.left < other.right + 8 && rect.right > other.left - 8 && rect.top < other.bottom + 8 && rect.bottom > other.top - 8))
        // Endpoints remain selectable through the native place controls. A
        // secondary label may yield to a selected endpoint at an edge-on angle.
        if (!placement) { label.element.hidden = true; continue }
        occupied.push(placement)
        label.element.style.transform = `translate(${placement.x.toFixed(1)}px,${placement.y.toFixed(1)}px) translate(-50%,-100%)`
      }
      renders += 1
      setData('renderCount', String(renders))
      setData('activePlace', state.activeId); setData('exaggeration', String(state.exaggeration))
      setData('profileT', String(state.profileT)); setData('preset', state.viewPreset.type)
      setData('sectionCut', String(state.viewPreset.type === 'profile' && !!sectionPlane))
      setData('cameraPosition', camera.position.toArray().map(value => value.toFixed(4)).join(','))
      setData('cameraTarget', controls!.target.toArray().map(value => value.toFixed(4)).join(','))
      setData('rendered', 'webgl')
      if (!ready) { ready = true; options.onReady() }
    })
  }
  function fitGeometry(target: Three.Vector3, direction: Three.Vector3, include: (x: number, y: number, z: number) => boolean, extra: Three.Vector3[] = []) {
    if (!controls) return
    direction.normalize()
    const right = new T.Vector3().crossVectors(camera.up, direction).normalize()
    const up = new T.Vector3().crossVectors(direction, right).normalize()
    const tanV = Math.tan(camera.fov * Math.PI / 360), tanH = tanV * camera.aspect
    let distance = 0
    const fitPoint = (x: number, y: number, z: number) => {
      const dx = x - target.x, dy = y - target.y, dz = z - target.z
      const horizontal = dx * right.x + dy * right.y + dz * right.z
      const vertical = dx * up.x + dy * up.y + dz * up.z
      const towardCamera = dx * direction.x + dy * direction.y + dz * direction.z
      distance = Math.max(distance, towardCamera + Math.abs(horizontal) / (tanH * 0.84), towardCamera + Math.abs(vertical) / (tanV * 0.84))
    }
    // Fit the actual projected DEM, rather than its large bounding sphere.
    // This works for both wide desktop and portrait mobile aspect ratios.
    for (let row = 0; row < grid.height; row++) for (let column = 0; column < grid.width; column++) {
      const x = (column / (grid.width - 1) - 0.5) * size.x, y = grid.elevations[row * grid.width + column] / 1000 * state.exaggeration, z = (row / (grid.height - 1) - 0.5) * size.z
      if (include(x, y, z)) fitPoint(x, y, z)
    }
    for (const x of [-size.x / 2, size.x / 2]) for (const z of [-size.z / 2, size.z / 2]) if (include(x, baseline * state.exaggeration, z)) fitPoint(x, (baseline - 0.1) * state.exaggeration, z)
    for (const p of extra) fitPoint(p.x, p.y, p.z)
    controls.target.copy(target)
    camera.position.copy(target).addScaledVector(direction, Math.max(controls.minDistance, distance))
  }
  function fitOverview() {
    fitGeometry(new T.Vector3(0, (minimum + maximum) / 2 * state.exaggeration, 0), new T.Vector3(0.72, 0.78, 0.94), () => true)
  }
  function preset(type: TerrainViewPreset['type']) {
    if (!controls) return
    const planes = type === 'profile' && sectionPlane ? [sectionPlane] : []
    for (const item of clippedMaterials) { item.clippingPlanes = planes; item.clipShadows = true; item.needsUpdate = true }
    if (sectionMaterial) sectionMaterial.opacity = type === 'profile' ? 0.42 : 0.12
    if (type === 'place') {
      const place = places.find(item => item.id === state.activeId) || places[0]
      const p = terrainPosition(grid, place.longitude, place.latitude)
      // Include the place and nearby relief together. A low town on a plain
      // should not fill the entire frame while its surrounding hills vanish.
      const nearby = Math.min(size.x, size.z) * 0.4
      let ridge = new T.Vector3(p.x, p.y, p.z)
      for (let row = 0; row < grid.height; row++) for (let column = 0; column < grid.width; column++) {
        const x = (column / (grid.width - 1) - 0.5) * size.x, z = (row / (grid.height - 1) - 0.5) * size.z
        const y = grid.elevations[row * grid.width + column] / 1000
        if (Math.hypot(x - p.x, z - p.z) <= nearby && y > ridge.y) ridge = new T.Vector3(x, y, z)
      }
      const along = new T.Vector3(ridge.x - p.x, 0, ridge.z - p.z)
      if (along.lengthSq() < 0.01) along.set(-p.x || 1, 0, -p.z || 1)
      const length = along.length(); along.normalize()
      const target = new T.Vector3((p.x + ridge.x) / 2, (p.y + ridge.y) / 2 * state.exaggeration, (p.z + ridge.z) / 2)
      const direction = new T.Vector3(-along.x, 0.95, -along.z)
      const corridor = Math.max(3.2, length * 0.28)
      fitGeometry(target, direction, (x, _y, z) => {
        const projection = Math.max(0, Math.min(length, (x - p.x) * along.x + (z - p.z) * along.z))
        return Math.hypot(x - p.x - along.x * projection, z - p.z - along.z * projection) <= corridor
      }, [new T.Vector3(p.x, (p.y + 0.85) * state.exaggeration, p.z), new T.Vector3(ridge.x, ridge.y * state.exaggeration, ridge.z)])
    } else if (type === 'profile' && profile) {
      const a = terrainPosition(grid, places[0].longitude, places[0].latitude)
      const b = terrainPosition(grid, places[1].longitude, places[1].latitude)
      const normal = new T.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize()
      const along = new T.Vector3(b.x - a.x, 0, b.z - a.z).normalize()
      const bounds = new T.Box3()
      const kept = (x: number, _y: number, z: number) => !sectionPlane || sectionPlane.distanceToPoint(new T.Vector3(x, 0, z)) >= -0.001
      for (let row = 0; row < grid.height; row++) for (let column = 0; column < grid.width; column++) {
        const p = new T.Vector3((column / (grid.width - 1) - 0.5) * size.x, grid.elevations[row * grid.width + column] / 1000 * state.exaggeration, (row / (grid.height - 1) - 0.5) * size.z)
        if (kept(p.x, p.y, p.z)) bounds.expandByPoint(p)
      }
      const target = bounds.getCenter(new T.Vector3())
      const direction = normal.multiplyScalar(0.9).addScaledVector(along, 0.24); direction.y = 0.8
      const sectionPoints = profile.samples.map(sample => {
        const p = terrainPosition(grid, sample.longitude, sample.latitude)
        return new T.Vector3(p.x, (p.y + 0.1) * state.exaggeration, p.z)
      })
      // An oblique cut view reveals the retained surface and ridges behind
      // the section, instead of reducing three-dimensional relief to a line.
      fitGeometry(target, direction, kept, sectionPoints)
    } else {
      fitOverview()
    }
    controls.update()
    requestRender()
  }
  function updateProbe() {
    if (!profile) return
    const sample = profile.samples[Math.round(Math.max(0, Math.min(1, state.profileT)) * (profile.samples.length - 1))]
    const p = terrainPosition(grid, sample.longitude, sample.latitude)
    probe.position.set(p.x, p.y + 0.08, p.z)
    const attr = probeStem.geometry.getAttribute('position') as Three.BufferAttribute
    attr.setXYZ(0, p.x, baseline + 0.02, p.z)
    attr.setXYZ(1, p.x, p.y + 0.08, p.z)
    attr.needsUpdate = true
    const distances = probeStem.geometry.getAttribute('lineDistance') as Three.BufferAttribute
    distances.setX(1, p.y + 0.08 - (baseline + 0.02)); distances.needsUpdate = true
    probeStem.geometry.computeBoundingSphere()
    probeLabel.textContent = `${sample.distanceKm.toFixed(1)}公里 · 约${Math.round(sample.elevation)}米`
  }
  function resize() {
    if (disposed) return
    const rect = host.getBoundingClientRect()
    width = rect.width; height = rect.height
    if (width <= 0 || height <= 0) return
    const previousAspect = camera.aspect
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    if (!ready || Math.abs(previousAspect - camera.aspect) > 0.08) preset(state.viewPreset.type)
    requestRender()
  }
  function onPointerDown(event: PointerEvent) { lastDown = { x: event.clientX, y: event.clientY, button: event.button } }
  function onPointerUp(event: PointerEvent) {
    const down = lastDown; lastDown = null
    if (!down || down.button !== 0 || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return
    const rect = canvas.getBoundingClientRect()
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2)
    raycaster.setFromCamera(pointer, camera)
    const pin = raycaster.intersectObjects(pins.map(item => item.head), false)[0]
    if (pin) { options.onSelect(pin.object.userData.placeId as string); return }
    const intersection = raycaster.intersectObject(terrain, false)[0]
    if (!intersection) return
    const closest = places.map(place => ({ place, p: terrainPosition(grid, place.longitude, place.latitude) }))
      .map(item => ({ ...item, distance: Math.hypot(item.p.x - intersection.point.x, item.p.z - intersection.point.z) }))
      .sort((a, b) => a.distance - b.distance)[0]
    if (closest && closest.distance < 0.8) options.onSelect(closest.place.id)
  }
  function onContextLost(event: Event) { event.preventDefault(); if (!disposed) options.onUnavailable() }
  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(frame)
    observer?.disconnect()
    window.removeEventListener('resize', resize)
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointerup', onPointerUp)
    canvas.removeEventListener('webglcontextlost', onContextLost)
    controls?.removeEventListener('change', requestRender)
    controls?.stopListenToKeyEvents()
    controls?.dispose()
    for (const item of geometries) item.dispose()
    for (const item of materials) item.dispose()
    for (const shadow of shadows) shadow.dispose()
    renderer.dispose()
    labels.replaceChildren()
    canvas.remove()
  }

  try {
    scene.add(new T.HemisphereLight('#f4f7f3', '#60736c', 1.15))
    const sun = new T.DirectionalLight('#ffffff', 1.9)
    sun.position.set(-22, 32, -18)
    sun.castShadow = true
    shadows.push(sun.shadow)
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.left = -25; sun.shadow.camera.right = 25
    sun.shadow.camera.top = 25; sun.shadow.camera.bottom = -25
    sun.shadow.camera.near = 1; sun.shadow.camera.far = 100
    sun.shadow.bias = -0.00008; sun.shadow.normalBias = 0.025
    scene.add(sun)
    controls = new options.OrbitControls(camera, canvas)
    controls.enableDamping = false; controls.autoRotate = false
    controls.minDistance = 1.8; controls.maxDistance = 160
    controls.minPolarAngle = Math.PI / 24; controls.maxPolarAngle = Math.PI / 2 - 0.025
    controls.enablePan = true
    controls.target.set(0, maximum / 2, 0)
    controls.cursorStyle = 'grab'
    controls.listenToKeyEvents(canvas)
    controls.addEventListener('change', requestRender)

    const count = grid.width * grid.height, positions = new Float32Array(count * 3), colors = new Float32Array(count * 3)
    const low = new T.Color('#b7cbb5'), middle = new T.Color('#819f8a'), high = new T.Color('#4e705f'), color = new T.Color()
    const indices: number[] = []
    for (let row = 0; row < grid.height; row++) for (let column = 0; column < grid.width; column++) {
      const index = row * grid.width + column, elevation = grid.elevations[index] / 1000
      positions.set([(column / (grid.width - 1) - 0.5) * size.x, elevation, (row / (grid.height - 1) - 0.5) * size.z], index * 3)
      const t = (elevation - minimum) / Math.max(0.001, maximum - minimum)
      color.copy(t < 0.55 ? low : middle).lerp(t < 0.55 ? middle : high, t < 0.55 ? t / 0.55 : (t - 0.55) / 0.45)
      colors.set([color.r, color.g, color.b], index * 3)
      if (row < grid.height - 1 && column < grid.width - 1) {
        const a = index, b = a + 1, c = a + grid.width, d = c + 1
        indices.push(a, c, b, b, c, d)
      }
    }
    const surface = geometry(new T.BufferGeometry())
    surface.setAttribute('position', new T.BufferAttribute(positions, 3))
    surface.setAttribute('color', new T.BufferAttribute(colors, 3))
    surface.setIndex(indices); surface.computeVertexNormals(); surface.computeBoundingSphere()
    terrain = new T.Mesh(surface, material(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 })))
    terrain.castShadow = true; terrain.receiveShadow = true
    clippedMaterials.push(terrain.material as Three.Material)
    region.add(terrain)

    const boundary = [
      ...Array.from({ length: grid.width }, (_, column) => column),
      ...Array.from({ length: grid.height - 1 }, (_, row) => (row + 1) * grid.width + grid.width - 1),
      ...Array.from({ length: grid.width - 1 }, (_, column) => (grid.height - 1) * grid.width + grid.width - 2 - column),
      ...Array.from({ length: grid.height - 2 }, (_, row) => (grid.height - 2 - row) * grid.width)
    ]
    const wallVertices: number[] = []
    for (let i = 0; i < boundary.length; i++) {
      const a = boundary[i] * 3, b = boundary[(i + 1) % boundary.length] * 3
      const p = [positions[a], positions[a + 1], positions[a + 2]], q = [positions[b], positions[b + 1], positions[b + 2]]
      wallVertices.push(...p, ...q, q[0], baseline, q[2], ...p, q[0], baseline, q[2], p[0], baseline, p[2])
    }
    const walls = geometry(new T.BufferGeometry())
    walls.setAttribute('position', new T.Float32BufferAttribute(wallVertices, 3)); walls.computeVertexNormals()
    const wallMaterial = material(new T.MeshStandardMaterial({ color: '#738672', roughness: 1, side: T.DoubleSide }))
    clippedMaterials.push(wallMaterial)
    region.add(new T.Mesh(walls, wallMaterial))
    const bottom = new T.Mesh(geometry(new T.BoxGeometry(size.x, 0.10, size.z)), material(new T.MeshStandardMaterial({ color: '#6c806f', roughness: 1 })))
    bottom.position.y = baseline - 0.05; region.add(bottom)
    clippedMaterials.push(bottom.material as Three.Material)
    const ground = new T.Mesh(geometry(new T.PlaneGeometry(200, 200)), material(new T.MeshBasicMaterial({ color: '#e9efe7', toneMapped: false })))
    ground.rotation.x = -Math.PI / 2; ground.position.y = baseline - 0.11; scene.add(ground)
    const groundShadow = new T.Mesh(ground.geometry, material(new T.ShadowMaterial({ opacity: 0.15 })))
    groundShadow.rotation.x = -Math.PI / 2; groundShadow.position.y = baseline - 0.105; groundShadow.receiveShadow = true; scene.add(groundShadow)

    for (const place of places) {
      const point = terrainPosition(grid, place.longitude, place.latitude)
      const head = new T.Mesh(geometry(new T.SphereGeometry(0.17, 16, 12)), material(new T.MeshStandardMaterial({ color: '#203d43', roughness: 0.7 })))
      head.position.set(point.x, point.y + 0.72, point.z); head.userData.placeId = place.id; region.add(head)
      const stem = new T.Mesh(geometry(new T.CylinderGeometry(0.022, 0.022, 0.72, 8)), material(new T.MeshBasicMaterial({ color: '#203d43' })))
      stem.position.set(point.x, point.y + 0.36, point.z); region.add(stem)
      const ring = new T.Mesh(geometry(new T.RingGeometry(0.19, 0.28, 24)), material(new T.MeshBasicMaterial({ color: '#203d43', side: T.DoubleSide })))
      ring.rotation.x = -Math.PI / 2; ring.position.set(point.x, point.y + 0.025, point.z); region.add(ring)
      const element = document.createElement('button')
      element.type = 'button'; element.className = 'terrain-webgl-label'; element.dataset.placeId = place.id
      element.style.cssText = 'position:absolute;left:0;top:0;pointer-events:auto'
      element.setAttribute('aria-label', `选择${place.name}，网格采样高程约${Math.round(point.y * 1000)}米`)
      const name = document.createElement('span'); name.className = 'terrain-webgl-label-name'; name.textContent = place.name.split('（')[0]
      const elevation = document.createElement('span'); elevation.className = 'terrain-webgl-label-height'; elevation.textContent = `约${Math.round(point.y * 1000)}米`
      element.append(name, elevation)
      element.addEventListener('click', () => options.onSelect(place.id))
      labels.append(element); labelsToProject.push({ element, anchor: head, placeId: place.id })
      pins.push({ id: place.id, head, stem, ring, element, elevation: point.y * 1000 })
    }
    if (profile) {
      const start = terrainPosition(grid, places[0].longitude, places[0].latitude)
      const end = terrainPosition(grid, places[1].longitude, places[1].latitude)
      const sectionNormal = new T.Vector3(end.z - start.z, 0, -(end.x - start.x)).normalize()
      sectionPlane = new T.Plane(sectionNormal, -sectionNormal.dot(new T.Vector3(start.x, 0, start.z)))
      const points = profile.samples.map(sample => {
        const p = terrainPosition(grid, sample.longitude, sample.latitude)
        return new T.Vector3(p.x, p.y + 0.045, p.z)
      })
      const path = new T.CurvePath<Three.Vector3>()
      for (let i = 1; i < points.length; i++) path.add(new T.LineCurve3(points[i - 1], points[i]))
      const tube = new T.Mesh(geometry(new T.TubeGeometry(path, points.length * 2, 0.035, 6, false)), material(new T.MeshBasicMaterial({ color: '#a23f32' })))
      tube.name = 'geographic-elevation-transect'; region.add(tube)
      const curtainVertices: number[] = []
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i]
        curtainVertices.push(a.x, a.y, a.z, b.x, b.y, b.z, b.x, baseline, b.z, a.x, a.y, a.z, b.x, baseline, b.z, a.x, baseline, a.z)
      }
      const curtain = geometry(new T.BufferGeometry())
      curtain.setAttribute('position', new T.Float32BufferAttribute(curtainVertices, 3))
      sectionMaterial = material(new T.MeshBasicMaterial({ color: '#a23f32', transparent: true, opacity: 0.12, side: T.DoubleSide, depthWrite: false }))
      const section = new T.Mesh(curtain, sectionMaterial)
      region.add(section)
      probe = new T.Mesh(geometry(new T.SphereGeometry(0.14, 16, 12)), material(new T.MeshBasicMaterial({ color: '#a23f32' }))); region.add(probe)
      const probeGeometry = geometry(new T.BufferGeometry())
      probeGeometry.setAttribute('position', new T.Float32BufferAttribute([0, baseline, 0, 0, 1, 0], 3))
      probeGeometry.setAttribute('lineDistance', new T.Float32BufferAttribute([0, 1], 1))
      probeStem = new T.Line(probeGeometry, material(new T.LineDashedMaterial({ color: '#a23f32', dashSize: 0.09, gapSize: 0.06 })))
      region.add(probeStem)
      probeLabel = document.createElement('div'); probeLabel.className = 'terrain-webgl-probe'
      probeLabel.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none'
      labels.append(probeLabel); labelsToProject.push({ element: probeLabel, anchor: probe, probe: true })
      probeDot = document.createElement('span'); probeDot.className = 'terrain-webgl-probe-dot'
      probeDot.setAttribute('aria-hidden', 'true')
      probeDot.style.cssText = 'position:absolute;left:0;top:0;width:10px;height:10px;box-sizing:border-box;border:2px solid #f4f7f3;border-radius:50%;background:#a23f32;pointer-events:none'
      labels.append(probeDot)
    }
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('webglcontextlost', onContextLost)
    observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize)
    observer?.observe(host)
    window.addEventListener('resize', resize)

    function update(next: TerrainSceneState) {
      if (disposed) return
      const previous = state
      state = { ...next, profileT: Math.max(0, Math.min(1, next.profileT)) }
      region.scale.y = state.exaggeration
      ground.position.y = (baseline - 0.11) * state.exaggeration
      groundShadow.position.y = ground.position.y + 0.005
      for (const pin of pins) {
        const selected = pin.id === state.activeId, color = selected ? '#a23f32' : '#203d43'
        ;(pin.head.material as Three.MeshStandardMaterial).color.set(color)
        ;(pin.stem.material as Three.MeshBasicMaterial).color.set(color)
        ;(pin.ring.material as Three.MeshBasicMaterial).color.set(color)
        pin.head.scale.setScalar(selected ? 1.22 : 1)
        pin.element.classList.toggle('is-selected', selected)
        pin.element.setAttribute('aria-pressed', String(selected))
      }
      if (profile) updateProbe()
      if (!ready || previous.viewPreset.revision !== state.viewPreset.revision || previous.viewPreset.type !== state.viewPreset.type || previous.exaggeration !== state.exaggeration || state.viewPreset.type === 'place' && previous.activeId !== state.activeId) preset(state.viewPreset.type)
      if (state.cameraAction && state.cameraAction.revision !== previous.cameraAction?.revision) {
        const kind = state.cameraAction.type
        if (kind === 'left' || kind === 'right') controls!.rotateLeft(kind === 'left' ? Math.PI / 10 : -Math.PI / 10)
        else if (kind === 'up' || kind === 'down') controls!.rotateUp(kind === 'up' ? Math.PI / 18 : -Math.PI / 18)
        else {
          const offset = camera.position.clone().sub(controls!.target).multiplyScalar(kind === 'zoom-in' ? 0.8 : 1.25)
          const length = Math.max(controls!.minDistance, Math.min(controls!.maxDistance, offset.length()))
          camera.position.copy(controls!.target).add(offset.setLength(length))
        }
        controls!.update()
      }
      requestRender()
    }
    region.scale.y = state.exaggeration
    resize(); update(state)
    return { update, dispose }
  } catch (error) { dispose(); throw error }
}
