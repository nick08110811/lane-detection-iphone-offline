/* Original road_engine.py algorithms, ported to OpenCV.js and ONNX Runtime Web.
 * A worker owns all Mats and inference sessions. No image bytes are uploaded. */
(function(root){
'use strict';
const roundEven=x=>{const f=Math.floor(x),r=x-f;return r===.5?(f%2===0?f:f+1):Math.round(x);};
const u8=m=>new Uint8Array(m.data);
const f32=Math.fround;
const mean=[.485,.456,.406].map(f32),std=[.229,.224,.225].map(f32);
const MODEL_W=512,MODEL_H=512, PIXELS=MODEL_W*MODEL_H;
const gamma=Uint8Array.from({length:256},(_,i)=>roundEven(255*Math.pow(i/255,.65)));
class Scope {
  constructor(cv){this.cv=cv;this.objects=[];}
  own(x){this.objects.push(x);return x;}
  mat(...args){return this.own(new this.cv.Mat(...args));}
  zeros(h,w){return this.own(this.cv.Mat.zeros(h,w,this.cv.CV_8UC1));}
  mask(h,w,b){const m=this.mat(h,w,this.cv.CV_8UC1);m.data.set(b);return m;}
  close(){for(let i=this.objects.length-1;i>=0;i--)this.objects[i].delete();this.objects.length=0;}
}
function weights(oldSize,newSize){
  const start=new Int32Array(newSize),coeff=[];
  const scale=oldSize/newSize,filterScale=Math.max(1,scale),one=1<<22;
  for(let d=0;d<newSize;d++){
    const center=(d+.5)*scale,a=Math.max(0,Math.trunc(center-filterScale+.5)),b=Math.min(oldSize,Math.trunc(center+filterScale+.5));
    start[d]=a;const row=[];let sum=0;
    for(let k=a;k<b;k++){const v=Math.max(0,1-Math.abs((k+.5-center)/filterScale));row.push(v);sum+=v;}
    coeff.push(Int32Array.from(row,v=>Math.trunc(v/sum*one+.5)));
  }
  return{start,coeff};
}
function pillowResize(src,w,h,nw,nh){
  // Exact Pillow BILINEAR: antialiasing when shrinking, 22-bit coefficients and rounding each pass.
  let temp=src;
  const rounding=1<<21;
  if(w!==nw){
    temp=new Uint8Array(nw*h*3);const wx=weights(w,nw);
    for(let y=0;y<h;y++)for(let x=0;x<nw;x++){
      let off=(y*w+wx.start[x])*3,dst=(y*nw+x)*3;const ws=wx.coeff[x];
      for(let c=0;c<3;c++){
        let sum=rounding;for(let k=0;k<ws.length;k++)sum+=src[off+3*k+c]*ws[k];
        temp[dst+c]=Math.min(255,Math.max(0,sum>>22));
      }
    }
  }
  if(h===nh)return temp;
  const out=new Uint8Array(nw*nh*3),wy=weights(h,nh);
  for(let y=0;y<nh;y++){
    const ws=wy.coeff[y],off=wy.start[y]*nw*3;
    for(let x=0;x<nw*3;x++){
      let sum=rounding;for(let k=0;k<ws.length;k++)sum+=temp[off+k*nw*3+x]*ws[k];
      out[y*nw*3+x]=Math.min(255,Math.max(0,sum>>22));
    }
  }
  return out;
}
class RoadEngine {
  constructor(cv,ort,session){this.cv=cv;this.ort=ort;this.session=session;}
  scaled(s,img,w,h,mode){
    const m=s.mat();this.cv.resize(img,m,new this.cv.Size(w,h),0,0,mode);return m;
  }
  ellipse(s,n){return s.own(this.cv.getStructuringElement(this.cv.MORPH_ELLIPSE,new this.cv.Size(n,n)));}
  convert(s,img,code){const m=s.mat();this.cv.cvtColor(img,m,code);return u8(m);}
  channel(s,h,w,interleaved,c){
    const data=new Uint8Array(h*w);
    for(let i=0;i<data.length;i++)data[i]=interleaved[i*3+c];
    return s.mask(h,w,data);
  }
  components(s,mask){
    const cv=this.cv,labels=s.mat(),stats=s.mat(),centroids=s.mat();
    const n=cv.connectedComponentsWithStats(mask,labels,stats,centroids,8,cv.CV_32S);
    const labs=new Int32Array(labels.data32S),areas=new Int32Array(n),statsData=stats.data32S;
    let largest=1;
    for(let i=0;i<n;i++){areas[i]=statsData[i*stats.cols+cv.CC_STAT_AREA];if(i>=2&&areas[i]>areas[largest])largest=i;}
    return{n,labels:labs,areas,largest};
  }
  async predictRoad(image,w,h){
    const cv=this.cv,ort=this.ort;
    const bgr=pillowResize(u8(image),image.cols,image.rows,MODEL_W,MODEL_H);
    const input=new Float32Array(3*PIXELS),scale=f32(1/255);
    for(let i=0;i<PIXELS;i++)for(let c=0;c<3;c++){
      input[c*PIXELS+i]=f32(f32(f32(bgr[3*i+2-c]*scale)-mean[c])/std[c]);
    }
    const tensor=new ort.Tensor('float32',input,[1,3,MODEL_H,MODEL_W]);
    let output,logits,dims;
    try{
      output=await this.session.run({pixel_values:tensor});
      const v=output.logits;logits=new Float32Array(v.data);dims=v.dims.slice();
    }finally{
      if(output)for(const k of Object.keys(output))output[k].dispose?.();
      tensor.dispose?.();
    }
    const n=w*h,classes=dims[1],lh=dims[2],lw=dims[3],plane=lh*lw;
    const peak=new Float32Array(n),total=new Float32Array(n),road=new Float32Array(n),obstacles=new Float32Array(n);
    const labels=new Uint8Array(n);peak.fill(-Infinity);
    const s=new Scope(cv);
    try{
      const src=s.mat(lh,lw,cv.CV_32FC1),dst=s.mat();
      for(let pass=0;pass<2;pass++)for(let c=0;c<classes;c++){
        src.data32F.set(logits.subarray(c*plane,(c+1)*plane));cv.resize(src,dst,new cv.Size(w,h),0,0,cv.INTER_LINEAR);
        const scores=dst.data32F;
        if(pass===0){
          for(let i=0;i<n;i++)if(scores[i]>peak[i]){peak[i]=scores[i];labels[i]=c;}
        }else{
          for(let i=0;i<n;i++){
            const v=f32(Math.exp(f32(scores[i]-peak[i])));
            total[i]=f32(total[i]+v);
            if(c===0)road[i]=v;
            if(c>=11&&c<=18)obstacles[i]=f32(obstacles[i]+v);
          }
        }
      }
    }finally{s.close();}
    const isRoad=new Uint8Array(n);
    for(let i=0;i<n;i++){road[i]=f32(road[i]/total[i]);obstacles[i]=f32(obstacles[i]/total[i]);isRoad[i]=labels[i]===0?1:0;}
    return{road,obstacles,isRoad};
  }
  refineRoadMask(p,image,w,h){
    const cv=this.cv,s=new Scope(cv),n=w*h,D=Math.max(w,h);
    try{
      const core=new Uint8Array(n);
      for(let i=0;i<n;i++)if(p.road[i]>=f32(.91))core[i]=255;
      const kernel=this.ellipse(s,2*Math.max(1,roundEven(D*.005))+1),opened=s.mat();
      cv.morphologyEx(s.mask(h,w,core),opened,cv.MORPH_OPEN,kernel);
      const c=this.components(s,opened),result=new Uint8Array(n);
      if(c.n<=1){
        for(let i=0;i<n;i++)if(p.isRoad[i]&&p.obstacles[i]<f32(.25))result[i]=255;
        return s.mask(h,w,result).clone();
      }
      const left=new Int32Array(h),right=new Int32Array(h),any=new Uint8Array(h),main=new Uint8Array(n);
      right.fill(w-1);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=y*w+x;
        if(c.labels[i]===c.largest){main[i]=255;if(!any[y]){left[y]=x;any[y]=1;}right[y]=x;}
      }
      const near=s.mat();cv.dilate(s.mask(h,w,main),near,kernel);const nearCore=u8(near);
      const hsv=this.convert(s,this.scaled(s,image,w,h,cv.INTER_AREA),cv.COLOR_BGR2HSV),terrain=new Uint8Array(n);
      for(let i=0;i<n;i++){const hue=hsv[3*i],sat=hsv[3*i+1];if(hue>=10&&hue<=90&&sat>=68)terrain[i]=255;}
      const clean=s.mat();cv.morphologyEx(s.mask(h,w,terrain),clean,cv.MORPH_OPEN,this.ellipse(s,3));const t=u8(clean);
      const band=roundEven(w*.035);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=y*w+x;
        const r=(nearCore[i]!==0&&p.road[i]>=f32(.73))||(any[y]&&x>=left[y]&&x<=right[y]&&p.isRoad[i]);
        const side=Math.abs(x-left[y])<=band||Math.abs(x-right[y])<=band;
        if(r&&!(side&&t[i]!==0))result[i]=255;
      }
      const obsMask=new Uint8Array(n);
      for(let i=0;i<n;i++)if(p.obstacles[i]>=f32(.48))obsMask[i]=255;
      const obs=this.components(s,s.mask(h,w,obsMask)),min=Math.max(6,roundEven(D*D*.00004)),selected=new Uint8Array(n);
      for(let i=0;i<n;i++)if(obs.labels[i]>0&&obs.areas[obs.labels[i]]>=min)selected[i]=255;
      const excluded=s.mat();cv.dilate(s.mask(h,w,selected),excluded,this.ellipse(s,2*Math.max(1,roundEven(D*.013))+1));
      const ex=excluded.data;for(let i=0;i<n;i++)if(ex[i])result[i]=0;
      return s.mask(h,w,result).clone();
    }finally{s.close();}
  }
  async segmentRoad(image){
    const cv=this.cv,W=image.cols,H=image.rows,scale=Math.min(1,1024/Math.max(W,H)),w=Math.max(1,roundEven(W*scale)),h=Math.max(1,roundEven(H*scale));
    const original=await this.predictRoad(image,w,h),s=new Scope(cv);
    try{
      const table=s.mask(1,256,gamma),light=s.mat();cv.LUT(image,table,light);
      const bright=await this.predictRoad(light,w,h);let orig=0,added=0,overlap=0;
      for(let i=0;i<w*h;i++){if(original.isRoad[i])orig++;if(bright.isRoad[i])added++;if(original.isRoad[i]&&bright.isRoad[i])overlap++;}
      const p=(added-orig)/(w*h)>=.035&&overlap>=.90*orig?bright:original;
      const refined=s.own(this.refineRoadMask(p,image,w,h));
      return this.scaled(s,refined,W,H,cv.INTER_NEAREST).clone();
    }finally{s.close();}
  }
  detectMarkings(image,roadMask){
    const cv=this.cv,s=new Scope(cv),W=image.cols,H=image.rows,scale=Math.min(1,1600/Math.max(W,H));
    const w=Math.max(1,roundEven(W*scale)),h=Math.max(1,roundEven(H*scale)),D=Math.max(w,h),n=w*h;
    try{
      const work=this.scaled(s,image,w,h,cv.INTER_AREA),road=this.scaled(s,roadMask,w,h,cv.INTER_NEAREST),inside=s.mat();
      cv.erode(road,inside,this.ellipse(s,2*Math.max(1,roundEven(D*.009))+1));
      const roi=u8(inside),hls=this.convert(s,work,cv.COLOR_BGR2HLS),hsv=this.convert(s,work,cv.COLOR_BGR2HSV);
      const L=this.channel(s,h,w,hls,1),smooth=s.mat(),narrow=s.mat(),wide=s.mat();
      cv.GaussianBlur(L,smooth,new cv.Size(3,3),0,0,cv.BORDER_DEFAULT);
      cv.GaussianBlur(smooth,narrow,new cv.Size(0,0),Math.max(2,D*.004),0,cv.BORDER_DEFAULT);
      cv.GaussianBlur(smooth,wide,new cv.Size(0,0),Math.max(3,D*.012),0,cv.BORDER_DEFAULT);
      const lum=u8(smooth),bgN=u8(narrow),bgW=u8(wide),cand=new Uint8Array(n);
      for(let i=0;i<n;i++){
        const white=hls[3*i+1]>=75&&hls[3*i+2]<=90,hue=hsv[3*i],sat=hsv[3*i+1],val=hsv[3*i+2];
        const yellow=hue>=15&&hue<=39&&sat>=75&&val>=100;
        const contrast=Math.max(0,lum[i]-bgN[i],lum[i]-bgW[i]);
        if(roi[i]&&(white||yellow)&&contrast>=17)cand[i]=255;
      }
      const closed=s.mat();cv.morphologyEx(s.mask(h,w,cand),closed,cv.MORPH_CLOSE,this.ellipse(s,3));
      cv.bitwise_and(closed,inside,closed);
      const contours=s.own(new cv.MatVector()),hier=s.mat(),selected=s.zeros(h,w);
      cv.findContours(closed,contours,hier,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE);
      for(let i=0;i<contours.size();i++){
        const c=contours.get(i);
        try{
          const area=cv.contourArea(c);if(area<7)continue;
          const {size:r}=cv.minAreaRect(c),length=Math.max(r.width,r.height),thickness=Math.max(1,Math.min(r.width,r.height));
          if(length<Math.max(8,D*.005)||length<2.6*thickness)continue;
          const curve=length>=.12*D&&length>=5*thickness;
          if(area<(curve?.15:.30)*length*thickness)continue;
          cv.drawContours(selected,contours,i,new cv.Scalar(255),cv.FILLED);
        }finally{c.delete();}
      }
      cv.bitwise_and(selected,closed,selected);
      const full=this.scaled(s,selected,W,H,cv.INTER_NEAREST);cv.bitwise_and(full,roadMask,full);
      return full.clone();
    }finally{s.close();}
  }
  detectRoadEdges(image,roadMask){
    const cv=this.cv,s=new Scope(cv),W=image.cols,H=image.rows,scale=Math.min(1,1280/Math.max(W,H));
    const w=Math.max(1,roundEven(W*scale)),h=Math.max(1,roundEven(H*scale)),n=w*h;
    try{
      const work=this.scaled(s,image,w,h,cv.INTER_AREA),road=this.scaled(s,roadMask,w,h,cv.INTER_NEAREST),c=this.components(s,road);
      if(c.n<=1)return[cv.Mat.zeros(H,W,cv.CV_8UC1),cv.Mat.zeros(H,W,cv.CV_8UC1)];
      const left=new Int32Array(h),right=new Int32Array(h),count=new Int32Array(h);right.fill(w-1);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(c.labels[y*w+x]===c.largest){
        if(!count[y])left[y]=x;count[y]++;right[y]=x;
      }
      const roadBytes=u8(road),hls=this.convert(s,work,cv.COLOR_BGR2HLS),hsv=this.convert(s,work,cv.COLOR_BGR2HSV);
      const L=this.channel(s,h,w,hls,1),bg=s.mat();
      cv.GaussianBlur(L,bg,new cv.Size(0,0),Math.max(2,w*.004),0,cv.BORDER_DEFAULT);
      const background=u8(bg),paint=new Uint8Array(n);
      for(let i=0;i<n;i++){
        const lightness=hls[3*i+1],sat=hls[3*i+2],hue=hsv[3*i],hsvSat=hsv[3*i+1],value=hsv[3*i+2];
        const bright=lightness-background[i]>=11,white=bright&&lightness>=85&&sat<=100;
        const yellow=bright&&hue>=15&&hue<=39&&hsvSat>=75&&value>=100;
        const red=(hue<=9||hue>=170)&&hsvSat>=105&&value>=100;
        if((white&&roadBytes[i])||yellow||red)paint[i]=255;
      }
      const kernel=this.ellipse(s,5),results=[];
      for(let side=0;side<2;side++){
        const boundary=side===0?left:right,inward=side===0?1:-1,inside=Math.max(8,roundEven(w*.045)),outside=Math.max(3,roundEven(w*.007));
        const cand=new Uint8Array(n);
        for(let y=0;y<h;y++){
          const b=boundary[y];if(count[y]<Math.max(8,roundEven(w*.04))||b<=2||b>=w-3)continue;
          for(let x=0;x<w;x++){const d=inward*(x-b);if(d>=-outside&&d<=inside&&paint[y*w+x])cand[y*w+x]=255;}
        }
        const candidate=s.mask(h,w,cand),connected=s.mat();cv.morphologyEx(candidate,connected,cv.MORPH_CLOSE,kernel);
        const contours=s.own(new cv.MatVector()),hier=s.mat();cv.findContours(connected,contours,hier,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE);
        const elongated=[];let longest=0;
        for(let i=0;i<contours.size();i++){
          const c=contours.get(i);
          try{
            const spanY=cv.boundingRect(c).height,{size:r}=cv.minAreaRect(c),length=Math.max(r.width,r.height),thickness=Math.max(1,Math.min(r.width,r.height));
            if(length<Math.max(18,w*.04)||length<4*thickness||spanY<10)continue;
            elongated.push([i,length]);longest=Math.max(longest,length);
          }finally{c.delete();}
        }
        const selected=s.zeros(h,w);
        for(const [i,length] of elongated)if(length>=.45*longest)cv.drawContours(selected,contours,i,new cv.Scalar(255),cv.FILLED);
        cv.bitwise_and(selected,candidate,selected);
        results.push(this.scaled(s,selected,W,H,cv.INTER_NEAREST).clone());
      }
      return results;
    }finally{s.close();}
  }
  overlay(image,mask){
    const cv=this.cv,s=new Scope(cv);
    try{
      const color=s.mat(image.rows,image.cols,image.type(),new cv.Scalar(35,255,40)),blended=s.mat(),result=s.own(image.clone());
      cv.addWeighted(image,.30,color,.70,0,blended);blended.copyTo(result,mask);return result.clone();
    }finally{s.close();}
  }
  async analyzeRGBA(rgba,w,h,includeMasks=false){
    const cv=this.cv,s=new Scope(cv);
    try{
      if(Math.min(w,h)<32||w*h>12000000||rgba.length!==w*h*4)throw Error("無法讀取影像或影像尺寸不符。");
      const src=s.mat(h,w,cv.CV_8UC4);src.data.set(rgba);
      const image=s.mat();cv.cvtColor(src,image,cv.COLOR_RGBA2BGR);
      const road=s.own(await this.segmentRoad(image)),lane=s.own(this.detectMarkings(image,road));
      const edges=this.detectRoadEdges(image,road);s.own(edges[0]);s.own(edges[1]);
      const both=s.mat();cv.bitwise_or(edges[0],edges[1],both);
      const first=s.own(this.overlay(image,lane)),result=s.own(this.overlay(first,both)),out=s.mat();
      cv.cvtColor(result,out,cv.COLOR_BGR2RGBA);
      const response={rgba:new Uint8ClampedArray(out.data),width:w,height:h};
      if(includeMasks)response.masks=[u8(road),u8(lane),u8(edges[0]),u8(edges[1])];
      return response;
    }finally{s.close();}
  }
}
root.LaneRoadEngine=RoadEngine;
root.LanePillowResize=pillowResize;
})(globalThis);
