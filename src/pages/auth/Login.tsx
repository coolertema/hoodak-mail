import { useState, useRef, useEffect } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { apiFetch } from '@/lib/api'
import { Brand, Glyph, Install, Scenery } from '@/Scenery'
import toast from 'react-hot-toast'

interface Config {signupEnabled:boolean; mailDomain:string; turnstileSiteKey?:string}
interface Challenge {
  render:(el:HTMLElement,options:Record<string,unknown>)=>string
  reset:(id:string)=>void
  remove:(id:string)=>void
}
const turnstile=()=> (window as Window & {turnstile?:Challenge}).turnstile
function Captcha({site,onToken,attempt}:{site:string;onToken:(s:string)=>void;attempt:number}){
  const element=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    let id:string|undefined
    const render=()=>{
      if(!element.current||!turnstile())return
      id=turnstile()!.render(element.current,{sitekey:site,theme:'dark',size:'flexible',callback:onToken,
        'expired-callback':()=>onToken(''),'error-callback':()=>onToken('')})
    }
    const fail=()=>toast.error('Не удалось загрузить проверку. Обновите страницу.')
    let script=document.querySelector<HTMLScriptElement>('script[data-hoodak-turnstile]')
    if(!script){
      script=document.createElement('script')
      script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      script.dataset.hoodakTurnstile='1'
      script.async=true
      document.head.appendChild(script)
    }
    if(turnstile())render()
    else {script.addEventListener('load',render);script.addEventListener('error',fail)}
    return ()=>{
      script.removeEventListener('load',render);script.removeEventListener('error',fail)
      if(id!==undefined)turnstile()?.remove(id)
    }
  },[site,onToken,attempt])
  return <div ref={element} className="hm-captcha"/>
}
export default function Login({adding=false}:{adding?:boolean}){
  const {login,checkSession,user,isLoading}=useAuth()
  const navigate=useNavigate()
  const [signup,change]=useState(false)
  const [config,configure]=useState<Config>({signupEnabled:false,mailDomain:'hoodak-team.lol'})
  const [username,setName]=useState('')
  const [password,setPass]=useState('')
  const [again,setAgain]=useState('')
  const [reveal,show]=useState(false)
  const [token,setToken]=useState('')
  const [loading,busy]=useState(false)
  const [attempt,retry]=useState(0)
  const [error,warn]=useState('')
  const demo=false
  useEffect(()=>{apiFetch<Config>('/api/public-config').then(configure).catch(()=>warn('Не удалось проверить доступность регистрации. Обновите страницу.'))},[])
  function toggle(value:boolean){
    if(loading||value===signup)return
    if(value)setName(n=>n.split('@')[0].toLowerCase())
    change(value);show(false);setPass('');setAgain('');setToken('');warn('')
  }
  async function submit(event:React.FormEvent){
    event.preventDefault()
    if(loading)return
    if(demo){navigate('/mailbox');return}
    const name=username.trim()
    if(!name||!password)return warn('Введите логин и пароль.')
    if(signup){
      if(!/^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/.test(name))return warn('Логин от 3 до 32 символов. Используйте латиницу, цифры и знаки . _ - внутри имени.')
      if(password.length<8||password.length>72||!/[a-zA-Z]/.test(password)||!/\d/.test(password))return warn('Нужно от 8 до 72 символов, латинская буква и цифра.')
      if(again!==password)return warn('Пароли не совпадают.')
      if(config.turnstileSiteKey&&!token)return warn('Пройдите проверку от ботов.')
    }
    busy(true);warn('')
    try{
      if(signup){
        const result=await apiFetch<{success:boolean;address:string;accountKey:string}>('/api/register',{method:'POST',body:JSON.stringify({username:name,password,turnstileToken:token})})
        try {
          await checkSession(result.accountKey,true)
        } catch {
          change(false);show(false);setToken('');setAgain('');setPass('')
          warn('Ящик создан. Войдите с указанным паролем.')
          return
        }
        toast.success('Адрес '+result.address+' создан')
      }else await login({username:name,password})
      navigate(adding?'/mailbox':'/dashboard',{replace:true})
    }catch(e){
      if(signup && e instanceof Error && 'accountCreated' in e && e.accountCreated){
        change(false);show(false);setAgain('');setPass('')
      }
      warn(e instanceof Error?e.message:'Попробуйте ещё раз.')
      retry(x=>x+1);setToken('')
    }finally{busy(false)}
  }
  if(isLoading)return <div className="hm-entry"/>
  if(user&&!loading&&(!adding||user.accountKey==='main'))return <Navigate to="/dashboard" replace/>
  if(adding&&!user&&!loading)return <Navigate to="/login" replace/>
  return <div className={'hm-entry'+(signup?' joining':'')}>
    <Scenery/>
    <div className="hm-top"><Brand/><Install/></div>
    <div className="hm-panel">
      {adding&&<button className="hm-return" disabled={loading} onClick={()=>navigate('/mailbox',{replace:true})}><Glyph name="back"/>К письмам</button>}
      <div className="hm-letter" aria-hidden="true"><div className="hm-slip"><i/><i/></div><div className="hm-pocket"/><div className="hm-flap"/></div>
      <h1>{signup?'Новая почта':adding?'Добавить ящик':'Вход в почту'}</h1>
      <p className="hm-sub">{adding?(signup?'Выберите имя для нового ящика':'Войдите в другой ящик HoodakMail'):signup?'Выберите имя для своего ящика':config.mailDomain}</p>
      {config.signupEnabled&&<div className="hm-switch" role="group" aria-label="Действие">
        <button type="button" aria-pressed={!signup} onClick={()=>toggle(false)}>Вход</button>
        <button type="button" aria-pressed={signup} onClick={()=>toggle(true)}>Регистрация</button>
      </div>}
      <form method="post" onSubmit={submit} autoComplete={demo?'off':'on'}>
        <label htmlFor="hm-name">{signup?'Адрес почты':'Логин или почта'}</label>
        <div className="hm-field"><Glyph name="mail"/>
          <input disabled={loading} autoCapitalize="none" spellCheck={false} autoCorrect="off" autoComplete={demo?'off':'username'} id="hm-name" placeholder={signup?'Имя ящика':'Имя или адрес почты'} value={username}
           onChange={e=>setName(signup?e.target.value.toLowerCase().split('@')[0]:e.target.value)}/>
          {signup&&<span>@{config.mailDomain}</span>}
        </div>
        <label htmlFor="hm-pass">Пароль</label>
        <div className="hm-field"><Glyph name="lock"/>
          <input id="hm-pass" disabled={loading} type={reveal?'text':'password'} placeholder={signup?'От 8 символов':'Введите пароль'} autoComplete={signup||demo?'new-password':'current-password'} value={password} onChange={e=>setPass(e.target.value)}/>
          <button type="button" className="hm-tool" aria-label={reveal?'Скрыть пароль':'Показать пароль'} onClick={()=>show(!reveal)}><Glyph name={reveal?'hide':'eye'}/></button>
        </div>
        {signup&&<div className="hm-confirm">
          <small className={password.length>=8&&password.length<=72&&/[a-zA-Z]/.test(password)&&/\d/.test(password)?'valid':''}>8–72 символа, латинская буква и цифра</small>
          <label htmlFor="hm-repeat">Повторите пароль</label>
          <div className="hm-field"><Glyph name="lock"/><input id="hm-repeat" disabled={loading} type={reveal?'text':'password'} autoComplete="new-password" value={again} onChange={e=>setAgain(e.target.value)} placeholder="Ещё раз"/>{again&&again===password&&<Glyph name="check"/>}</div>
          {config.turnstileSiteKey&&<Captcha site={config.turnstileSiteKey} onToken={setToken} attempt={attempt}/>}
        </div>}
        {error&&<div className="hm-error" role="alert" key={attempt}>{error}</div>}
        <button type="submit" className="hm-go" disabled={loading}>{loading?'Подождите…':demo?'Открыть демо':signup?'Создать аккаунт':adding?'Подключить ящик':'Войти'}<Glyph name={loading?'refresh':'arrow'}/></button>
      </form>
      <p className="hm-foot">{demo?'Демо без отправки данных. Пароль не нужен.':signup?'Создавая аккаунт, вы соглашаетесь не использовать HoodakMail для спама и незаконных действий.':<><Glyph name="lock"/>Защищено Cloudflare</>}</p>
    </div>
  </div>
}

