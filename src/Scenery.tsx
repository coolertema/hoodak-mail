import { useEffect, useRef, useState } from 'react'

const palettes = [
  ['#185f95','#62aece','#e8f1db','#ffedba','#fff9df','#88b7c3','#5189a0','#326379','#153b50','#08202e'],
  ['#111c42','#4a5692','#ef9293','#ffbd8b','#fff7db','#936e89','#55557b','#293960','#14253f','#071221'],
  ['#030922','#101d50','#365ea4','#73acdd','#e5f7ff','#375789','#243b6b','#142248','#09152e','#040b1c']
]
function paint(c: HTMLCanvasElement, phase:number) {
  const box=c.getBoundingClientRect()
  if(!box.width||!box.height)return
  const d=Math.min(2,window.devicePixelRatio||1,2600/box.width,2200/box.height)
  c.width=Math.floor(box.width*d); c.height=Math.floor(box.height*d)
  const g=c.getContext('2d')!
  const w=c.width,h=c.height,small=w/h<1.04,p=palettes[phase]
  let seed=4261
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  const horizon=Math.floor(h*(small?.53:.655)),sunX=w*(small?.27:.307),sunY=horizon-h*(small?.26:.207)
  const grad=(from:number,to:number,colors:string[],stops:number[])=>{
    const f=g.createLinearGradient(0,from,0,to);colors.forEach((v,i)=>f.addColorStop(stops[i],v));return f
  }
  g.fillStyle=grad(0,horizon,p.slice(0,4),[0,.51,.84,1]);g.fillRect(0,0,w,horizon)
  const r=Math.min(w,h)*.044
  function glow(x:number,y:number,radius:number,color:string){
    const glow=g.createRadialGradient(x,y,0,x,y,radius)
    glow.addColorStop(0,color);glow.addColorStop(1,color.slice(0,7)+'00')
    g.fillStyle=glow;g.fillRect(x-radius,y-radius,radius*2,radius*2)
  }
  glow(sunX,sunY,h*.54,phase===2?'#527dff4e':'#ffaf8580')
  if(phase!==0)for(let i=0;i<Math.floor(w*h/3700);i++){
    const x=rand()*w,y=rand()*sunY
    g.globalAlpha=rand()*(phase===2?.8:.45)*(1-y/sunY)
    g.fillStyle='#fffbec'; g.beginPath();g.arc(x,y,(.22+rand()**5)*d,0,Math.PI*2);g.fill()
  }
  g.globalAlpha=1
  glow(sunX,sunY,r*3.9,phase===2?'#b8e3ff70':'#ffe6adbc')
  g.fillStyle=p[4];g.beginPath();g.arc(sunX,sunY,r,0,2*Math.PI);g.fill()
  // Wind-swept cirrus in small horizontal strokes.
  for(let i=0;i<31;i++){
    const x=rand()*w,y=(.2+rand()*.63)*horizon,s=(.02+rand()*.14)*w
    g.fillStyle=phase===2?'#85bbf5':'#fff4d8'
    for(let k=0;k<110;k++){
      const dx=(rand()+rand()-1)*s,dy=(rand()-.5)*h*.014+dx*.028+Math.sin(dx/s*7)*h*.003
      g.globalAlpha=rand()*.046
      g.fillRect(x+dx,y+dy,s*rand()*.46,rand()*d*1.1)
    }
  }
  g.globalAlpha=1
  const pine=(x:number,y:number,l:number)=>{
    g.beginPath();g.moveTo(x,y-l)
    for(const side of [1,-1]){
      g.moveTo(x,y-l)
      for(let j=1;j<=7;j++){
        const dy=y-l+j*l/7,dx=l*side*(.018+j*.017)*(.75+rand()*.45)
        g.lineTo(x+dx,dy);g.lineTo(x+dx*.41,dy-l*.049)
      }
      g.lineTo(x,y+l*.04);g.closePath()
    }
    g.fill()
  }
  const ridge=(layer:number,y:number,near:boolean)=>{
    const step=Math.max(1,Math.floor(w/1600)),points:number[]=[]
    const gap=sunX/w+.06*Math.sin(layer*2.7)
    for(let x=0;x<w+step;x+=step){
      const u=x/w,dist=Math.abs(u-gap)
      let noise=0
      for(let k=0;k<8;k++)noise+=Math.sin(u*19*2.15**k+layer*7.7+k*1.3)*.51**k
      const lift=(near?.23:.12)+layer*.023
      const top=y-h*((near?-.067:.14-layer*.025)+Math.min(.75,dist*1.7)*lift+(.009+Math.min(.03,dist*.09))*noise+rand()*.002)
      points.push(Math.min(y+2,top))
    }
    g.fillStyle=near?p[9]:grad(y-h*.37,y,[p[5+layer],p[5+layer],layer===0?p[3]:p[4+layer]],[0,.67,1])
    g.beginPath();g.moveTo(0,y)
    points.forEach((v,i)=>g.lineTo(i*step,v))
    g.lineTo(w,y);g.closePath();g.fill()
    if(layer>0)for(let i=0;i<points.length;i++){
      const height=(.001+rand()**3*.004)*layer*h
      if(points[i]<y-2)pine(i*step,points[i]+2,height+2)
    }
  }
  for(let j=0;j<4;j++)ridge(j,horizon,false)
  // Mirror the mountains in broken strips across the water.
  g.fillStyle=grad(horizon,h,[p[2],p[6],p[8],p[9]],[0,.18,.58,1]);g.fillRect(0,horizon,w,h-horizon)
  const mirror=document.createElement('canvas')
  mirror.width=w;mirror.height=horizon
  mirror.getContext('2d')!.drawImage(c,0,0)
  for(let y=horizon;y<h;y++){
    const f=(y-horizon)/(h-horizon)
    g.globalAlpha=.78-f*.42
    g.drawImage(mirror,0,Math.max(0,Math.round(horizon-1-(y-horizon)*.84)),w,1, (rand()-.5)*(3+f*35)*d,y,w,1)
  }
  g.globalAlpha=1
  for(let i=0;i<5500;i++){
    const f=rand()**1.5,x=rand()*w,y=horizon+(h-horizon)*f
    const light=Math.abs(x-sunX)<r*(.15+f*1.8)*rand()
    g.globalAlpha=(light?.66:.125)*rand()*(1-f)
    g.fillStyle=light?p[4]:rand()<.5?p[9]:p[2]
    g.fillRect(x,y,(1+rand()*f*30)*d,d*(.25+f))
  }
  g.globalAlpha=1
  for(let side=0;side<2;side++){
    const len=w*(side?.51:.238)
    g.fillStyle=p[9]
    for(let x=0;x<len;x++){
      const t=1-x/len,X=side?w-x:x,y=horizon+h*(.081-.105*t+.016*Math.sin(t*7))
      const base=y-h*(.015+.025*t)*rand()*Math.min(1,t*20)
      g.fillRect(X,base,2,horizon+h*.076-base+t*h*.055+Math.sin(t*21)*h*.003)
      if(rand()<.21)pine(X,y,h*(.003+t*t*(.10+rand()*.065))*Math.min(1,t*18))
    }
  }
  // Shoreline close to the camera.
  g.fillStyle=p[9]
  for(let x=0;x<w;x++){
    const u=x/w, f=Math.max(.0,1-u/.39,(u-.49)*1.8)
    const y=h-h*(f**1.6*.19+.027+.012*Math.sin(u*23))
    g.fillRect(x,y,1,h-y)
    if(rand()<.15)pine(x,y+3,h*(.006+f**3*rand()*.27))
  }
  const pixels=g.getImageData(0,0,w,h),a=pixels.data
  for(let i=0;i<a.length;i+=4){const n=(rand()-.5)*8;a[i]+=n;a[i+1]+=n;a[i+2]+=n}
  g.putImageData(pixels,0,0)
}

function Layer({phase}:{phase:number}){
  const ref=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const c=ref.current!
    let timer=0
    let size=''
    const render=()=>{
      const next=c.clientWidth+'x'+c.clientHeight
      if(size!==next){size=next;paint(c,phase)}
    }
    render()
    const observer=new ResizeObserver(()=>{clearTimeout(timer);timer=window.setTimeout(render,180)})
    observer.observe(c)
    return ()=>{observer.disconnect();clearTimeout(timer)}
  },[phase])
  return <canvas ref={ref} className="hm-scene"/>
}
function preference(key:string,fallback:string){
  try{return localStorage.getItem('hm-'+key)||fallback}catch{return fallback}
}
function save(key:string,value:string){
  try{localStorage.setItem('hm-'+key,value)}catch{ /* storage disabled */ }
}
export function Scenery(){
  const [phase,setPhase]=useState(()=>Math.max(0,['0','1','2'].indexOf(preference('light','1'))))
  const [last,setLast]=useState<number|null>(null)
  const [paused,setPaused]=useState(()=>preference('motion','yes')==='no')
  useEffect(()=>{
    document.documentElement.classList.toggle('hm-still',paused)
    save('motion',paused?'no':'yes')
  },[paused])
  useEffect(()=>{
    if(last===null)return
    const id=setTimeout(()=>setLast(null),950)
    return ()=>clearTimeout(id)
  },[last,phase])
  return <>
    <div className="hm-world" aria-hidden="true">
      {last!==null&&<Layer key={last} phase={last}/>}<Layer key={phase} phase={phase}/>
      <div className="hm-air"><span/><span/><span/><span/><span/></div>
      <svg viewBox="0 0 170 76" className="hm-flock">{[[9,38,1],[49,47,.65],[92,22,.86],[117,42,.49],[144,19,.52]].map(([x,y,s],i)=><g key={i} transform={'translate('+x+' '+y+') scale('+s+')'}><path d="M0 0 Q7 -1 11 5 Q15 -2 23 -4 Q16 0 11 8 Q8 3 0 0"/></g>)}</svg>
      <div className="hm-wave"><b/><b/><b/><b/></div>
    </div>
    <div className="hm-themes" role="group" aria-label="Освещение">
      {['День','Закат','Ночь'].map((name,i)=><button type="button" key={name} title={name} aria-label={name} aria-pressed={i===phase} onClick={()=>{
        if(i!==phase){setLast(phase);setPhase(i);save('light',String(i))}
      }}><Glyph name={['sun','dusk','moon'][i]}/></button>)}
      <button type="button" aria-label={paused?'Включить анимацию':'Остановить анимацию'} title={paused?'Включить анимацию':'Остановить анимацию'} onClick={()=>setPaused(!paused)}><Glyph name={paused?'play':'pause'}/></button>
    </div>
  </>
}

const paths:Record<string,string>={
  sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5 M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  dusk:'M2 17h20M6 21h12M6 14a6 6 0 0 1 12 0M12 2v3M3 6l2 2m16-2-2 2M2 13h1m18 0h1',
  moon:'M20 15a9.3 9.3 0 0 1-11-12 9.5 9.5 0 1 0 11 12z',
  pause:'M9 5v14m6-14v14',play:'M7 4v16l12-8z',
  down:'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  lock:'M7 10V8a5 5 0 0 1 10 0v2M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2M12 14v3',
  mail:'M5 5h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M3 7l9 6 9-6',
  eye:'M2 12Q12 -3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hide:'M3 3l18 18M6 7q-2 1-4 5 5 8 13 6M10 5q7-1 12 7l-3 4',
  arrow:'M4 12h16m-7-7 7 7-7 7',back:'M20 12H4m7-7-7 7 7 7',
  check:'M4 12l5 5L20 6', close:'M6 6l12 12M18 6 6 18',
  sent:'M3 10 21 3l-7 18-3-8zM11 13 21 3',
  edit:'M13 5H5q-2 0-2 2v12q0 2 2 2h12q2 0 2-2v-8M10 11l9-9 3 3-9 9-4 1z',
  home:'M3 10l9-7 9 7v10H3zM10 20v-6h4v6',
  logout:'M10 4H4v16h6M9 12h12m-5-5 5 5-5 5',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  trash:'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3M10 10v7m4-7v7',
  copy:'M9 9h11v12H9zM5 16H3V3h11v2',
  refresh:'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  inbox:'M3 14 6 4h12l3 10v6H3zM3 14h5l2 2h4l2-2h5',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  menu:'M4 7h16M4 12h16M4 17h16',
  reply:'M10 6l-7 6 7 6v-4q8-2 11 5 0-10-11-10z',
  star:'M12 3l3 6 6 .8-4.5 4.5 1.2 6.3-5.7-3-5.7 3 1.2-6.3L3 9.8 9 9z'
}
export function Glyph({name}:{name:string}){
  return <svg className="hm-glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}
export function Brand(){
  return <div className="hm-brand"><svg width="37" height="32" viewBox="0 0 40 34" fill="currentColor" aria-hidden="true"><path d="M2 4Q2 1 5 3L20 14 35 3Q38 1 38 4V10L20 23 2 10Z"/><path d="M2 14L10 20V31H5Q2 31 2 28ZM38 14L30 20V31H35Q38 31 38 28Z"/></svg>Hoodak<span>Mail</span></div>
}
type AppPrompt=Event & {prompt:()=>Promise<void>}
export function Install(){
  const [prompt,setPrompt]=useState<AppPrompt|null>(null)
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const capture=(ev:Event)=>{ev.preventDefault();setPrompt(ev as AppPrompt)}
    window.addEventListener('beforeinstallprompt',capture)
    return ()=>window.removeEventListener('beforeinstallprompt',capture)
  },[])
  return <>
    <button className="hm-install" type="button" onClick={()=>{if(prompt){void prompt.prompt();setPrompt(null)}else dialog.current?.showModal()}}><Glyph name="down"/><span>Установить</span></button>
    <dialog ref={dialog} className="hm-dialog" aria-label="Установить HoodakMail">
      <button type="button" className="hm-tool" aria-label="Закрыть" onClick={()=>dialog.current?.close()}><Glyph name="close"/></button>
      <Brand/><h2>Почта на главном экране</h2>
      <p>Откройте mail.hoodak-team.lol на телефоне.</p>
      <p><strong>iPhone</strong> · В Safari нажмите «Поделиться», затем «На экран Домой».</p>
      <p><strong>Android</strong> · В меню Chrome выберите «Установить приложение» или «Добавить на главный экран».</p>
    </dialog>
  </>
}

