// ブラウザ内の保存（IndexedDB）。
// IndexedDB は、ブラウザの中に大きなデータ（画像など）を保存できる仕組み。
//
//  blobs  ：画像の元ファイル（ID → Blob）。追加したときに1回だけ保存し、配置が変わっても書き直さない
//  boards ：ボードの情報と配置（'current' → { meta, images }）。変更のたびに書き直す（小さいので速い）

const DB_NAME = 'refboard';
const DB_VERSION = 1;

let dbPromise = null;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
        if (!db.objectStoreNames.contains('boards')) db.createObjectStore('boards');
      };
      req.onsuccess = () => {
        const db = req.result;
        // 別のタブが保存場所を作り直そうとしたら、こちらはつながりを手放して邪魔しない
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

/** 1回分の読み書きをまとめて行う */
async function tx(stores, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    Promise.resolve(fn(t)).then((r) => (result = r));
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('保存が中断されました'));
  });
}

const wrap = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

// iPhone の Safari は、写真選択で選んだファイル（File）をそのまま IndexedDB にしまうと失敗することがある。
// そこで中身をバイト列（ArrayBuffer）に読み出してからしまう。中身はそのままなので画質は変わらない。
export async function putBlobs(entries) {
  // 読み出しは保存処理の前に済ませておく（保存処理の途中で待つと、ブラウザが処理を打ち切るため）
  const records = [];
  for (const [id, blob] of entries) {
    records.push([id, { type: blob.type, name: blob.name || '', data: await blob.arrayBuffer() }]);
  }
  return tx(['blobs'], 'readwrite', (t) => {
    const s = t.objectStore('blobs');
    for (const [id, rec] of records) s.put(rec, id);
  });
}

export async function getBlob(id) {
  const rec = await tx(['blobs'], 'readonly', (t) => wrap(t.objectStore('blobs').get(id)));
  if (!rec) return null;
  if (rec instanceof Blob) return rec; // 前の形式で保存したもの
  return new File([rec.data], rec.name || 'image', { type: rec.type });
}

export function putBoard(data) {
  return tx(['boards'], 'readwrite', (t) => {
    t.objectStore('boards').put(data, 'current');
  });
}

export function getBoard() {
  return tx(['boards'], 'readonly', (t) => wrap(t.objectStore('boards').get('current')));
}

/** 使われていない画像を消す（keepIds に入っていないもの） */
export function deleteUnusedBlobs(keepIds) {
  return tx(['blobs'], 'readwrite', async (t) => {
    const s = t.objectStore('blobs');
    const keys = await wrap(s.getAllKeys());
    for (const k of keys) if (!keepIds.has(k)) s.delete(k);
  });
}

/** ブラウザに「このデータは勝手に消さないで」と頼む（認められるかはブラウザ次第） */
export async function requestPersist() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // 使えないブラウザでは何もしない
  }
}
