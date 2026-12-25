import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { Brand, Glyph, Install, Scenery } from '@/Scenery'
import toast from 'react-hot-toast'

export default function Layout({children}:{children?:React.ReactNode}){
  const {user,logout}=useAuth()
  const {pathname}=useLocation()
  const [open,menu]=useState(false)
  const address=user?.mailboxAddress||(user?.role==='user'?user.username+'@'+user.mailDomain:user?.username)
  const canSend=user?.role==='admin'||user?.role==='mailbox'||!!user?.can_send
  const items=[
    ['/mailbox','Входящие','inbox'],
    ...(canSend?[['/sent','Отправленные','sent']]:[]),
    ['/dashboard',user?.role==='admin'?'Управление':'Мой адрес','user']
  ]
  return <div className={'hm-app'+(open?' expanded':'')} onKeyDown={e=>{if(e.key==='Escape')menu(false)}}>
    <Scenery/>
    <div className="hm-mobile"><button className="hm-tool" aria-expanded={open} aria-label="Меню" onClick={()=>menu(!open)}><Glyph name="menu"/></button><Brand/><Install/></div>
    {open&&<button className="hm-shade" aria-label="Закрыть меню" onClick={()=>menu(false)}/>}
    <aside className="hm-rail">
      <Brand/>
      {canSend&&<NavLink to="/compose" className="hm-go" onClick={()=>menu(false)}><Glyph name="edit"/>Написать</NavLink>}
      <nav>{items.map(([path,label,icon])=><NavLink to={path} key={path} onClick={()=>menu(false)}><Glyph name={icon}/>{label}</NavLink>)}</nav>
      <div className="hm-bottom">
        <Install/>
        <button className="hm-ident" title="Скопировать адрес" onClick={async()=>{
          try{await navigator.clipboard.writeText(address||'');toast.success('Скопировано')}catch{toast.error('Буфер обмена недоступен')}
        }}><b>{address?.charAt(0).toUpperCase()}</b><span>{address?.split('@')[0]}<small>{address?.includes('@')?'@'+address.split('@')[1]:'Администратор'}</small></span><Glyph name="copy"/></button>
        <button className="hm-exit" onClick={()=>logout()}><Glyph name="logout"/>Выйти</button>
      </div>
    </aside>
    <main className="hm-content" key={pathname}>{children||<Outlet/>}</main>
    <nav className="hm-dock">{[items[0],...(canSend?[['/compose','Написать','edit']]:[]),...items.slice(1)].map(([path,label,icon])=><NavLink to={path} key={path}><Glyph name={icon}/>{label}</NavLink>)}</nav>
  </div>
}

