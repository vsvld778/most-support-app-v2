const PREFIX = 'most-requests-phone:' + self.registration.scope + ':';
const CACHE = PREFIX + '1';
const SHELL=['./','./index.html','./styles.css?v=2.2.0-demo1','./appearance.css?v=2.0.0','./theme.js?v=2.0.0','./icons.js','./i18n.js?v=2.2.0-demo1','./app.js?v=2.4.0-demo1','./runtime-config.js','./modules/plan.js?v=2.0.1','./modules/work.js?v=2.0.1','./modules/life.js?v=2.0.1','./modules/help.js?v=2.1.0-demo1','./assets/logo-mark.webp','./assets/hero-people.webp'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url),scope=new URL(self.registration.scope);
  if(event.request.method!=='GET'||url.origin!==scope.origin||!url.pathname.startsWith(scope.pathname))return;
  if(url.pathname.includes('/api/')||url.pathname.includes('/backend/'))return;
  const relative='./'+url.pathname.slice(scope.pathname.length);
  const allowed=relative==='./'||SHELL.some(path=>path.split('?')[0]===relative);
  if(!allowed)return;
  event.respondWith(fetch(event.request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy));}return response;}).catch(async()=>{const cache=await caches.open(CACHE);return await cache.match(event.request,{ignoreSearch:true})||(event.request.mode==='navigate'?await cache.match('./index.html'):Response.error());}));
});
