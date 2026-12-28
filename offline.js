/* iPhone PWA adapter for the original app. */
'use strict';
const cacheInfo=document.querySelector('#cache-info');
const cacheButton=document.querySelector('#cache-button');
const cacheProgress=document.querySelector('#cache-progress');
let offlineReady=false, preparing=false, serviceRegistration=null;
let activeWorker=null, workerCounter=0, activeRequest=null;
function setCacheState(ready,text,working=false,progress=null){
  offlineReady=ready;preparing=working;
  cacheInfo.textContent=text;
  cacheInfo.dataset.ready=String(ready);
  cacheButton.hidden=ready;cacheButton.disabled=working;
  cacheButton.textContent=working?'下載中…':'準備離線';
  if(progress===null)cacheProgress.hidden=true;
  else{cacheProgress.hidden=false;cacheProgress.value=progress;}
  document.dispatchEvent(new CustomEvent('offline-ready',{detail:{ready}}));
}
async function getServiceWorker(){
  if(!serviceRegistration)throw Error('離線儲存服務尚未啟動。');
  const reg=await navigator.serviceWorker.ready;
  return navigator.serviceWorker.controller||reg.active;
}
async function bootOffline(){
  if(!window.isSecureContext||!('serviceWorker' in navigator)||typeof WebAssembly==='undefined'){
    setCacheState(false,'請用 Safari 開啟 HTTPS 網址（不可直接開啟本機 HTML 檔）。');
    cacheButton.disabled=true;return;
  }
  setCacheState(false,'正在檢查離線資源…',true);
  try{
    navigator.serviceWorker.addEventListener('message',({data:m})=>{
      if(m.kind==='cache-progress'){
        setCacheState(false,'正在下載離線模型與運算工具（'+m.done+' / '+m.total+'）…',true,m.done/m.total);
      }else if(m.kind==='cache-status'){
        if(m.ready)setCacheState(true,'離線資源已備妥｜現在可關閉網路');
        else setCacheState(false,'首次使用需連網下載離線資源（約 38 MB）。');
      }else if(m.kind==='cache-error'){
        setCacheState(false,'離線資源下載失敗：'+m.message+'。請保持連網後重試。');
      }
    });
    serviceRegistration=await navigator.serviceWorker.register('./service-worker.js',{scope:'./'});
    await navigator.serviceWorker.ready;
    const worker=await getServiceWorker();worker.postMessage({kind:'status'});
    navigator.serviceWorker.addEventListener('controllerchange',async()=>{(await getServiceWorker()).postMessage({kind:'status'});});
  }catch(e){setCacheState(false,'無法準備離線資源：'+e.message+'。請重新整理頁面。');}
}
cacheButton.addEventListener('click',async()=>{
  if(preparing||offlineReady)return;
  setCacheState(false,'開始下載離線資源…',true,0);
  try{
    // Persistence is optional; Safari can decline. Cached files may still be evicted.
    try{await navigator.storage?.persist?.();}catch{}
    const worker=await getServiceWorker();worker.postMessage({kind:'prepare'});
  }catch(e){setCacheState(false,'下載失敗：'+e.message+'。請重試。');}
});
window.addEventListener('pageshow',async()=>{
  if(serviceRegistration&&!preparing)try{(await getServiceWorker()).postMessage({kind:'status'});}catch{}
});
bootOffline();
function resetWorker(){
  if(activeWorker)activeWorker.terminate();
  activeWorker=null;
}
function stopRequest(abortError){
  if(activeRequest){
    const req=activeRequest;activeRequest=null;
    req.cleanup();req.reject(abortError);
  }
  resetWorker();
}
function createWorker(){
  const w=new Worker('./recognition-worker.js');
  w.onmessage=({data:m})=>{
    if(m.kind==='progress'){
      document.dispatchEvent(new CustomEvent('recognition-progress',{detail:m.text}));return;
    }
    if(!activeRequest||m.id!==activeRequest.id)return;
    const req=activeRequest;activeRequest=null;req.cleanup();
    if(m.kind==='error')req.reject(Error(m.message));
    else if(m.kind==='result')req.resolve(m);
    else req.reject(Error('辨識回傳格式錯誤。'));
  };
  w.onerror=e=>stopRequest(Error(e.message||'此裝置無法啟動離線辨識，請重新開啟並重試。'));
  w.onmessageerror=()=>stopRequest(Error('辨識資料傳輸失敗。'));
  return w;
}
async function toPixels(blob){
  const url=URL.createObjectURL(blob);
  try{
    const image=new Image();image.src=url;await image.decode();
    const w=image.naturalWidth,h=image.naturalHeight;
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    ctx.drawImage(image,0,0,w,h);
    const data=ctx.getImageData(0,0,w,h);
    canvas.width=canvas.height=1;
    return{width:w,height:h,buffer:data.data.buffer};
  }finally{URL.revokeObjectURL(url);}
}
function abortError(){return new DOMException('已取消辨識','AbortError');}
async function offlineDetect(blob,signal){
  if(!offlineReady)throw Error('請先連網，按下「準備離線」並等待完成。');
  if(signal?.aborted)throw abortError();
  const pixels=await toPixels(blob);
  if(signal?.aborted)throw abortError();
  if(activeRequest)throw Error('上一筆辨識尚未完成，請稍候。');
  if(!activeWorker)activeWorker=createWorker();
  const id=++workerCounter;
  const m=await new Promise((resolve,reject)=>{
    let timeout;
    const abort=()=>stopRequest(abortError());
    const cleanup=()=>{clearTimeout(timeout);signal?.removeEventListener('abort',abort);};
    activeRequest={id,resolve,reject,cleanup};
    signal?.addEventListener('abort',abort,{once:true});
    timeout=setTimeout(()=>stopRequest(Error('本機辨識逾時，請關閉其他程式後重試。')),180000);
    try{activeWorker.postMessage({kind:'analyze',id,...pixels},[pixels.buffer]);}
    catch(e){stopRequest(e);}
  });
  if(signal?.aborted)throw abortError();
  const canvas=document.createElement('canvas');canvas.width=m.width;canvas.height=m.height;
  const ctx=canvas.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(m.buffer),m.width,m.height),0,0);
  try{
    return await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('無法建立辨識結果。')),'image/png'));
  }finally{canvas.width=canvas.height=1;}
}
window.addEventListener('pagehide',()=>stopRequest(abortError()));
// Keep the original result download. iOS supports saving files or using the Share sheet.
function releaseOfflinePhoto(){}
async function shareOfflinePhoto(blob){
  if(!blob)return;
  try{
    const file=new File([blob],'車道線辨識.png',{type:'image/png'});
    if(navigator.canShare?.({files:[file]})){
      await navigator.share({files:[file],title:'車道線辨識結果'});
      return true;
    }
  }catch(e){if(e.name==='AbortError')return true;console.warn(e);}
  return false;
}
