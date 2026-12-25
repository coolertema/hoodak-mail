// Network-only: do not keep messages, downloads or auth responses offline.
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url)
  if(event.request.mode!=='navigate'||event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/'))return
  event.respondWith(fetch(event.request).catch(()=>new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HoodakMail</title><body style="color:#eef2ff;background:#121b31;font:16px system-ui;display:grid;place-items:center;min-height:90vh;text-align:center"><div><h1>HoodakMail</h1><p>Нет подключения к сети</p><a style="color:#bfdaff" href="/">Попробовать снова</a></div></body></html>',{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'}})))
})
