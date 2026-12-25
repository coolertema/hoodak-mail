import { useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronsUpDown, Layers, Plus } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { Brand, Glyph, Install, Scenery } from '@/Scenery'
import toast from 'react-hot-toast'

function Initial({address}:{address:string}){
  const tone=Array.from(address.split('@')[0]).reduce((n,c)=>n+c.charCodeAt(0),0)%5
  return <b aria-hidden="true" className={'hm-avatar tint'+tone}>{address.charAt(0).toUpperCase()}</b>
}

export default function Layout({children}:{children?:React.ReactNode}){
  const {user,logout,checkSession,refreshAccounts}=useAuth()
  const {pathname}=useLocation()
  const navigate=useNavigate()
  const [open,menu]=useState(false)
  const [pending,wait]=useState('')
  const [error,warn]=useState('')
  const panel=useRef<HTMLDialogElement>(null)
  if(!user)return null
  const address=user.mailboxAddress||(user.role==='user'?user.username+'@'+user.mailDomain:user.username)
  const canSend=user.role==='admin'||user.role==='mailbox'||!!user.can_send
  const personal=user.accountKey!=='main'
  const accounts=user.accounts||[]
  const items=[
    ['/mailbox','Входящие','inbox'],
    ...(canSend?[['/sent','Отправленные','sent']]:[]),
    ['/dashboard',user.role==='admin'?'Управление':'Мой адрес','user']
  ]
  function showAccounts(){
    menu(false)
    warn('')
    panel.current?.showModal()
    void refreshAccounts().catch(()=>warn('Не удалось обновить список ящиков.'))
  }
  async function copy(value:string){
    try{await navigator.clipboard.writeText(value);panel.current?.close();toast.success('Адрес скопирован')}
    catch{if(panel.current?.open)warn('Не удалось скопировать адрес.');else toast.error('Буфер обмена недоступен')}
  }
  async function choose(key:string){
    if(pending)return
    if(key===user?.accountKey){panel.current?.close();return}
    wait(key);warn('')
    try{
      await checkSession(key)
      panel.current?.close()
      navigate('/mailbox',{replace:true})
    }catch{
      warn('Не удалось открыть ящик. Если сеанс завершился, подключите его заново.')
      void refreshAccounts().catch(()=>undefined)
    }finally{wait('')}
  }
  async function signOut(all=false){
    if(pending)return
    wait('logout');warn('')
    try{
      await logout(all)
      navigate(all||accounts.length<=1?'/login':'/mailbox',{replace:true})
    }catch{
      if(panel.current?.open)warn('Не удалось выйти. Проверьте подключение.')
      else toast.error('Не удалось завершить выход. Обновите страницу.')
    }finally{wait('')}
  }
  return <div className={'hm-app'+(open?' expanded':'')} onKeyDown={e=>{if(e.key==='Escape')menu(false)}}>
    <Scenery/>
    <div className="hm-mobile">
      <button className="hm-tool" aria-expanded={open} aria-label="Меню" onClick={()=>menu(!open)}><Glyph name="menu"/></button>
      <Brand/>
      <div className="hm-mobile-tools">
        <Install/>
        {personal&&<button className="hm-quick" aria-haspopup="dialog" aria-label={'Мои ящики, '+address} onClick={showAccounts}><Initial address={address}/><ChevronDown size={14}/></button>}
      </div>
    </div>
    {open&&<button className="hm-shade" aria-label="Закрыть меню" onClick={()=>menu(false)}/>}
    <aside className="hm-rail">
      <Brand/>
      {canSend&&<NavLink to="/compose" className="hm-go" onClick={()=>menu(false)}><Glyph name="edit"/>Написать</NavLink>}
      <nav>{items.map(([path,label,icon])=><NavLink to={path} key={path} onClick={()=>menu(false)}><Glyph name={icon}/>{label}</NavLink>)}
        {personal&&<button className="hm-accounts-link" aria-haspopup="dialog" onClick={showAccounts}><Layers size={19} strokeWidth={1.7}/>Мои ящики<small>{accounts.length}</small></button>}
      </nav>
      <div className="hm-bottom">
        <Install/>
        <button className="hm-ident" title={personal?'Мои ящики':'Скопировать'} onClick={personal?showAccounts:()=>void copy(address)}>
          <Initial address={address}/><span>{address.split('@')[0]}<small>{address.includes('@')?'@'+address.split('@')[1]:'Администратор'}</small></span>
          {personal?<ChevronsUpDown size={16}/>:<Glyph name="copy"/>}
        </button>
        <button className="hm-exit" disabled={!!pending} onClick={()=>void signOut()}><Glyph name="logout"/>{accounts.length>1?'Выйти из ящика':'Выйти'}</button>
      </div>
    </aside>
    <main className="hm-content" key={pathname}>{children||<Outlet/>}</main>
    <nav className="hm-dock">{[items[0],...(canSend?[['/compose','Написать','edit']]:[]),...items.slice(1)].map(([path,label,icon])=><NavLink to={path} key={path}><Glyph name={icon}/>{label}</NavLink>)}</nav>
    {personal&&<dialog className="hm-dialog hm-accounts" ref={panel} aria-labelledby="accounts-title"
      onClick={e=>{if(e.target===panel.current&&!pending)panel.current?.close()}}
      onCancel={e=>{if(pending)e.preventDefault()}}>
      <div>
        <header><h2 id="accounts-title">Мои ящики</h2><button className="hm-tool" disabled={!!pending} aria-label="Закрыть" onClick={()=>panel.current?.close()}><Glyph name="close"/></button></header>
        <div className="hm-account-list">
          {accounts.map(item=>{
            const current=item.key===user.accountKey
            return <div className="hm-account-row" key={item.key} data-current={current}>
              <button className="hm-account-select" aria-pressed={current} disabled={!!pending} onClick={()=>void choose(item.key)}>
                <Initial address={item.address}/>
                <span><strong>{item.address.split('@')[0]}</strong><small>@{item.address.split('@')[1]}</small></span>
                {!!item.unread&&<small className="hm-unread" aria-label={'Непрочитанных писем '+item.unread}>{item.unread>99?'99+':item.unread}</small>}
                {current?<Glyph name="check"/>:pending===item.key?<span className="hm-spin"><Glyph name="refresh"/></span>:null}
              </button>
              <button className="hm-tool" aria-label={'Скопировать '+item.address} title="Скопировать адрес" onClick={()=>void copy(item.address)}><Glyph name="copy"/></button>
            </div>
          })}
        </div>
        {error&&<div className="hm-error" role="alert">{error}</div>}
        {accounts.length<user.maxAccounts?
          <button className="hm-add-account" disabled={!!pending} onClick={()=>{panel.current?.close();navigate('/add-account')}}>
            <Plus size={19}/>Добавить ящик
          </button>:<p>Чтобы добавить ящик, выйдите из одного из подключённых.</p>}
        <footer>
          <button disabled={!!pending} onClick={()=>void signOut()}><Glyph name="logout"/>Выйти из ящика</button>
          {accounts.length>1&&<button disabled={!!pending} onClick={()=>void signOut(true)}>Выйти из всех</button>}
        </footer>
      </div>
    </dialog>}
  </div>
}
