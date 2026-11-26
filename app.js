'use strict';

const HEIC_TO_URL = 'https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/iife/heic-to.js';

const AUDIO_MODES = {
  voice: { channels: 1, kbps: 64, fallbackRate: 22050 },
  std:   { channels: 2, kbps: 128, fallbackRate: 44100 },
  high:  { channels: 2, kbps: 192, fallbackRate: 44100 },
};
const AUDIO_EXT = ['m4a', 'aac', '3gp', 'amr', 'wav', 'ogg', 'oga', 'opus', 'flac', 'mp3', 'wma', 'mka'];
const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', '3g2', 'ts'];
const IMAGE_EXT = ['heic', 'heif', 'webp', 'avif', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'tif', 'tiff'];

const $ = s => document.querySelector(s);
const listEl = $('#list');
const listWrap = $('#listWrap');
const convertBtn = $('#convertBtn');
const shareAllBtn = $('#shareAllBtn');
const downloadAllBtn = $('#downloadAllBtn');
const busyNote = $('#busyNote');
const tpl = $('#itemTpl');

const items = [];
let nextId = 1;
let busy = false;

/* ---------- 小工具 ---------- */
const ext = name => (name.split('.').pop() || '').toLowerCase();
const baseName = name => name.replace(/\.[^.]+$/, '') || name;
function fmtSize(b) {
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' KB';
  return (b / 1024 / 1024).toFixed(1) + ' MB';
}
function kindOf(file) {
  const t = (file.type || '').toLowerCase();
  const e = ext(file.name);
  if (t.startsWith('image/') || IMAGE_EXT.includes(e)) return 'image';
  if (t.startsWith('audio/') || t.startsWith('video/') || AUDIO_EXT.includes(e) || VIDEO_EXT.includes(e)) return 'audio';
  return null;
}
const isVideo = f => (f.type || '').startsWith('video/') || (VIDEO_EXT.includes(ext(f.name)) && !(f.type || '').startsWith('audio/'));
const isHeic = f => /image\/hei[cf]/i.test(f.type) || ['heic', 'heif'].includes(ext(f.name));
function getSetting(name) { return document.querySelector(`input[name="${name}"]:checked`).value; }

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('無法載入轉檔元件，請確認網路連線（第一次使用需要網路）'));
    document.head.appendChild(s);
  });
}

/* ---------- 記住使用者的設定 ---------- */
for (const name of ['aq', 'if', 'is']) {
  try {
    const v = localStorage.getItem('setting-' + name);
    const el = v && document.querySelector(`input[name="${name}"][value="${v}"]`);
    if (el) el.checked = true;
  } catch (_) {}
  document.querySelectorAll(`input[name="${name}"]`).forEach(el => el.addEventListener('change', () => {
    try { localStorage.setItem('setting-' + name, el.value); } catch (_) {}
    // 改了設定：同類型已轉好的檔案改回「待轉檔」，再按一次就會用新設定重轉
    const kind = name === 'aq' ? 'audio' : 'image';
    for (const it of items) if (it.kind === kind && it.status === 'done') setStatus(it, 'pending');
    refresh();
  }));
}

/* ---------- 檔案清單 ---------- */
function addFiles(fileList) {
  let skipped = 0;
  for (const file of fileList) {
    const kind = kindOf(file);
    if (!kind) { skipped++; continue; }
    const el = tpl.content.firstElementChild.cloneNode(true);
    const it = { id: nextId++, file, kind, status: 'pending', result: null, el };
    el.querySelector('.name').textContent = file.name;
    const thumb = el.querySelector('.thumb');
    if (kind === 'audio') thumb.textContent = isVideo(file) ? '🎬' : '🎙';
    else if (isHeic(file)) thumb.textContent = '🖼';
    else {
      const img = new Image();
      img.alt = '';
      img.src = URL.createObjectURL(file);
      img.onerror = () => { thumb.textContent = '🖼'; };
      thumb.appendChild(img);
    }
    el.querySelector('.remove').onclick = () => removeItem(it);
    el.querySelector('.dl').onclick = () => download(it.result);
    el.querySelector('.share').onclick = () => shareFiles([it.result]);
    items.push(it);
    listEl.appendChild(el);
    setStatus(it, 'pending');
  }
  if (skipped) alert(`有 ${skipped} 個檔案不是錄音或圖片，已略過。`);
  refresh();
}

function removeItem(it) {
  if (it.status === 'working') return;
  items.splice(items.indexOf(it), 1);
  it.el.remove();
  refresh();
}

function setStatus(it, status, text) {
  it.status = status;
  const meta = it.el.querySelector('.meta');
  const bar = it.el.querySelector('.bar');
  meta.className = 'meta';
  const target = it.kind === 'audio' ? 'MP3' : getSetting('if').toUpperCase();
  if (status === 'pending') {
    meta.textContent = `${fmtSize(it.file.size)} → 待轉成 ${target}`;
    bar.classList.remove('on');
  } else if (status === 'working') {
    meta.textContent = text || '轉檔中…';
    bar.classList.add('on');
  } else if (status === 'done') {
    meta.classList.add('ok');
    meta.textContent = `✓ ${it.result.name}（${fmtSize(it.result.size)}）`;
    bar.classList.remove('on');
  } else if (status === 'error') {
    meta.classList.add('err');
    meta.textContent = '✗ ' + text;
    bar.classList.remove('on');
  }
  const done = status === 'done';
  it.el.querySelector('.dl').hidden = !done;
  it.el.querySelector('.share').hidden = !done || !canShare([it.result]);
  it.el.querySelector('.remove').hidden = status === 'working';
}
function setProgress(it, p) {
  it.el.querySelector('.fill').style.width = Math.round(p * 100) + '%';
  if (it.kind === 'audio') it.el.querySelector('.meta').textContent = `轉檔中… ${Math.round(p * 100)}%`;
}

function refresh() {
  listWrap.hidden = items.length === 0;
  $('#actions').hidden = items.length === 0;
  const todo = items.filter(i => i.status === 'pending' || i.status === 'error').length;
  const done = items.filter(i => i.status === 'done').map(i => i.result);
  convertBtn.disabled = busy || todo === 0;
  convertBtn.textContent = busy ? '轉檔中…' : todo ? `開始轉檔（${todo} 個）` : '全部轉好了';
  shareAllBtn.hidden = busy || done.length < 2 || !canShare(done);
  downloadAllBtn.hidden = busy || done.length < 2;
  busyNote.hidden = !busy;
  $('#clearBtn').disabled = busy;
}

/* ---------- 錄音轉 MP3 ---------- */
let worker = null;
const jobs = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker('audio-worker.js');
  worker.onmessage = async ev => {
    const m = ev.data;
    const job = jobs.get(m.id);
    if (!job) return;
    if (m.type === 'progress') job.onProgress(m.value);
    else if (m.type === 'done') { jobs.delete(m.id); job.resolve(m.blob); }
    else if (m.type === 'error') { jobs.delete(m.id); job.reject(new Error(m.message)); }
    else if (m.type === 'need-pcm') {
      // 備援：主執行緒解碼成 PCM 再交給 worker 編碼
      try {
        job.onProgress(0.05);
        const pcm = await decodeToPcm(job.file, job.mode);
        job.onProgress(0.3);
        worker.postMessage({ type: 'pcm', id: m.id, mode: job.mode, ...pcm }, pcm.channels.map(c => c.buffer));
      } catch (e) {
        jobs.delete(m.id);
        job.reject(e);
      }
    }
  };
  worker.onerror = ev => {
    for (const [, job] of jobs) job.reject(new Error(ev.message || '轉檔元件發生錯誤'));
    jobs.clear();
    worker = null;
  };
  return worker;
}

async function decodeToPcm(file, mode) {
  // 備援方式要把整個檔案讀進記憶體，太大的檔案（通常是 webm / mkv 錄影）手機會撐不住
  if (file.size > 300 * 1024 * 1024) {
    throw new Error('這個檔案太大（' + fmtSize(file.size) + '），而且不是 mp4 格式，手機無法處理。建議錄影時選 mp4 格式');
  }
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Ctx(1, 1, mode.fallbackRate);
  let buf;
  try {
    buf = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch (_) {
    throw new Error('這個錄音格式無法解碼');
  }
  const n = buf.numberOfChannels;
  let channels;
  if (mode.channels === 1 && n > 1) {
    const mono = new Float32Array(buf.length);
    for (let c = 0; c < n; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) mono[i] += d[i] / n;
    }
    channels = [mono];
  } else {
    channels = [];
    for (let c = 0; c < Math.min(n, 2); c++) channels.push(new Float32Array(buf.getChannelData(c)));
  }
  return { channels, sampleRate: buf.sampleRate };
}

function convertAudio(it) {
  const mode = AUDIO_MODES[getSetting('aq')];
  return new Promise((resolve, reject) => {
    jobs.set(it.id, { file: it.file, mode, resolve, reject, onProgress: p => setProgress(it, p) });
    getWorker().postMessage({ type: 'convert', id: it.id, file: it.file, mode });
  }).then(blob => new File([blob], baseName(it.file.name) + '.mp3', { type: 'audio/mpeg' }));
}

/* ---------- 圖片轉檔 ---------- */
async function convertImage(it) {
  const fmt = getSetting('if');
  const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
  const outName = baseName(it.file.name) + '.' + fmt;
  setProgress(it, 0.3);

  let bitmap = null;
  try {
    bitmap = await createImageBitmap(it.file);
  } catch (_) {
    if (!isHeic(it.file)) throw new Error('這張圖片無法讀取');
  }

  if (!bitmap) {
    // 瀏覽器本身不支援 HEIC → 用 heic-to（內含新版 libheif）解碼
    it.el.querySelector('.meta').textContent = 'HEIC 解碼中，大張照片可能要等幾十秒…';
    if (!window.HeicTo) await loadScript(HEIC_TO_URL);
    setProgress(it, 0.5);
    it.el.querySelector('.meta').textContent = 'HEIC 解碼中，大張照片可能要等幾十秒…';
    try {
      bitmap = await window.HeicTo({ blob: it.file, type: 'bitmap' });
    } catch (e) {
      console.error(e);
      throw new Error('HEIC 讀取失敗，檔案可能損毀或不是照片');
    }
  }

  // 縮小尺寸：長邊超過設定值才縮，用瀏覽器的高品質縮放
  const maxSide = Number(getSetting('is'));
  const longSide = Math.max(bitmap.width, bitmap.height);
  if (maxSide && longSide > maxSide) {
    const k = maxSide / longSide;
    const small = await createImageBitmap(bitmap, {
      resizeWidth: Math.round(bitmap.width * k),
      resizeHeight: Math.round(bitmap.height * k),
      resizeQuality: 'high',
    });
    bitmap.close && bitmap.close();
    bitmap = small;
  }

  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (mime === 'image/jpeg') { // JPG 沒有透明，透明處補白底
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close && bitmap.close();
  setProgress(it, 0.7);
  const blob = await new Promise(r => canvas.toBlob(r, mime, 0.92));
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error('圖片太大，手機記憶體不足');
  return new File([blob], outName, { type: mime });
}

/* ---------- 開始轉檔 ---------- */
function friendly(e) {
  const m = String(e && e.message || e);
  if (/unsupported-rate/.test(m)) return '這個錄音的取樣率不支援';
  if (/no-audio-track|empty-audio/.test(m)) return '檔案裡找不到聲音';
  if (/memory|allocation|RangeError/i.test(m)) return '檔案太大，手機記憶體不足';
  return m;
}

convertBtn.onclick = async () => {
  if (busy) return;
  busy = true;
  refresh();
  let wakeLock = null;
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (_) {}
  for (const it of items.slice()) {
    if (!items.includes(it) || (it.status !== 'pending' && it.status !== 'error')) continue;
    setStatus(it, 'working');
    setProgress(it, 0);
    try {
      it.result = it.kind === 'audio' ? await convertAudio(it) : await convertImage(it);
      setStatus(it, 'done');
      const img = it.el.querySelector('.thumb img');
      if (it.kind === 'image' && !img) {
        const thumb = it.el.querySelector('.thumb');
        thumb.textContent = '';
        const n = new Image();
        n.alt = '';
        n.src = URL.createObjectURL(it.result);
        thumb.appendChild(n);
      }
    } catch (e) {
      console.error(e);
      setStatus(it, 'error', friendly(e));
    }
  }
  try { await wakeLock?.release(); } catch (_) {}
  busy = false;
  refresh();
};

/* ---------- 下載 / 分享 ---------- */
function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function canShare(files) {
  try { return !!(navigator.canShare && navigator.canShare({ files })); } catch (_) { return false; }
}
async function shareFiles(files) {
  try {
    await navigator.share({ files });
  } catch (e) {
    if (e && e.name !== 'AbortError') alert('分享失敗，請改用「下載」。');
  }
}
shareAllBtn.onclick = () => shareFiles(items.filter(i => i.status === 'done').map(i => i.result));
downloadAllBtn.onclick = async () => {
  for (const it of items.filter(i => i.status === 'done')) {
    download(it.result);
    await new Promise(r => setTimeout(r, 400)); // 太快連續下載會被瀏覽器擋
  }
};
$('#clearBtn').onclick = () => {
  for (const it of items.slice()) removeItem(it);
};

/* ---------- 選檔 / 拖放 ---------- */
const input = $('#fileInput');
input.onchange = () => { addFiles(input.files); input.value = ''; };
const picker = $('#picker');
['dragenter', 'dragover'].forEach(t => picker.addEventListener(t, e => { e.preventDefault(); picker.classList.add('drag'); }));
['dragleave', 'drop'].forEach(t => picker.addEventListener(t, e => { e.preventDefault(); picker.classList.remove('drag'); }));
picker.addEventListener('drop', e => addFiles(e.dataTransfer.files));

/* ---------- 從其他 App「分享」進來的檔案 ---------- */
async function loadSharedFiles() {
  if (!new URLSearchParams(location.search).has('shared')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const cache = await caches.open('shared-files');
    const reqs = await cache.keys();
    const files = [];
    for (const req of reqs) {
      const res = await cache.match(req);
      const blob = await res.blob();
      const name = decodeURIComponent(res.headers.get('x-file-name') || 'file');
      files.push(new File([blob], name, { type: blob.type }));
      await cache.delete(req);
    }
    if (files.length) addFiles(files);
  } catch (e) {
    console.error(e);
  }
}

/* ---------- PWA ---------- */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW 註冊失敗', e));
}
loadSharedFiles();
refresh();
