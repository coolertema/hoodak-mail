import { useState, useEffect, useRef, useCallback } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { accountFetch, apiFetch } from '@/lib/api'
import { Glyph } from '@/Scenery'
import toast from 'react-hot-toast'
import { ChangePasswordDialog } from './ChangePasswordDialog'

interface Summary {
  id:number;sender:string;subject:string;preview:string;received_at:string;is_read?:boolean;mailbox_address?:string
}
interface Full extends Summary {content?:string;html_content?:string;to_addrs:string;download?:string}
function date(value:string,long=false){
  const when=new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)?value.replace(' ','T')+'Z':value)
  if(!Number.isFinite(+when))return ''
  const today=new Date().toDateString()===when.toDateString()
  return when.toLocaleString('ru-RU',{...(long||!today?{month:'short',day:'numeric'}:{}),...(long||today?{hour:'2-digit',minute:'2-digit'}:{})})
}
function sender(s:string){return s?.split('<')[0]?.replace(/"/g,'').trim()||s?.replace(/[<>]/g,'')||'Без имени'}
function Avatar({name}:{name:string}){
 const s=sender(name)
 return <b className={'hm-avatar tint'+(s.charCodeAt(0)%5)}>{s.charAt(0).toUpperCase()}</b>
}
function Tool({name,label,run,active}:{name:string;label:string;run:()=>void;active?:boolean}){
  return <button type="button" className="hm-tool" onClick={run} aria-pressed={active} title={label} aria-label={label}><Glyph name={name}/></button>
}
export default function Mailbox(){
  const {user}=useAuth()
  const [params]=useSearchParams()
  const own=user?.mailboxAddress||(user?.role==='user'?user.username+'@'+user.mailDomain:'')
  const target=user?.role==='admin' ? params.get('mailbox')||own : own
  return <Inbox key={target} target={target}/>
}
function Inbox({target}:{target:string}){
  const {user}=useAuth(), navigate=useNavigate()
  const canSend=user?.role==='admin'||user?.role==='mailbox'||!!user?.can_send
  const [rows,setRows]=useState<Summary[]>([])
  const [mail,read]=useState<Full|null>(null)
  const [query,search]=useState('')
  const [onlyUnread,filter]=useState(false)
  const [auto,refresh]=useState(true)
  const [busy,loading]=useState(true)
  const [failed,fail]=useState(false)
  const [pending,wait]=useState<number|null>(null)
  const [pw,password]=useState(false)
  const seq=useRef(0), serial=useRef(0)
  const fetchList=useCallback(async(silent=false)=>{
    if(!target&&user?.role!=='admin'){loading(false);return}
    const n=++serial.current
    if(!silent)loading(true)
    try{
      const data=await apiFetch<Summary[]|{results:Summary[]}>('/api/emails?limit=50&offset=0'+(target?'&mailbox='+encodeURIComponent(target):''))
      if(n===serial.current){setRows(Array.isArray(data)?data:data.results||[]);fail(false)}
    }catch{if(n===serial.current)fail(true)}
    finally{if(n===serial.current)loading(false)}
  },[target,user?.role])
  useEffect(()=>{
    void fetchList()
    return ()=>{++seq.current;++serial.current}
  },[fetchList])
  useEffect(()=>{
    if(!auto)return
    const id=setInterval(()=>{if(!document.hidden)void fetchList(true)},30000)
    return ()=>clearInterval(id)
  },[auto,fetchList])
  const close=()=>{seq.current++;read(null);wait(null)}
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!pw&&!document.querySelector('dialog[open]'))close()}
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  },[pw])
  async function open(id:number){
    const n=++seq.current
    wait(id);read(null)
    try{
      const full=await apiFetch<Full>('/api/email/'+id)
      if(n!==seq.current)return
      read(full)
      setRows(list=>list.map(x=>x.id===id?{...x,is_read:true}:x))
    }catch{if(n===seq.current)toast.error('Не удалось загрузить письмо')}
    finally{if(n===seq.current)wait(null)}
  }
  async function remove(item:Full){
    if(!confirm('Удалить письмо навсегда?'))return
    const n=seq.current
    try{
      await apiFetch('/api/email/'+item.id,{method:'DELETE'})
      if(n===seq.current)close()
      setRows(list=>list.filter(x=>x.id!==item.id))
      toast.success('Письмо удалено')
      void fetchList(true)
    }catch{toast.error('Не удалось удалить письмо')}
  }
  async function downloadMail(id:number){
    try{
      const response=await accountFetch('/api/email/'+id+'/download')
      if(!response.ok)throw new Error()
      const url=URL.createObjectURL(await response.blob())
      const link=document.createElement('a')
      link.href=url
      link.download='message-'+id+'.eml'
      link.click()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
    }catch{toast.error('Не удалось скачать письмо')}
  }
  const visible=rows.filter(x=>(!onlyUnread||!x.is_read)&&[x.subject,x.preview,x.sender].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const count=rows.filter(x=>!x.is_read).length
  return <div className={'hm-inbox'+(mail||pending!==null?' reading':'')}>
    <section className="hm-list">
      <div className="hm-bar">
        <h1>Входящие</h1>{count>0&&<small>{count}</small>}<div className="hm-spacer"/>
        <Tool name="lock" label="Изменить пароль" run={()=>password(true)}/>
        <div className={busy?'hm-spin':''}><Tool name="refresh" label="Обновить" run={()=>void fetchList()}/></div>
      </div>
      <div className="hm-field"><Glyph name="search"/><input type="search" value={query} onChange={e=>search(e.target.value)} aria-label="Поиск" placeholder="Поиск по письмам"/></div>
      <div className="hm-filter">
        <button aria-pressed={!onlyUnread} onClick={()=>filter(false)}>Все</button>
        <button aria-pressed={onlyUnread} onClick={()=>filter(true)}>Непрочитанные</button>
        <button aria-pressed={auto} onClick={()=>refresh(!auto)} title="Обновлять каждые 30 секунд"><i/>Авто</button>
      </div>
      {failed&&<button className="hm-error" onClick={()=>void fetchList()}>Не удалось обновить. Повторить</button>}
      <div className="hm-rows">
        {busy&&!rows.length?<div className="hm-skeleton"><i/><i/><i/></div>:!visible.length&&!failed?<div className="hm-empty"><Glyph name="inbox"/>{query?'Ничего не найдено':onlyUnread?'Всё прочитано':'Здесь пока нет писем'}</div>:null}
        {visible.map(x=><button key={x.id} className={'hm-row'+(!x.is_read?' fresh':'')} onClick={()=>void open(x.id)} aria-pressed={(mail?.id??pending)===x.id}>
          <Avatar name={x.sender}/>
          <span><span className="hm-from"><strong>{sender(x.sender)}</strong><time>{date(x.received_at)}</time></span>
          {x.mailbox_address&&x.mailbox_address!==target&&<small>{x.mailbox_address}</small>}
          <span>{x.subject||'Без темы'}</span><small>{x.preview}</small></span>
        </button>)}
      </div>
    </section>
    <section className="hm-reader" key={mail?.id||'idle'}>
      {!mail?<div className="hm-empty">{pending!==null?<><Tool name="back" label="Назад" run={close}/><span className="hm-spin"><Glyph name="refresh"/></span></>:<><Glyph name="mail"/>Выберите письмо</>}</div>:<>
        <div className="hm-bar">
          <Tool name="back" label="Назад" run={close}/>
          <div className="hm-spacer"/>
          {canSend&&<button className="hm-answer" onClick={()=>navigate('/compose',{state:{accountKey:user?.accountKey,to:mail.sender.match(/<([^>]+)>/)?.[1]||mail.sender,subject:/^re:/i.test(mail.subject)?mail.subject:'Re: '+(mail.subject||''),body:'\n\n\n— '+mail.sender+', '+date(mail.received_at,true)+'\n'}})}><Glyph name="reply"/>Ответить</button>}
          {mail.download==='/api/email/'+mail.id+'/download'&&<Tool name="down" label="Скачать EML" run={()=>void downloadMail(mail.id)}/>}
          <Tool name="trash" label="Удалить" run={()=>void remove(mail)}/>
        </div>
        <div className="hm-meta">
          <h2>{mail.subject||'Без темы'}</h2>
          <div><Avatar name={mail.sender}/><span><strong>{mail.sender}</strong><small>Кому · {mail.to_addrs||target}</small></span><time>{date(mail.received_at,true)}</time></div>
        </div>
        {mail.html_content?<iframe title="Содержимое письма" sandbox="" referrerPolicy="no-referrer" srcDoc={'<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \u0027none\u0027; img-src data:; style-src \u0027unsafe-inline\u0027; base-uri \u0027none\u0027; form-action \u0027none\u0027"><style>body{overflow-wrap:anywhere;font:16px/1.6 system-ui;margin:18px}img{max-width:100%}</style>'+mail.html_content}/>:<div className="hm-text">{mail.content||mail.preview||'Пустое письмо'}</div>}
      </>}
    </section>
    <ChangePasswordDialog open={pw} onOpenChange={password}/>
  </div>
}
