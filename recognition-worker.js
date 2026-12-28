/* Everything runs in this device's worker; no inference requests leave the browser. */
'use strict';
importScripts('./vendor/ort.wasm.min.js','./vendor/opencv.js','./road-engine.js');
let enginePromise=null;
let inFlight=false;
const post=(kind,extra={})=>self.postMessage({kind,...extra});
async function engine(){
  if(!enginePromise){
    enginePromise=(async()=>{
      post('progress',{text:'正在初始化 OpenCV…'});
      if(!self.cv.Mat)await new Promise((resolve,reject)=>{
        self.cv.onRuntimeInitialized=()=>resolve();
        self.cv.onAbort=why=>reject(Error(String(why)));
      });
      post('progress',{text:'正在載入離線 SegFormer-B0 模型…'});
      ort.env.wasm.numThreads=1; // iOS supports single-threaded WASM without COOP/COEP.
      ort.env.wasm.proxy=false;
      ort.env.wasm.wasmPaths=new URL('./vendor/',self.location.href).href;
      ort.env.logLevel='warning';
      const url=new URL('./model/segformer.onnx',self.location.href).href;
      const session=await ort.InferenceSession.create(url,{
        executionProviders:['wasm'],graphOptimizationLevel:'all',
        enableCpuMemArena:false,enableMemPattern:false,executionMode:'sequential'
      });
      post('progress',{text:'模型已載入，正在分析道路影像…'});
      return new LaneRoadEngine(self.cv,ort,session);
    })().catch(e=>{enginePromise=null;throw e;});
  }
  return enginePromise;
}
self.onmessage=async ({data})=>{
  if(data.kind!=='analyze')return;
  if(inFlight){post('error',{id:data.id,message:'上一筆辨識尚未完成，請稍候。'});return;}
  inFlight=true;
  try{
    const e=await engine();
    const r=await e.analyzeRGBA(new Uint8ClampedArray(data.buffer),data.width,data.height,!!data.includeMasks);
    const result={kind:'result',id:data.id,width:r.width,height:r.height,buffer:r.rgba.buffer};
    const transfers=[r.rgba.buffer];
    if(r.masks){result.masks=r.masks.map(m=>m.buffer);transfers.push(...result.masks);}
    self.postMessage(result,transfers);
  }catch(e){
    console.error(e);
    post('error',{id:data.id,message:e?.message||String(e)});
  }finally{inFlight=false;}
};
