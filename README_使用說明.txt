智慧車道辨識（iPhone 離線版）
==============================

這是一個獨立的 PWA（可加入 iPhone 主畫面的網頁 APP）。
不需安裝 Android APK，不需 Mac 或 Apple 開發者帳號。
原本 Android APP 與 Render 線上版不需要修改。

【如何在 iPhone 使用】
1. 先將本資料夾部署至支援 HTTPS 的靜態網站（下方有免費 GitHub Pages 作法）。
2. 用 iPhone 的 Safari 開啟 HTTPS 網址。
3. 點「分享」→「加入主畫面」，若有「以網頁 App 開啟」選項請開啟，再點「加入」。
4. 使用主畫面上的 APP 圖示（不是原來的 Safari 分頁）開啟，第一次請保持連網。
5. 點「準備離線」，等待訊息顯示「離線資源已備妥｜現在可關閉網路」。
   第一次約需下載 38 MB。後續不需重新下載，除非資源遭系統清除。
6. 可先關閉 Wi-Fi 與行動網路，再重新開啟 APP 測試圖片分析。
7. 可上傳圖片、使用即時鏡頭、拍照轉入圖片辨識、比較分析前後與分享／儲存結果。
   第一次使用鏡頭時允許相機存取。不可在駕駛中使用手機操作。

【免費的獨立 GitHub Pages 部署方式】
1. 解壓縮 ZIP，進入 LaneDetectioniPhone 資料夾。
2. 在 GitHub 建立新的儲存庫，例如 lane-detection-iphone-offline。
   不要覆蓋原本的 Render / Android 專案。免費公開儲存庫請確認同意公開程式碼。
3. 上傳本資料夾內所有檔案及子資料夾，保留 vendor/、model/ 與原本檔名。
   儲存庫根目錄必須直接看到 index.html。
   若網頁不能完整上傳資料夾，可使用 GitHub Desktop 複製檔案後 Commit、Push。
4. 點 Settings → Pages，Source 選 Deploy from a branch，
   Branch 選 main、/(root)，Save，等待部署完成。
5. 打開 GitHub Pages 顯示的 HTTPS 網址，例如
   https://你的GitHub帳號.github.io/lane-detection-iphone-offline/
   即可依照上方 iPhone 安裝步驟操作。

【技術說明】
- 與原版相同的 SegFormer-B0 / Cityscapes FP32 ONNX 模型檔；
  SHA-256: 172930ea1f85cfc30c34c3b03641ffba5271e0d73868e9963ec19e801eec5f13
- 將原版 OpenCV 資料及影像前處理、動態 ROI、車道分隔線與道路邊線
  分析的核心運算移植至 JavaScript / OpenCV.js。保留原始參數。
- ONNX Runtime Web 1.23.2，以 WebAssembly 在本機 CPU 推論；
  OpenCV.js 4.12.0；Worker 執行分析；Service Worker 儲存離線資源。
- 分隔線與道路邊線均以綠色呈現。
- 分析用照片不需傳送至 Render 或任何遠端推論伺服器。
- 已在桌面瀏覽器進行圖片、離線重新開啟、比較、鏡頭與拍照流程測試；
  WebKit 桌面環境在停止 HTTP 伺服器後亦可重新開啟並完成圖片分析。
  5 張測試影像以相同像素輸入進行比對，最終疊圖與原 Python 版逐像素一致。
  手機的影像解碼、相機與運算環境可能造成些微差異。

【注意事項】
- 建議 iOS 17 或以上且記憶體較充裕的 iPhone；尚未在真實 iPhone 逐機實測，
  不保證所有舊款機型、鏡頭及下載行為都相容。
- 這不是原生 IPA / App Store 上架版。
- 若 iOS 自動回收離線資料、清除網站資料或重新安裝，須再連網準備離線。
- 實際速度視手機效能而定；不是車輛安全系統，也不可替代駕駛判斷。
- 各使用者在自己的裝置獨立運算，不需等待 Render 的分析佇列。
