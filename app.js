const fileInput = document.querySelector("#file");
const pick = document.querySelector("#pick");
const detect = document.querySelector("#detect");
const filename = document.querySelector("#filename");
const status = document.querySelector("#status");
const stage = document.querySelector("#stage");
const empty = document.querySelector("#empty");
const images = document.querySelector("#images");
const original = document.querySelector("#original");
const result = document.querySelector("#result");
const split = document.querySelector("#split");
const views = document.querySelector("#views");
const legend = document.querySelector("#legend");
const download = document.querySelector("#download");

let photo = null;
let resultBlob = null;
let originalURL = "";
let resultURL = "";
let selection = 0;
let detection = null;

function message(text, error = false) {
  status.textContent = text;
  status.hidden = !text;
  status.dataset.error = String(error);
}

function setMode(mode) {
  stage.dataset.mode = mode;
  split.hidden = mode !== "compare";
  for (const button of views.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
}

function clearResult() {
  releaseOfflinePhoto();
  resultBlob = null;
  result.removeAttribute("src");
  download.removeAttribute("href");
  if (resultURL) URL.revokeObjectURL(resultURL);
  resultURL = "";
  result.hidden = true;
  views.hidden = true;
  legend.hidden = true;
}

async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    const scale = Math.min(1, 1600 / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    if (Math.min(canvas.width, canvas.height) < 32) throw new Error("照片尺寸太小。");
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.94));
    if (!blob) throw new Error("無法轉換照片。");
    return { blob, width: canvas.width, height: canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

pick.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0];
  if (!file) return;
  fileInput.value = "";
  await loadPhoto(file);
});

async function loadPhoto(file, autoDetect = false) {
  const current = ++selection;
  if (detection) detection.abort();
  detection = null;
  photo = null;
  clearResult();
  if (originalURL) URL.revokeObjectURL(originalURL);
  originalURL = "";
  original.removeAttribute("src");
  detect.disabled = true;
  detect.textContent = "開始偵測";
  filename.textContent = file.name;
  images.hidden = true;
  empty.hidden = false;
  stage.dataset.mode = "empty";
  message("正在讀取照片…");
  try {
    const prepared = await preparePhoto(file);
    if (current !== selection) return;
    photo = prepared;
    originalURL = URL.createObjectURL(photo.blob);
    original.src = originalURL;
    images.style.setProperty("--ratio", photo.width / photo.height);
    empty.hidden = true;
    images.hidden = false;
    setMode("original");
    detect.disabled = !offlineReady;
    message("");
    if (autoDetect) detect.click();
  } catch {
    if (current === selection) message("無法開啟照片。請試試 JPG、PNG 或 WebP 檔。", true);
  }
}

detect.addEventListener("click", async () => {
  if (!photo || detection || !offlineReady) return;
  const current = selection;
  const controller = new AbortController();
  detection = controller;
  detect.disabled = true;
  detect.textContent = "偵測中…";
  message("正在辨識道路與車道線，首次執行可能較久。");
  try {
    clearResult();
    const output = await offlineDetect(photo.blob, controller.signal, true);
    if (current !== selection) return;
    resultBlob = output;
    resultURL = URL.createObjectURL(output);
    result.src = resultURL;
    await result.decode();
    if (current !== selection) return;
    result.hidden = false;
    download.href = resultURL;
    views.hidden = false;
    legend.hidden = false;
    split.value = "50";
    images.style.setProperty("--split", "50%");
    setMode("compare");
    message("偵測完成。拖曳分隔線查看前後差異。");
  } catch (error) {
    if (!controller.signal.aborted) message(error.message || "偵測失敗，請稍後再試。", true);
  } finally {
    if (detection === controller) {
      detection = null;
      detect.disabled = !offlineReady;
      detect.textContent = "開始偵測";
    }
  }
});

views.addEventListener("click", event => {
  const button = event.target.closest("button[data-mode]");
  if (button) setMode(button.dataset.mode);
});

function updateSplitFromPointer(event) {
  const rect = images.getBoundingClientRect();
  if (!rect.width) return;

  const position = Math.max(0, Math.min(100,
    ((event.clientX - rect.left) / rect.width) * 100
  ));
  const value = String(Math.round(position * 10) / 10);

  split.value = value;
  images.style.setProperty("--split", value + "%");
}

// iPhone / iPad touch and mouse support: drag anywhere on the comparison image.
let draggingSplit = false;

images.addEventListener("pointerdown", event => {
  if (stage.dataset.mode !== "compare" || result.hidden) return;
  draggingSplit = true;
  images.setPointerCapture(event.pointerId);
  updateSplitFromPointer(event);
  event.preventDefault();
});

images.addEventListener("pointermove", event => {
  if (!draggingSplit) return;
  updateSplitFromPointer(event);
  event.preventDefault();
});

function stopSplitDragging() {
  draggingSplit = false;
}

images.addEventListener("pointerup", stopSplitDragging);
images.addEventListener("pointercancel", stopSplitDragging);
images.addEventListener("lostpointercapture", stopSplitDragging);

split.addEventListener("input", () => {
  images.style.setProperty("--split", split.value + "%");
});


const sourceButtons = document.querySelectorAll('[data-source]');
const cameraCapture = document.querySelector('#camera-capture');
const cameraPanel = document.querySelector('#camera-panel');
const cameraVideo = document.querySelector('#camera-video');
const cameraResult = document.querySelector('#camera-result');
const cameraStatus = document.querySelector('#camera-status');
const cameraStart = document.querySelector('#camera-start');
const cameraStop = document.querySelector('#camera-stop');
let stream = null, cameraRun = 0, cameraURL = '', cameraRequest = null;
const frameCanvas = document.createElement('canvas');
function stopCamera() {
  ++cameraRun;
  if (cameraRequest) cameraRequest.abort();
  if (stream) stream.getTracks().forEach(track => track.stop());
  stream = null; cameraVideo.srcObject = null;
  cameraResult.hidden = true; cameraResult.removeAttribute('src');
  if (cameraURL) URL.revokeObjectURL(cameraURL);
  cameraURL = ''; cameraStart.disabled = !offlineReady; cameraStop.disabled = true; cameraCapture.disabled = true;
  cameraStatus.textContent = '鏡頭已停止。';
}
function selectSource(mode) {
  const live = mode === 'camera';
  sourceButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.source === mode))); 
  document.querySelector('#photo-controls').hidden = live;
  document.querySelector('#photo-viewer').hidden = live;
  cameraPanel.hidden = !live;
  if (!live) stopCamera();
}
sourceButtons.forEach(button => button.addEventListener('click', () => selectSource(button.dataset.source)));
cameraCapture.addEventListener('click', async () => {
  if (!stream || !cameraVideo.videoWidth) return;
  const run = cameraRun;
  cameraCapture.disabled = true;
  const canvas = document.createElement('canvas');
  canvas.width = cameraVideo.videoWidth; canvas.height = cameraVideo.videoHeight;
  canvas.getContext('2d').drawImage(cameraVideo, 0, 0);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .94));
  if (run !== cameraRun) return;
  if (!blob) { cameraCapture.disabled = false; cameraStatus.textContent = '拍照失敗，請重試。'; return; }
  selectSource('photo');
  await loadPhoto(new File([blob], '鏡頭拍攝.jpg', {type:'image/jpeg'}), true);
  document.querySelector('#photo-controls').scrollIntoView({block:'start'});
});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function cameraLoop(run) {
  while (run === cameraRun && stream) {
    if (document.hidden || !cameraVideo.videoWidth) { await wait(300); continue; }
    const started = performance.now();
    const scale = Math.min(1, 640 / Math.max(cameraVideo.videoWidth, cameraVideo.videoHeight));
    frameCanvas.width = Math.round(cameraVideo.videoWidth * scale);
    frameCanvas.height = Math.round(cameraVideo.videoHeight * scale);
    frameCanvas.getContext('2d').drawImage(cameraVideo, 0, 0, frameCanvas.width, frameCanvas.height);
    const blob = await new Promise(resolve => frameCanvas.toBlob(resolve, 'image/jpeg', .8));
    if (run !== cameraRun) return;
    const controller = new AbortController(); cameraRequest = controller;
    const timeout = setTimeout(() => controller.abort(), 180000);
    try {
      if (!blob) throw new Error('無法擷取畫面');
      const output = await offlineDetect(blob, controller.signal);
      if (run !== cameraRun) return;
      const url = URL.createObjectURL(output);
      if (cameraURL) URL.revokeObjectURL(cameraURL);
      cameraURL = url; cameraResult.src = url; cameraResult.hidden = false;
      cameraStatus.textContent = '辨識中｜本次耗時 ' + ((performance.now()-started)/1000).toFixed(1) + ' 秒';
    } catch (error) {
      if (run !== cameraRun) return;
      cameraStatus.textContent = '辨識暫時失敗，稍後重試：' + error.message;
      await wait(2000);
    } finally { clearTimeout(timeout); if (cameraRequest === controller) cameraRequest = null; }
    await wait(Math.max(300, 1000 - (performance.now()-started)));
  }
}
cameraStart.addEventListener('click', async () => {
  if (!offlineReady) { cameraStatus.textContent = "請先準備離線資源。"; return; }
  const run = ++cameraRun;
  cameraStart.disabled = true; cameraStop.disabled = false;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('請使用支援相機的 iPhone Safari，並確認網址為 HTTPS。');
    const acquired = await navigator.mediaDevices.getUserMedia({audio:false, video:{facingMode:{ideal:'environment'}, width:{ideal:640}, height:{ideal:480}}});
    if (run !== cameraRun) { acquired.getTracks().forEach(t=>t.stop()); return; }
    stream = acquired; cameraVideo.srcObject = stream;
    await cameraVideo.play();
    if (run !== cameraRun) return;
    cameraStatus.textContent = '正在辨識，首次載入模型可能較久。';
    cameraCapture.disabled = false;
    cameraLoop(run);
  } catch (error) { if (run === cameraRun) { stopCamera(); cameraStatus.textContent = (error.name === 'NotAllowedError' ? '相機權限遭拒絕。請在 iPhone 設定或 Safari 網站設定中允許相機。' : '無法開啟鏡頭：' + error.message); } }
});
window.addEventListener('pagehide', stopCamera);

// Save PNG with the iOS Share sheet or the standard download link.
download.addEventListener("click", event => {
  if(resultBlob&&navigator.canShare?.({files:[new File([resultBlob],"車道線辨識.png",{type:"image/png"})]})){
    event.preventDefault();
    void shareOfflinePhoto(resultBlob);
  }
});

document.addEventListener('offline-ready',()=>{ detect.disabled=!offlineReady||!photo||!!detection; cameraStart.disabled=!offlineReady||!!stream; });
document.addEventListener('recognition-progress',e=>{ if(detection)message(e.detail);if(stream)cameraStatus.textContent=e.detail; });
detect.disabled=true;
cameraStart.disabled=!offlineReady;
