import type { LandmarkRow } from './landmarks.js'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { compareVisits, type RoomChange, type RoomReplay } from './shared.js'

export type RoomPoint = Omit<RoomChange, 'status'> & { status: RoomChange['status'] | 'unverified' | 'separated' };
type Mode = 'earlier' | 'later' | 'both'
type Side = Exclude<Mode, 'both'>
type Pick = (id: string) => void
const colors = { earlier: 0xffbd74, later: 0x59f2d3, stable: 0xc6dbf2 }
const ink = (hex: number) => new THREE.Color(hex).getStyle()
export function showSpatial(host: HTMLElement, pair: RoomReplay, mode: Mode, focus: string, select: Pick) {
  return showPoints(host, compareVisits(pair), mode, focus, select)
}

// No geography, wall dimensions or mesh extents are inferred. A stem is the
// signed elevation relative to the common Y=0 plane, not an object dimension.
export function showPoints(host: HTMLElement, changes: (RoomPoint | LandmarkRow)[], mode: Mode, focus: string, select: Pick,
  labels = { earlier: 'Earlier', later: 'Later' }) {
  const rows = changes.flatMap(c => (['earlier','later'] as const).flatMap(side => {
    const point=c[side]
    return point ? [{c, side, point, position:new THREE.Vector3(...point.position)}] : []
  }))
  if (!rows.length || rows.some(r=>!r.point.position.every(Number.isFinite))) throw new Error('No finite sightings')
  const bounds=new THREE.Box3().setFromPoints(rows.map(r=>r.position))
  bounds.min.y=Math.min(bounds.min.y,0)
  bounds.max.y=Math.max(bounds.max.y,0)
  const center=bounds.getCenter(new THREE.Vector3())
  const span=Math.max(1,...bounds.getSize(new THREE.Vector3()).toArray())
  const radius=span*.022
  const camera=new THREE.PerspectiveCamera(42,1,span*.001,span*80)
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false})
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2))
  renderer.setClearColor(0x0d1b2d)
  const stage=document.createElement('div')
  stage.style.cssText='position:relative;width:100%;height:100%;min-height:275px;overflow:hidden;isolation:isolate'
  const canvas=renderer.domElement
  canvas.style.cssText='display:block;width:100%;height:100%;position:absolute;inset:0;touch-action:none;'
  canvas.setAttribute('aria-label','3D room observations. Drag to orbit, pinch to zoom or choose an object from the list.')
  stage.append(canvas)
  host.append(stage)
  const scene=new THREE.Scene()
  const controls=new OrbitControls(camera,canvas)
  controls.target.copy(center)
  controls.minDistance=span*.045
  controls.maxDistance=span*9
  controls.enableDamping=false
  const divisions=16
  const unit=10**Math.floor(Math.log10(span/6))
  const step=[1,2,5,10].map(v=>v*unit).find(v=>v>=span/10) ?? unit*10
  const grid=new THREE.GridHelper(step*divisions,divisions,0x67879b,0x324b60)
  grid.position.set(center.x,0,center.z)
  scene.add(grid)
  scene.add(new THREE.HemisphereLight(0xffffff,0x7899bf,2.1))
  const key=new THREE.DirectionalLight(0xffffff,2.2)
  key.position.set(-3,5,3)
  scene.add(key)
  const geometry=new THREE.SphereGeometry(radius,20,14)
  const ring=new THREE.RingGeometry(radius*1.18,radius*1.38,26)
  const materials=new Map<number,THREE.MeshStandardMaterial>()
  const wire=new Map<number,THREE.LineBasicMaterial>()
  const markers: {side:Side;id:string;mesh:THREE.Mesh;group:THREE.Group;foot:THREE.Mesh;label:string;stable:boolean;position:THREE.Vector3}[]=[]
  const arrows:{id:string;arrow:THREE.ArrowHelper}[]=[]
  for (const {c,side,position,point} of rows) {
    const color=colors[side]
    if(!materials.has(color))materials.set(color,new THREE.MeshStandardMaterial({color,roughness:.38,emissive:color,emissiveIntensity:.24}))
    if(!wire.has(color))wire.set(color,new THREE.LineBasicMaterial({color,transparent:true,opacity:.64}))
    const group=new THREE.Group()
    const mesh=new THREE.Mesh(geometry,materials.get(color))
    mesh.position.copy(position)
    const floor=new THREE.Vector3(position.x,0,position.z)
    const foot=new THREE.Mesh(ring,new THREE.MeshBasicMaterial({color,side:THREE.DoubleSide}))
    foot.rotation.x=-Math.PI/2
    foot.position.copy(floor)
    const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints([position,floor]),wire.get(color))
    group.add(mesh,foot,line)
    scene.add(group)
    markers.push({id:c.thingId,side,position,mesh,foot,group,label:point.label,stable:c.status==='stable'})
    if(side==='earlier'&&c.status==='moved'&&c.later){
      const direction=new THREE.Vector3(...c.later.position).sub(position)
      const d=direction.length()
      if(d>radius*2) {
        const arrow=new THREE.ArrowHelper(direction.normalize(),position,d-radius,colors.later,Math.min(d*.32,radius*2),radius)
        scene.add(arrow); arrows.push({id:c.thingId,arrow})
      }
    }
  }
  const panel=document.createElement('div')
  panel.style.cssText='position:absolute;left:10px;top:10px;max-width:64%;pointer-events:none;font:600 12px/1.55 system-ui;padding:7px 10px;border-radius:9px;overflow-wrap:anywhere'
  panel.style.backgroundColor=ink(0x0a1522)
  panel.style.color=ink(0xe1f2fb)
  panel.setAttribute('role','status')
  const chip=document.createElement('div')
  chip.style.cssText='position:absolute;bottom:10px;left:10px;border-radius:7px;padding:4px 7px;font:12px system-ui;pointer-events:none'
  chip.style.backgroundColor=ink(0x0a1522)
  chip.style.color=ink(0xd0e4f2)
  chip.textContent=String(Number(step.toPrecision(3)))+' m grid · Y up'
  stage.append(panel,chip)
  let closed=false
  function draw() {if(!closed)renderer.render(scene,camera)}
  function frame(target: THREE.Vector3, extent:number) {
    const distance=extent*Math.max(1.75,1.7/camera.aspect)
    controls.target.copy(target)
    camera.position.copy(target).addScaledVector(new THREE.Vector3(.72,.76,1).normalize(),distance)
    controls.update()
    draw()
  }
  function button(label:string,action:()=>void) {
    const b=document.createElement('button')
    b.type='button'
    b.textContent=label
    b.style.cssText='position:absolute;right:10px;bottom:10px;z-index:1;min-height:38px;padding:6px 10px;border:0;border-radius:9px;font:600 13px system-ui;cursor:pointer'
    b.style.color=ink(0x0b1b28)
    b.style.backgroundColor=ink(0xb8f3e3)
    b.onclick=action
    stage.append(b)
    return b
  }
  const reset=button('Fit room',()=>frame(center,span))
  reset.style.top='10px'
  reset.style.bottom='auto'
  const zoom=button('Focus',()=>{
    const selected=markers.filter(m=>m.group.visible&&m.id===focus).map(m=>m.position)
    if(!selected.length)return
    const box=new THREE.Box3().setFromPoints(selected)
    frame(box.getCenter(new THREE.Vector3()),Math.max(span*.24,box.getSize(new THREE.Vector3()).length()))
  })
  const fit=()=>{
    const w=stage.clientWidth,h=stage.clientHeight
    if(!w||!h||closed)return
    camera.aspect=w/h
    camera.updateProjectionMatrix()
    renderer.setSize(w,h,false)
    frame(center,span)
  }
  const observer=new ResizeObserver(fit)
  observer.observe(stage)
  controls.addEventListener('change',draw)
  let down: {x:number;y:number;id:number}|undefined
  const start=(e:PointerEvent)=>{ down=e.isPrimary?{x:e.clientX,y:e.clientY,id:e.pointerId}:undefined }
  const end=(e:PointerEvent)=>{
    const point=down;down=undefined
    if(!point||point.id!==e.pointerId||Math.hypot(e.clientX-point.x,e.clientY-point.y)>6)return
    const rect=canvas.getBoundingClientRect()
    const ray=new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),camera)
    const visible=markers.filter(m=>m.group.visible)
    const hit=ray.intersectObjects(visible.map(m=>m.mesh),false)[0]
    const found=hit&&visible.find(m=>m.mesh===hit.object)
    if(found)select(found.id)
  }
  canvas.addEventListener('pointerdown',start)
  canvas.addEventListener('pointerup',end)
  const update=(next:Mode,id:string)=>{
    if(closed)return
    mode=next;focus=id
    panel.replaceChildren()
    let count=0
    for(const m of markers){
      m.group.visible=mode==='both'||mode===m.side
      const chosen=m.id===focus
      m.mesh.scale.setScalar(chosen?1.4:1)
      m.foot.scale.setScalar(chosen?1.45:1)
      if(!m.group.visible||!chosen)continue
      const line=document.createElement('div')
      line.style.color=ink(colors[m.side])
      line.textContent=labels[m.side]+' · '+m.label+' · Y '+m.position.y.toFixed(2)+' m'
      panel.append(line)
      count++
    }
    for(const {arrow,id:key} of arrows)arrow.visible=mode==='both'&&key===focus
    if(!count)panel.textContent='No sighting selected in this visit'
    zoom.disabled=!count
    draw()
  }
  fit()
  update(mode,focus)
  return {update,dispose(){
    if(closed)return
    closed=true
    observer.disconnect()
    canvas.removeEventListener('pointerdown',start)
    canvas.removeEventListener('pointerup',end)
    controls.removeEventListener('change',draw)
    controls.dispose()
    const owned=new Set<THREE.BufferGeometry|THREE.Material>()
    scene.traverse(obj=>{
      if(obj instanceof THREE.Mesh||obj instanceof THREE.Line){
        owned.add(obj.geometry)
        for(const material of [obj.material].flat())owned.add(material)
      }
    })
    for(const item of owned)item.dispose()
    renderer.dispose()
    stage.remove()
  }}
}
