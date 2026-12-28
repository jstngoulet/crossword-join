// Only the public controls are cached. Session messages never use HTTP on this site.
const cacheName = 'crossword-join-v5';
const urls = ['./','./guest.js','./guest.css'].map(path=>new URL(path,self.registration.scope).href);
self.addEventListener('install', event=>{
  event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(urls)));
});
self.addEventListener('activate', event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('crossword-join-') && key!==cacheName).map(key=>caches.delete(key)))));
});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  url.hash='';
  if (event.request.method==='GET' && urls.includes(url.href)) {
    event.respondWith(fetch(event.request).then(response=>{
      if(!response.ok) throw Error('Offline');
      return response;
    }).catch(()=>caches.open(cacheName).then(cache=>cache.match(url.href))));
  }
});
