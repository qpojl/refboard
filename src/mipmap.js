// 表示用の縮小画像（ミップマップ）。
//
// 元の画像ファイル（Blob）はそのまま残し、画面に描くためだけに 1/2・1/4・1/8… の大きさの画像を別に持つ。
// 描くときは、画面上の大きさに足りる一番小さい画像を使う：
//   ・小さく並べて眺めているときは軽い（大きな写真を毎回縮めながら描かなくてよい）。段階的に縮めるので、ギザギザも出にくい
//   ・拡大して細かさが足りなくなったら、元の画像（またはそれに近い大きさ）を必要になったときだけ作る
// 保存・書き出し・コピーには元のファイルを使うので、画質は変わらない。
//
// メモリ：長い辺が SMALL 以下の小さい段はいつも持っておく。それより大きい段（元の大きさを含む）は、
// 必要になったときに作り、しばらく使われず置き場の上限を超えたら古いものから捨てる（BigCache）。

const SMALL = 512; // いつも持っておく段の、長い辺の上限（px）

// 元の画像を読む作業は重くメモリも使うので、同時にいくつも走らせない
let running = 0;
const waiting = [];
export async function limited(fn, max = 2) {
  if (running >= max) await new Promise((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** 元のファイルを画像として読む（写真の向き（EXIF）に従う） */
export async function decodeFull(blob) {
  if (window.createImageBitmap) {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      try {
        return await createImageBitmap(blob);
      } catch {
        // 下の方法で読み直す
      }
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // 使い終わったら URL を捨てられるよう、絵に写しておく
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const sizeOf = (img) => ({ w: img.width, h: img.height });

/** 画像を半分の大きさに縮める（なめらかに縮めるよう、画質の高い縮め方を指定） */
function half(src, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return c;
}

/** 絵（canvas）を ImageBitmap にして、絵のほうは捨てる（Safari は絵の合計の大きさに上限があるため） */
async function freeze(canvas) {
  if (!window.createImageBitmap) return canvas;
  try {
    const bmp = await createImageBitmap(canvas);
    canvas.width = canvas.height = 0;
    return bmp;
  } catch {
    return canvas;
  }
}

const release = (img) => {
  if (!img) return;
  if (img.close) img.close();
  else if (img instanceof HTMLCanvasElement) img.width = img.height = 0;
};

/** 大きい段の置き場（使っていないものから捨てる） */
class BigCache {
  constructor(limitBytes) {
    this.limit = limitBytes;
    this.bytes = 0;
    this.entries = new Set(); // { source, k, bytes, used }
  }
  add(entry) {
    this.entries.add(entry);
    this.bytes += entry.bytes;
    this.trim();
  }
  remove(entry) {
    if (this.entries.delete(entry)) this.bytes -= entry.bytes;
  }
  /** 上限を超えていたら、しばらく使っていないものから捨てる（今まさに描いているものは捨てない） */
  trim() {
    if (this.bytes <= this.limit) return;
    const now = performance.now();
    const old = [...this.entries].filter((e) => now - e.used > 1000).sort((a, b) => a.used - b.used);
    for (const e of old) {
      if (this.bytes <= this.limit) break;
      e.source._drop(e.k);
    }
  }
}

// iPhone などはメモリが少ないので、大きい段の置き場を小さめにする
const touchDevice = window.matchMedia?.('(pointer: coarse)').matches;
export const bigCache = new BigCache((touchDevice ? 300 : 1200) * 1024 * 1024);

export class ImageSource {
  /**
   * @param {Blob} blob 元のファイル
   * @param {number} width 元の幅
   * @param {number} height 元の高さ
   */
  constructor(blob, width, height) {
    this.blob = blob;
    this.width = width;
    this.height = height;
    this.longest = Math.max(width, height);
    // 段の数：k 段目は 1/2^k の大きさ。いちばん小さい段は長い辺が 64px 前後
    this.maxK = Math.max(0, Math.ceil(Math.log2(this.longest / 64)));
    // 小さい段はこの番号から下（これより小さい番号は大きい段）
    this.smallFrom = Math.max(0, Math.ceil(Math.log2(this.longest / SMALL)));
    /** @type {Array<CanvasImageSource|undefined>} */
    this.levels = [];
    this.big = new Map(); // k → BigCache の項目
    this.pending = new Set(); // 作っている途中の段
    this.onReady = () => {}; // 新しい段ができた（描き直してもらう）
    this.disposed = false;
  }

  /** k 段目の大きさ */
  dims(k) {
    const f = Math.pow(2, k);
    return { w: Math.max(1, Math.round(this.width / f)), h: Math.max(1, Math.round(this.height / f)) };
  }

  /**
   * 元の画像（読み込んだもの）から小さい段をすべて作る。元の画像は、小さい段に入るとき以外は捨てる
   * @param {CanvasImageSource} full decodeFull の結果
   */
  async buildSmall(full) {
    let src = full;
    let { w, h } = sizeOf(full);
    for (let k = 0; k <= this.maxK; k++) {
      if (k > 0) {
        const d = this.dims(k);
        const next = half(src, d.w, d.h);
        if (src !== full && k - 1 < this.smallFrom) release(src); // 大きい段の途中は捨てる
        src = next;
        w = d.w;
        h = d.h;
      }
      if (k >= this.smallFrom) {
        const frozen = src === full ? full : await freeze(src);
        this.levels[k] = frozen;
        src = frozen;
      }
    }
    if (this.smallFrom > 0) release(full);
    return { w, h };
  }

  /**
   * 画面上でこの大きさ（長い辺の実際のピクセル数）で描くときに使う画像
   * @param {number} needPx
   */
  pick(needPx) {
    // 足りる中で一番小さい段（k が大きいほど小さい）
    let want = needPx > 0 ? Math.floor(Math.log2(this.longest / needPx)) : this.maxK;
    // 大きく見ているとき（画面上で SMALL より大きいとき）は、1段大きい画像を使う。
    // 1枚を画面に収めて全体を見るときも、元の画像（元の大きさの 1/4 より大きく映すとき）で見られるように
    if (needPx > SMALL) want -= 1;
    want = Math.min(this.maxK, Math.max(0, want));
    if (this.levels[want]) {
      this._touch(want);
      return this.levels[want];
    }
    // まだない（大きい段）：作り始めて、それまではある中で一番近い大きい段か、小さい段のいちばん大きいものを使う
    this._request(want);
    for (let k = want - 1; k >= 0; k--) {
      if (this.levels[k]) {
        this._touch(k);
        return this.levels[k];
      }
    }
    for (let k = want + 1; k <= this.maxK; k++) {
      if (this.levels[k]) {
        this._touch(k);
        return this.levels[k];
      }
    }
    return null;
  }

  _touch(k) {
    const e = this.big.get(k);
    if (e) e.used = performance.now();
  }

  /** 大きい段 k を作る（元のファイルを読み直して、半分ずつ縮める） */
  async _request(k) {
    if (this.pending.has(k) || this.disposed) return;
    this.pending.add(k);
    try {
      const src = await limited(async () => {
        if (this.disposed) return null;
        const full = await decodeFull(this.blob);
        let s = full;
        for (let i = 1; i <= k; i++) {
          const d = this.dims(i);
          const next = half(s, d.w, d.h);
          if (s !== full) release(s);
          s = next;
        }
        if (s !== full) {
          release(full);
          s = await freeze(s);
        }
        return s;
      });
      if (!src) return;
      if (this.disposed) {
        release(src);
        return;
      }
      const d = this.dims(k);
      this.levels[k] = src;
      const entry = { source: this, k, bytes: d.w * d.h * 4, used: performance.now() };
      this.big.set(k, entry);
      bigCache.add(entry);
      this.onReady();
    } catch (e) {
      console.warn('表示用の画像を作れませんでした', e);
    } finally {
      this.pending.delete(k);
    }
  }

  /** 大きい段 k を捨てる（置き場がいっぱいのとき） */
  _drop(k) {
    const e = this.big.get(k);
    if (!e) return;
    this.big.delete(k);
    bigCache.remove(e);
    release(this.levels[k]);
    this.levels[k] = undefined;
  }

  /** もう使わない（新規ボード・読み込みのとき） */
  dispose() {
    this.disposed = true;
    for (const k of [...this.big.keys()]) this._drop(k);
    for (const img of this.levels) release(img);
    this.levels = [];
  }
}

/**
 * 元のファイルから表示用の画像の一式を作る
 * @returns {Promise<ImageSource>}
 */
export async function createSource(blob) {
  const full = await decodeFull(blob);
  const { w, h } = sizeOf(full);
  const source = new ImageSource(blob, w, h);
  await source.buildSmall(full);
  return source;
}
