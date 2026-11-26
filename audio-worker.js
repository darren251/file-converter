/* 錄音轉 MP3 的背景工作執行緒
 * 方式 A（主要）：mp4box 拆 m4a → WebCodecs AudioDecoder 邊解碼 → LAME（WebAssembly）邊編碼（省記憶體，適合長錄音）
 * 方式 B（備援）：主執行緒用 decodeAudioData 解碼後把 PCM 傳過來，這裡只負責編碼
 */
const ENCODER_URL = 'https://cdn.jsdelivr.net/npm/wasm-media-encoders@0.7.0/dist/umd/WasmMediaEncoder.min.js';
const ENCODER_WASM = 'https://cdn.jsdelivr.net/npm/wasm-media-encoders@0.7.0/wasm/mp3.wasm';
const MP4BOX_URL = 'https://cdn.jsdelivr.net/npm/mp4box@0.5.2/dist/mp4box.all.min.js';

let mp4boxLoaded = false;
function loadMp4box() { if (!mp4boxLoaded) { importScripts(MP4BOX_URL); mp4boxLoaded = true; } }

let wasmModule = null;
async function createEncoder() {
  if (!self.WasmMediaEncoder) importScripts(ENCODER_URL);
  if (!wasmModule) wasmModule = await WebAssembly.compile(await (await fetch(ENCODER_WASM)).arrayBuffer());
  return WasmMediaEncoder.createEncoder('audio/mpeg', wasmModule);
}

const MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];

function clampKbps(rate, kbps) {
  if (rate >= 32000) return kbps;                // MPEG-1：32–320
  if (rate >= 16000) return Math.min(kbps, 160); // MPEG-2：8–160
  return Math.min(kbps, 64);                     // MPEG-2.5：8–64
}

/* 決定輸出取樣率：語音模式降到 22.05k / 24k（人聲夠用，編碼快一倍）；其他模式維持原本 */
function pickOutputRate(rate, mode) {
  if (mode.channels === 1 && rate > 24000) return rate % 11025 === 0 ? 22050 : 24000;
  if (MP3_RATES.includes(rate)) return rate;
  return rate > 48000 ? 48000 : rate > 24000 ? 44100 : 16000;
}

class Mp3Writer {
  /** enc：預先建立好的 WebAssembly 編碼器（建立是非同步的，所以先準備好） */
  constructor(enc, srcChannels, rate, mode) {
    this.channels = mode.channels === 1 || srcChannels === 1 ? 1 : 2;
    const outRate = pickOutputRate(rate, mode);
    const cfg = { sampleRate: rate, channels: this.channels, bitrate: clampKbps(outRate, mode.kbps) };
    if (outRate !== rate) cfg.outputSampleRate = outRate;
    enc.configure(cfg);
    this.enc = enc;
    this.parts = [];
    // 累積約 1 秒再一起編碼，減少呼叫次數
    this.bufLen = rate;
    this.buf = Array.from({ length: srcChannels }, () => new Float32Array(this.bufLen));
    this.fill = 0;
  }
  write(floatChans) {
    const n = floatChans[0].length;
    if (n >= this.bufLen) { this.flushBuf(); this.encode(floatChans); return; }
    if (this.fill + n > this.bufLen) this.flushBuf();
    for (let c = 0; c < this.buf.length; c++) this.buf[c].set(floatChans[Math.min(c, floatChans.length - 1)], this.fill);
    this.fill += n;
  }
  flushBuf() {
    if (!this.fill) return;
    this.encode(this.buf.map(b => b.subarray(0, this.fill)));
    this.fill = 0;
  }
  encode(floatChans) {
    let input;
    if (this.channels === 1 && floatChans.length > 1) {
      const n = floatChans[0].length, k = floatChans.length;
      const mono = new Float32Array(n);
      for (let c = 0; c < k; c++) { const ch = floatChans[c]; for (let i = 0; i < n; i++) mono[i] += ch[i] / k; }
      input = [mono];
    } else {
      input = floatChans.slice(0, this.channels);
    }
    const out = this.enc.encode(input);
    if (out.length) this.parts.push(out.slice()); // 編碼器的緩衝區會被重複使用，必須複製
  }
  finish() {
    this.flushBuf();
    const out = this.enc.finalize();
    if (out.length) this.parts.push(out.slice());
    return new Blob(this.parts, { type: 'audio/mpeg' });
  }
}

/* ---------- 方式 A：串流解碼 ---------- */
async function isMp4(file) {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  // mp4 / m4a / mov 開頭通常是這些區塊
  return ['ftyp', 'moov', 'wide', 'free', 'mdat', 'skip'].includes(String.fromCharCode(head[4], head[5], head[6], head[7]));
}

function getAacDescription(mp4, trackId) {
  const trak = mp4.getTrackById(trackId);
  for (const entry of trak.mdia.minf.stbl.stsd.entries) {
    const esd = entry.esds && entry.esds.esd;
    if (!esd) continue;
    // ES_Descriptor → DecoderConfigDescriptor → DecoderSpecificInfo（AudioSpecificConfig）
    const dcd = esd.descs && esd.descs.find(d => d.tag === 4);
    const dsi = dcd && dcd.descs && dcd.descs.find(d => d.tag === 5);
    if (dsi && dsi.data) return new Uint8Array(dsi.data);
  }
  return undefined;
}

/* 只解析 m4a / mp4 / mov 的目錄（moov），取得音軌資訊與每個音框在檔案中的位置 */
async function parseMp4(file) {
  loadMp4box();
  const mp4 = MP4Box.createFile();
  // 不保留 mdat 內容：錄影檔的影像資料很大，我們之後只從檔案直接讀需要的聲音片段
  mp4.discardMdatData = true;
  let info = null, err = null;
  mp4.onReady = i => { info = i; };
  mp4.onError = e => { err = e; };
  const CHUNK = 4 * 1024 * 1024;
  let off = 0;
  while (!info && !err && off < file.size) {
    const buf = await file.slice(off, off + CHUNK).arrayBuffer();
    buf.fileStart = off;
    const next = mp4.appendBuffer(buf);
    // mp4box 會告訴我們下一段要從哪裡讀（可跳過 mdat 直接找 moov）
    off = typeof next === 'number' && next > off ? next : off + CHUNK;
  }
  if (!info) mp4.flush();
  if (err || !info) throw new Error('mp4-parse: ' + (err || 'moov not found'));
  const track = info.audioTracks && info.audioTracks[0];
  if (!track) throw new Error('no-audio-track');
  let samples = mp4.getTrackSamplesInfo(track.id);
  if (info.isFragmented) {
    // 分段式 mp4（例如瀏覽器、OBS 錄的）：音框資訊分散在後面各個 moof 裡，要把整個檔案掃完
    //（因為 discardMdatData，只會留下目錄資訊，不會吃掉記憶體）
    while (off < file.size) {
      const buf = await file.slice(off, off + CHUNK).arrayBuffer();
      buf.fileStart = off;
      mp4.appendBuffer(buf);
      off += CHUNK;
    }
    mp4.flush();
    samples = mp4.getTrackSamplesInfo(track.id);
  }
  return { track, description: getAacDescription(mp4, track.id), samples };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function streamConvert(file, mode, progress) {
  if (typeof AudioDecoder === 'undefined') throw new Error('no-webcodecs');
  const { track, description, samples } = await parseMp4(file);
  if (!samples.length) throw new Error('empty-audio');

  const config = {
    codec: track.codec && track.codec.startsWith('mp4a') ? track.codec : 'mp4a.40.2',
    sampleRate: track.audio.sample_rate,
    numberOfChannels: track.audio.channel_count,
    description,
  };
  const sup = await AudioDecoder.isConfigSupported(config);
  if (!sup.supported) throw new Error('codec-unsupported');
  const enc = await createEncoder();

  const last = samples[samples.length - 1];
  const durationUs = ((last.cts + last.duration) * 1e6) / last.timescale;

  let writer = null;
  let error = null;
  let outputs = 0;
  let lastReport = 0;
  const decoder = new AudioDecoder({
    output: data => {
      outputs++;
      try {
        if (error) return;
        if (!writer) writer = new Mp3Writer(enc, data.numberOfChannels, data.sampleRate, mode);
        const chans = [];
        for (let c = 0; c < data.numberOfChannels; c++) {
          const arr = new Float32Array(data.numberOfFrames);
          data.copyTo(arr, { planeIndex: c, format: 'f32-planar' });
          chans.push(arr);
        }
        writer.write(chans);
        const now = Date.now();
        if (now - lastReport > 250) { lastReport = now; progress(Math.min(0.99, data.timestamp / durationUs)); }
      } catch (e) { error = e; } finally { data.close(); }
    },
    error: e => { error = e; },
  });
  decoder.configure(config);

  // 一批一批從檔案讀出音框送去解碼，並等編碼跟上，避免記憶體暴增
  const BATCH = 400;
  for (let i = 0; i < samples.length && !error; i += BATCH) {
    const batch = samples.slice(i, i + BATCH);
    const start = Math.min(...batch.map(s => s.offset));
    const end = Math.max(...batch.map(s => s.offset + s.size));
    const bytes = new Uint8Array(await file.slice(start, end).arrayBuffer());
    for (const s of batch) {
      decoder.decode(new EncodedAudioChunk({
        type: 'key',
        timestamp: (s.cts * 1e6) / s.timescale,
        duration: (s.duration * 1e6) / s.timescale,
        data: bytes.subarray(s.offset - start, s.offset - start + s.size),
      }));
    }
    const submitted = i + batch.length;
    // 若解碼器暫時不吐資料（某些實作會先累積），最多等 2 秒就繼續送，避免卡死
    let seen = outputs, lastMove = Date.now();
    while (!error && (decoder.decodeQueueSize > 50 || submitted - outputs > 100)) {
      await sleep(2);
      if (outputs !== seen) { seen = outputs; lastMove = Date.now(); }
      else if (Date.now() - lastMove > 2000) break;
    }
  }
  if (!error) await decoder.flush().catch(e => { error = e; });
  try { decoder.close(); } catch (_) {}
  if (error) throw error;
  if (!writer) throw new Error('empty-audio');
  return writer.finish();
}

/* ---------- 訊息處理 ---------- */
self.onmessage = async ev => {
  const msg = ev.data;
  const progress = p => self.postMessage({ type: 'progress', id: msg.id, value: p });
  try {
    if (msg.type === 'convert') {
      if (await isMp4(msg.file)) {
        try {
          const blob = await streamConvert(msg.file, msg.mode, progress);
          console.log('[轉檔] 使用串流解碼');
          self.postMessage({ type: 'done', id: msg.id, blob });
          return;
        } catch (e) {
          console.warn('串流轉檔失敗，改用備援方式：', e);
        }
      }
      self.postMessage({ type: 'need-pcm', id: msg.id });
    } else if (msg.type === 'pcm') {
      console.log('[轉檔] 使用備援解碼');
      const { channels, sampleRate } = msg;
      const writer = new Mp3Writer(await createEncoder(), channels.length, sampleRate, msg.mode);
      const total = channels[0].length;
      const STEP = sampleRate * 10; // 每 10 秒回報一次進度
      for (let i = 0; i < total; i += STEP) {
        writer.write(channels.map(ch => ch.subarray(i, i + STEP)));
        progress(0.3 + 0.69 * Math.min(1, (i + STEP) / total));
      }
      self.postMessage({ type: 'done', id: msg.id, blob: writer.finish() });
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: msg.id, message: String(e && e.message || e) });
  }
};
