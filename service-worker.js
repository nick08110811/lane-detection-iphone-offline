// Every byte necessary to analyze photos is explicitly cached and checked.
const VERSION='lane-iphone-offline-v1';
const SHELL=['index.html','app.css','app.js','offline.js','recognition-worker.js','road-engine.js',
  'manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png'];
const RESOURCES=['vendor/opencv.js','vendor/ort.wasm.min.js',
  'vendor/ort-wasm-simd-threaded.mjs','vendor/ort-wasm-simd-threaded.wasm','model/segformer.onnx','model/config.json'];
const ASSETS=[...SHELL,...RESOURCES];
const base=new URL(self.registration.scope);
const path=p=>new URL(p,base).href;
let preparePromise=null;
async function verifyCache(){
  const cache=await caches.open(VERSION);
  const checks=await Promise.all(ASSETS.map(async p=>!!await cache.match(path(p))));
  return {ready:checks.every(Boolean),done:checks.filter(Boolean).length,total:ASSETS.length};
}
async function broadcast(message){
  const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const client of clients)client.postMessage(message);
}
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{const cache=await caches.open(VERSION);await cache.addAll(SHELL.map(path));await self.skipWaiting();})());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith('lane-iphone-offline-')&&key!==VERSION)await caches.delete(key);
    await self.clients.claim();
  })());
});
async function prepare(){
  if(preparePromise)return preparePromise;
  preparePromise=(async()=>{
    const cache=await caches.open(VERSION);
    let progress=await verifyCache();
    await broadcast({kind:'cache-progress',...progress});
    for(const rel of ASSETS){
      if(await cache.match(path(rel)))continue;
      const response=await fetch(path(rel),{cache:'no-store',credentials:'same-origin'});
      if(!response.ok)throw Error('無法下載 '+rel+'（'+response.status+'）');
      // No CDN dependencies: all model, JS and WASM files are same-origin.
      await cache.put(path(rel),response);
      progress=await verifyCache();await broadcast({kind:'cache-progress',...progress});
    }
    progress=await verifyCache();
    if(!progress.ready)throw Error('離線資料尚未完整，請重新下載。');
    await broadcast({kind:'cache-status',...progress});
  })().catch(async e=>broadcast({kind:'cache-error',message:e.message||String(e)}))
      .finally(()=>{preparePromise=null;});
  return preparePromise;
}
self.addEventListener('message',event=>{
  if(event.data?.kind==='prepare')event.waitUntil(prepare());
  else if(event.data?.kind==='status')event.waitUntil((async()=>{event.source?.postMessage({kind:'cache-status',...await verifyCache()});})());
});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
  const rel=url.pathname.slice(base.pathname.length);
  const asset=ASSETS.includes(rel)?rel:null;
  if(event.request.mode==='navigate'){
    event.respondWith((async()=>{
      const cache=await caches.open(VERSION);
      return (await cache.match(path('index.html')))||fetch(event.request);
    })());return;
  }
  if(asset)event.respondWith((async()=>{
    const cache=await caches.open(VERSION);
    // Canonical cache key also covers loader-generated search parameters.
    return (await cache.match(path(asset)))||fetch(event.request);
  })());
});
