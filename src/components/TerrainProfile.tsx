import { useMemo } from 'react'
import Button from './Button'
import { type TerrainProfile as Profile, type TerrainPlace } from '../services/terrainGeometry'

export default function TerrainProfile({ profile, places, t, onChange, onPeak }: { profile: Profile; places: TerrainPlace[]; t: number; onChange: (t: number) => void; onPeak: (t: number) => void }) {
  const selected = profile.samples[Math.round(Math.max(0, Math.min(1, t)) * (profile.samples.length - 1))]
  const peak = useMemo(() => profile.samples.reduce((highest, sample) => sample.elevation > highest.elevation ? sample : highest), [profile])
  const lower = Math.floor(profile.minElevation / 200) * 200
  const upper = Math.ceil(profile.maxElevation / 200) * 200
  const height = Math.max(200, upper - lower)
  const y = (elevation: number) => 160 - (elevation - lower) / height * 150
  const path = profile.samples.map((sample, i) => `${i ? 'L' : 'M'}${sample.t * 1000},${y(sample.elevation)}`).join(' ')
  return <section className='terrain-profile' aria-labelledby='terrain-profile-title'>
    <div className='terrain-profile-heading'><h3 id='terrain-profile-title'>砻市—茨坪高程剖面</h3><Button className='text-link terrain-profile-peak' onClick={() => onPeak(peak.t)}>定位采样高点</Button></div>
    <p className='terrain-profile-scope'>直线测线约{profile.distanceKm.toFixed(1)}公里，非道路或历史路线。</p>
    <div className='terrain-profile-chart' role='img' aria-label={`砻市至茨坪的高程剖面，直线约${profile.distanceKm.toFixed(1)}公里，沿线采样最高约${Math.round(peak.elevation)}米。当前距起点${selected.distanceKm.toFixed(1)}公里，约${Math.round(selected.elevation)}米。`}>
      <div className='terrain-profile-y'><span>{upper}米</span><span>{lower}米</span></div>
      <div className='terrain-profile-graph' onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); const bounds = event.currentTarget.getBoundingClientRect(); onChange(Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))) }} onPointerMove={event => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) return; const bounds = event.currentTarget.getBoundingClientRect(); onChange(Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))) }} onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId) }}>
        <svg viewBox='0 0 1000 170' preserveAspectRatio='none' aria-hidden='true'><path d={`${path} L1000,170 L0,170 Z`} fill='#60736c' opacity='.14' />
          {[0, 0.5, 1].map(value => <line key={value} x1='0' x2='1000' y1={10 + value * 150} y2={10 + value * 150} stroke='#d5dfd7' strokeWidth='1' vectorEffect='non-scaling-stroke' />)}
          <path d={path} fill='none' stroke='#60736c' strokeWidth='1.7' vectorEffect='non-scaling-stroke' />
          <line x1={selected.t * 1000} x2={selected.t * 1000} y1='0' y2='170' stroke='#a23f32' strokeWidth='1.2' vectorEffect='non-scaling-stroke' />
        </svg><span className='terrain-profile-dot' style={{ left: `${selected.t * 100}%`, top: `${y(selected.elevation) / 170 * 100}%` }} />
      </div>
    </div>
    <div className='terrain-profile-x'><span>{places[0].name.split('（')[0]} · 0公里</span><span>{places[1].name.split('（')[0]} · {profile.distanceKm.toFixed(1)}公里</span></div>
    <label className='terrain-profile-control'><span>移动剖面游标，与三维位置对照</span><input className='terrain-profile-slider' type='range' min='0' max='100' step='1' value={Math.round(t * 100)} onChange={event => onChange(Number(event.target.value) / 100)} aria-label='沿剖面查看高程' aria-valuetext={`距砻市${selected.distanceKm.toFixed(1)}公里，约${Math.round(selected.elevation)}米`} /></label>
    <output className='terrain-profile-current' data-distance-km={selected.distanceKm} data-elevation={selected.elevation} aria-live='polite'>距砻市 <strong>{selected.distanceKm.toFixed(1)}公里</strong><span>网格估计高程 <strong>约{Math.round(selected.elevation)}米</strong></span></output>
  </section>
}
