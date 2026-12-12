/** Geographic coordinates are converted to local kilometres before projection.
 * The surface is a real elevation grid, not an inferred historical scene. */
export interface TerrainGrid {
  id: string
  bounds: { west: number; south: number; east: number; north: number }
  width: number
  height: number
  elevations: number[]
}
export interface TerrainPlace { id: string; name: string; longitude: number; latitude: number }
export interface TerrainCamera { azimuth: number; tilt: number; exaggeration: number }
export interface Point3 { x: number; y: number; z: number }
export interface ProjectedPoint { x: number; y: number; depth: number }
export interface TerrainLocation { longitude: number; latitude: number }
export interface TerrainProfileSample extends TerrainLocation {
  t: number
  distanceKm: number
  /** Bilinearly sampled grid elevation in metres, not a site measurement. */
  elevation: number
}
export interface TerrainProfile {
  distanceKm: number
  minElevation: number
  maxElevation: number
  /** Sampled positive and negative height changes, in metres. Not road gain. */
  ascent: number
  descent: number
  samples: TerrainProfileSample[]
}

export function validateTerrainGrid(value: unknown): value is TerrainGrid {
  if (!value || typeof value !== 'object') return false
  const grid = value as TerrainGrid
  const b = grid.bounds
  return typeof grid.id === 'string' && !!b && [b.west, b.south, b.east, b.north].every(Number.isFinite)
    && b.west >= -180 && b.east <= 180 && b.south >= -85 && b.north <= 85 && b.west < b.east && b.south < b.north
    && Number.isInteger(grid.width) && Number.isInteger(grid.height) && grid.width >= 2 && grid.height >= 2
    && grid.width <= 129 && grid.height <= 129 && Array.isArray(grid.elevations)
    && grid.elevations.length === grid.width * grid.height
    && grid.elevations.every(height => Number.isFinite(height) && height >= -500 && height <= 9000)
}

export function terrainSize(grid: TerrainGrid) {
  const { west, east, north, south } = grid.bounds
  return { x: (east - west) * 111.32 * Math.cos((north + south) / 2 * Math.PI / 180), z: (north - south) * 111.32 }
}

export function sampleElevation(grid: TerrainGrid, longitude: number, latitude: number): number {
  const { west, east, north, south } = grid.bounds
  const x = Math.max(0, Math.min(grid.width - 1, (longitude - west) / (east - west) * (grid.width - 1)))
  const y = Math.max(0, Math.min(grid.height - 1, (north - latitude) / (north - south) * (grid.height - 1)))
  const left = Math.floor(x), top = Math.floor(y), right = Math.min(left + 1, grid.width - 1), bottom = Math.min(top + 1, grid.height - 1)
  const a = grid.elevations[top * grid.width + left] * (1 - (x - left)) + grid.elevations[top * grid.width + right] * (x - left)
  const b = grid.elevations[bottom * grid.width + left] * (1 - (x - left)) + grid.elevations[bottom * grid.width + right] * (x - left)
  return a * (1 - (y - top)) + b * (y - top)
}

export function terrainPosition(grid: TerrainGrid, longitude: number, latitude: number): Point3 {
  const size = terrainSize(grid), b = grid.bounds
  return { x: ((longitude - b.west) / (b.east - b.west) - 0.5) * size.x,
    y: sampleElevation(grid, longitude, latitude) / 1000,
    z: ((b.north - latitude) / (b.north - b.south) - 0.5) * size.z }
}

export function projectTerrainPoint(point: Point3, camera: TerrainCamera): ProjectedPoint {
  const azimuth = camera.azimuth * Math.PI / 180, tilt = camera.tilt * Math.PI / 180
  const x = point.x * Math.cos(azimuth) - point.z * Math.sin(azimuth)
  const z = point.x * Math.sin(azimuth) + point.z * Math.cos(azimuth)
  const y = point.y * camera.exaggeration
  return { x, y: z * Math.sin(tilt) - y * Math.cos(tilt), depth: z * Math.cos(tilt) + y * Math.sin(tilt) }
}

function isLocation(value: TerrainLocation) {
  return Number.isFinite(value.longitude) && Number.isFinite(value.latitude)
    && value.longitude >= -180 && value.longitude <= 180 && value.latitude >= -90 && value.latitude <= 90
}

/** Mean-radius spherical distance in kilometres. It describes geography,
 * without estimating a road, travel time, or historical movement. */
export function haversineDistanceKm(start: TerrainLocation, end: TerrainLocation): number {
  if (!isLocation(start) || !isLocation(end)) throw new RangeError('Distance requires finite geographic coordinates.')
  const radians = Math.PI / 180
  const latitude1 = start.latitude * radians, latitude2 = end.latitude * radians
  const dLatitude = latitude2 - latitude1, dLongitude = (end.longitude - start.longitude) * radians
  const a = Math.sin(dLatitude / 2) ** 2 + Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(dLongitude / 2) ** 2
  return 2 * 6371.0088 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, a))))
}

/** Profile along the local longitude/latitude segment between two locations.
 * This is an analytical transect over the frozen DEM, not a route or evidence
 * of a historical path. Samples do not increase the source's accuracy. */
export function getTerrainProfile(grid: TerrainGrid, start: TerrainLocation, end: TerrainLocation, sampleCount = 101): TerrainProfile {
  if (!validateTerrainGrid(grid)) throw new RangeError('Profile requires a valid terrain grid.')
  if (!Number.isInteger(sampleCount) || sampleCount < 2 || sampleCount > 2049) throw new RangeError('Profile sample count must be an integer from 2 to 2049.')
  const inBounds = (point: TerrainLocation) => isLocation(point) && point.longitude >= grid.bounds.west && point.longitude <= grid.bounds.east
    && point.latitude >= grid.bounds.south && point.latitude <= grid.bounds.north
  if (!inBounds(start) || !inBounds(end)) throw new RangeError('Profile endpoints must lie inside the frozen terrain extent.')
  const samples: TerrainProfileSample[] = []
  let ascent = 0, descent = 0
  for (let index = 0; index < sampleCount; index++) {
    const t = index / (sampleCount - 1)
    // Retain the exact supplied endpoints instead of accumulating round-off.
    const point = index === 0 ? start : index === sampleCount - 1 ? end : {
      longitude: start.longitude + (end.longitude - start.longitude) * t,
      latitude: start.latitude + (end.latitude - start.latitude) * t,
    }
    const elevation = sampleElevation(grid, point.longitude, point.latitude)
    if (index > 0) {
      const change = elevation - samples[index - 1].elevation
      ascent += Math.max(0, change); descent += Math.max(0, -change)
    }
    samples.push({ t, longitude: point.longitude, latitude: point.latitude, distanceKm: haversineDistanceKm(start, point), elevation })
  }
  const elevations = samples.map(point => point.elevation)
  return { distanceKm: haversineDistanceKm(start, end), minElevation: Math.min(...elevations), maxElevation: Math.max(...elevations), ascent, descent, samples }
}
