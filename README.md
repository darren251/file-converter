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

## 放上網（之後再決定）

手機要「加到主畫面」和出現在「分享」選單，網址必須是 https。把這個資料夾的所有檔案放到任何靜態網站空間即可，例如 GitHub Pages、Cloudflare Pages、Netlify。

更新程式後，記得把 `sw.js` 裡的 `VERSION` 改一個新值（例如 `v2`），手機才會抓到新版。
