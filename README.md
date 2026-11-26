# 轉檔小幫手

手機用的網頁 App（PWA）：

- 🎙 錄音（m4a、aac、wav、ogg…）轉 **MP3**，可以選「語音小檔／標準／高品質」三種品質
- 🖼 圖片（HEIC、WEBP、AVIF、PNG、JPG…）轉 **JPG** 或 **PNG**
- 轉檔全部在手機上完成，檔案不會上傳
- 加到主畫面後，可以從「錄音機」或「相簿」按「分享 → 轉檔小幫手」直接帶入檔案
- 轉好後可以直接「分享」給 ChatGPT、Claude、LINE，或「下載」到手機

## 檔案說明

| 檔案 | 用途 |
|---|---|
| `index.html` / `style.css` | 畫面 |
| `app.js` | 主程式：檔案清單、圖片轉檔、分享／下載 |
| `audio-worker.js` | 錄音轉 MP3（在背景執行緒，畫面不會卡） |
| `sw.js` | 離線快取、接收分享進來的檔案 |
| `manifest.webmanifest` | App 名稱、圖示、分享選單設定 |
| `icons/` | App 圖示 |
| `serve.ps1` | 只供電腦上測試用的小型伺服器 |

轉檔元件從 jsDelivr CDN 載入（LAME WebAssembly 版（wasm-media-encoders）、mp4box.js、heic-to），第一次開啟需要網路，之後會快取起來，沒網路也能用。

## 在電腦上測試

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

然後用瀏覽器開 http://localhost:8123/

## 網址

**https://darren251.github.io/file-converter/**

放在 GitHub Pages（專案：https://github.com/darren251/file-converter）。

## 更新流程

1. 修改這個資料夾裡的檔案，並在電腦上測試
2. 把 `sw.js` 裡的 `VERSION` 改一個新值（例如 `v4` → `v5`），手機才會抓到新版
3. `git commit` 後 `git push`，GitHub Pages 約 1–2 分鐘後更新
4. 手機下次打開 App 時就會換成新版（不用重新安裝）
