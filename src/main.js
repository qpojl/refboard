// アプリの入口：ボードを作り、保存・元に戻す・書き出しと、画面の部品（メニュー・ツールバーなど）をつなぐ。
import { Board } from './board.js';
import { setupInput, isKey } from './input.js';
import { addImageFiles, placeEntries } from './images.js';
import { History } from './history.js';
import { getBoard, getBlob, putBoard, putBlobs, deleteUnusedBlobs, requestPersist } from './storage.js';
import { copySelection, isOwnCopy, pasteOwnCopy, hasOwnCopy } from './clipboard.js';
import { buildBoardFile, parseBoardFile, boardFileName, FILE_EXT, DEFAULT_NAME } from './boardfile.js';
import { t, lang, locale, setLang, applyI18n } from './i18n.js';
import { driveConfigured, preloadDrive, getToken, hasToken, listBoards, getFileInfo, downloadFile, uploadBoard, renameFile, DriveError } from './drive.js';

// スマホ・タブレット（指で操作する端末）かどうか
const touch = window.matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', touch);
// iPhone・iPad の Chrome・Edge（下の部品を少し持ち上げる。style.css の --lift）
document.body.classList.toggle('ios-chrome', /CriOS|EdgiOS/.test(navigator.userAgent));
// スマホ：キャンバスを上下のバーの裏まで描くため、ページは縦に長く、上に TOP_EXTRA だけ余分に持たせてある。
// その分だけ下にずらした位置で止めておく（上の余分が Safari の上のバーの裏に入って見える）。
// 文字入力のキーボードなどでページがずれたら元の位置に戻す（ずれると指の位置と画像がずれる）
const TOP_EXTRA = touch ? 120 : 0; // style.css の 120px と同じ
// iPhone・iPad：素早く2回タップしたとき、Safari がページを拡大しないようにする。
// 2回目の指を離す動きを止め（止めると押したことにならないので、ボタンなら代わりに押す）。
// 2回ともキャンバスの上なら止めない（ダブルタップの貼り付けは、タップの完了（click）を待って呼ぶため）。
// 1回目がボタンで2回目がキャンバス（例：× を押すとツールバーが短くなり、同じ所の2回目がキャンバスに当たる）も止める
if (touch) {
  let lastTouchEnd = 0;
  let lastOnBoard = false;
  document.addEventListener(
    'touchend',
    (e) => {
      const now = Date.now();
      const quick = now - lastTouchEnd < 400;
      const onBoard = !!e.target.closest?.('#board');
      const bothOnBoard = onBoard && lastOnBoard;
      lastTouchEnd = now;
      lastOnBoard = onBoard;
      if (!quick || bothOnBoard) return;
      e.preventDefault();
      const btn = e.target.closest?.('button');
      if (btn && !btn.disabled) btn.click();
    },
    { passive: false },
  );
}
const keepScroll = () => (window.scrollX || window.scrollY !== TOP_EXTRA) && window.scrollTo(0, TOP_EXTRA);
if (touch) {
  window.addEventListener('scroll', keepScroll);
  window.addEventListener('resize', keepScroll);
  keepScroll();
}
// スマホのツールバーはページの中身として置くので（style.css）、見えている画面の高さを CSS に渡す
// （innerHeight はページが拡大されると小さくなり、ツールバーが画面の外へずれたので、拡大の影響を受けない clientHeight を使う）
const setVh = () =>
  document.documentElement.style.setProperty('--vh', `${document.documentElement.clientHeight || window.innerHeight}px`);
// iPhone・iPad：ページが拡大されてしまったら元の倍率に戻す（Safari は再読み込みしても拡大を覚えていることがある）。
// 表示の設定（viewport）を書き換えると、Safari は倍率を初期値に戻す
const viewportMeta = document.querySelector('meta[name="viewport"]');
let viewportFlip = false;
function resetPageZoom() {
  const vv = window.visualViewport;
  if (!vv || Math.abs(vv.scale - 1) < 0.01) return;
  viewportFlip = !viewportFlip;
  viewportMeta.content = viewportMeta.content.replace(/initial-scale=[\d.]+/, `initial-scale=${viewportFlip ? '1.0' : '1'}`);
}
if (touch && window.visualViewport) {
  window.visualViewport.addEventListener('resize', () => setTimeout(resetPageZoom, 100));
  window.addEventListener('load', () => setTimeout(resetPageZoom, 300));
  resetPageZoom();
}
setVh();
window.addEventListener('resize', setVh);
// Google Drive に直接保存できるか（クライアント ID が設定済みか）
const drive = driveConfigured();
document.body.classList.toggle('drive', drive);

const $ = (id) => document.getElementById(id);
applyI18n(); // 画面の文字を今の言語（最初は英語）にする
const boardEl = $('board');
const board = new Board(boardEl, { touch });
const history = new History();

const fileInput = $('file-input');
const boardInput = $('board-input');
const menu = $('menu');

// ボードの情報（名前・作成日時・更新日時・最後に書き出した日時）
// Google Drive に保存したボードは driveId（ファイルの ID）・driveName・driveModified（Drive 側の更新日時）も持つ
const newMeta = () => {
  const now = new Date().toISOString();
  return { name: DEFAULT_NAME, createdAt: now, updatedAt: now, exportedAt: null };
};
let meta = newMeta();
let ready = false; // 起動時の復元が終わったか

// ===== 画面の更新（ボードが変わるたびに呼ばれる） =====
board.onChange = () => {
  $('empty').hidden = !ready || board.count > 0;


  if (touch) placeSelectionBar();
  saveSoon(); // 表示位置・倍率も保存する
};

// 操作が1つ確定したとき（画像の追加・移動・拡大縮小・削除・重なり順）
board.onCommit = () => {
  if (history.commit(board.snapshot())) touched();
};

// ボードの中身が変わったときの共通処理
function touched() {
  meta.updatedAt = new Date().toISOString();
  meta.rev = (meta.rev || 0) + 1; // 変更の回数（自動同期で、Drive に送った所までと比べる）
  updateButtons();
  saveSoon();
  scheduleSyncPush();
  firstTimeTip();
}

// スマホ・iPad：画像を選んでいる間は、下のツールバーの中身を選択用（削除・コピー・画像保存・手前へ・奥へ・戻す・解除）に入れ替える（CSS の has-selection）
// 選択用の中身で「戻す」を押した後は、選んでいた画像がなくなっても選択用の中身のままにする（続けて「戻す」を押せるように）。
// キャンバスに触れる・×を押すと元に戻る
let keepSelectionBar = false;
function placeSelectionBar() {
  const has = board.selected.size > 0;
  const wasShown = document.body.classList.contains('has-selection');
  document.body.classList.toggle('has-selection', has || keepSelectionBar);
  if (!wasShown && (has || keepSelectionBar)) onSelectionBarShown();
  for (const b of document.querySelectorAll('.tb-sel [data-act]')) {
    if (!['undo', 'redo', 'deselect', 'paste'].includes(b.dataset.act)) b.disabled = !has;
  }
}

// ボタンが押せるかどうか・書き出しのお知らせの点を更新
function updateButtons() {
  applyLock();
  const locked = !!meta.locked;
  for (const b of document.querySelectorAll('[data-act="undo"]')) b.disabled = locked || !history.canUndo;
  for (const b of document.querySelectorAll('[data-act="redo"]')) b.disabled = locked || !history.canRedo;
  for (const b of document.querySelectorAll('[data-edit]')) b.disabled = locked;
  // 書き出してから変更があれば、スマホの「書き出し」ボタンに点を付けて保存を勧める
  const notExported = board.count > 0 && (!meta.exportedAt || meta.exportedAt < meta.updatedAt);
  $('export-badge').hidden = !notExported;
  updateDriveButtons();
  // タブの名前にボードの名前を出す
  document.title = meta.name && meta.name !== DEFAULT_NAME ? `${meta.name} - ${t('appName')}` : t('appName');
  $('save-btn').setAttribute('aria-label', t(drive ? 'tool.save' : 'tool.export'));
  // 言語切り替えの項目は、切り替え先の言語で書く
  menu.querySelector('[data-act="lang"]').lang = lang === 'en' ? 'ja' : 'en';
}

// Google Drive のボタンの表示（つながっているファイルがあれば「上書き保存（ファイル名）」）
function updateDriveButtons() {
  if (!drive) return;
  $('drive-btn').classList.remove('pc-only');
  $('drive-open-btn').hidden = false;
  $('drive-new-btn').hidden = !meta.driveId;
  $('drive-reload-btn').hidden = !meta.driveId;
  $('sync-btn').hidden = !PRO;
  $('sync-label').textContent = t(syncActive() ? 'menu.syncOn' : 'menu.syncOff');
  $('drive-label').textContent = meta.driveId ? t('menu.driveOverwrite', { name: meta.driveName || 'Google Drive' }) : t('menu.driveSave');
}

// ===== ロック（PureRef の Lock canvas と同じ：画像は触れず、キャンバスの移動とズームだけできる） =====
function applyLock() {
  const locked = !!meta.locked;
  if (board.locked !== locked) board.setLocked(locked);
  document.body.classList.toggle('locked', locked);
  $('lock-badge').hidden = !locked;
  $('lock-label').textContent = t(locked ? 'menu.unlock' : 'menu.lock');
}
function toggleLock() {
  meta.locked = !meta.locked;
  updateButtons();
  saveSoon(0);
  toast(t(meta.locked ? 'toast.lockOn' : 'toast.lockOff'));
}
/** ロック中なら案内を出して true を返す（画像を変える操作の前に呼ぶ） */
function lockedNotice() {
  if (!meta.locked) return false;
  toast(t(touch ? 'toast.lockedTouch' : 'toast.lockedPc'));
  return true;
}

// ===== お知らせ =====
let toastTimer = 0;
function toast(text, ms = 2600) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  if (ms > 0) toastTimer = setTimeout(() => (t.hidden = true), ms);
}
function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
}

// 初めて画像を置いたときに、ブラウザへ「保存したデータを勝手に消さないで」と頼む
let persistRequested = false;
function firstTimeTip() {
  if (persistRequested || board.count === 0) return;
  persistRequested = true;
  requestPersist();
}

// ===== 確認の画面 =====
// showDialog('文章', 'はいのボタン名') → 押されたら true、やめたら false
// { input: '初期値' } を渡すと文字の入力欄を出し、押されたら入力された文字、やめたら false
let dialogResolve = null;
let dialogDismissed = false; // 最後の確認画面を、ボタンを押さずに閉じたか（外側を押す・Esc）
function showDialog(text, okLabel, { input, cancelLabel } = {}) {
  $('dialog-text').textContent = text;
  $('dialog-ok').textContent = okLabel;
  $('dialog-cancel').textContent = cancelLabel || t('cancel');
  dialogDismissed = false;
  const field = $('dialog-input');
  field.hidden = input === undefined;
  $('dialog').hidden = false;
  document.body.classList.add('modal');
  closeMenu();
  if (!field.hidden) {
    field.value = input;
    field.focus();
    field.select();
  }
  return new Promise((resolve) => (dialogResolve = resolve));
}
function closeDialog(ok) {
  const field = $('dialog-input');
  const result = ok && !field.hidden ? field.value : ok;
  field.blur();
  $('dialog').hidden = true;
  document.body.classList.remove('modal');
  const r = dialogResolve;
  dialogResolve = null;
  r?.(result);
}
$('dialog-input').addEventListener('keydown', (e) => {
  if (e.isComposing) return; // 日本語の変換中の Enter は確定に使う
  if (e.key === 'Enter') closeDialog(true);
  if (e.key === 'Escape') dismissDialog();
});
function dismissDialog() {
  dialogDismissed = true;
  closeDialog(false);
}
$('dialog-ok').addEventListener('click', () => closeDialog(true));
$('dialog-cancel').addEventListener('click', () => closeDialog(false));
$('dialog').addEventListener('pointerdown', (e) => e.target === $('dialog') && dismissDialog());

// ===== 自動保存（IndexedDB） =====
let saveTimer = 0;
let saveQueue = Promise.resolve();
let savedBlobIds = new Set(); // IndexedDB に保存済みの画像
let saveErrorShown = false;

/** 少し待ってから保存する（続けて変更があってもまとめて1回にする） */
function saveSoon(delay = 400) {
  if (!ready) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, delay);
}

/** すぐに保存する。保存は1つずつ順番に行う */
function saveNow() {
  clearTimeout(saveTimer);
  saveQueue = saveQueue.then(doSave);
  return saveQueue;
}

async function doSave() {
  const snap = board.snapshot();
  try {
    const newBlobs = snap.filter((s) => !savedBlobIds.has(s.id)).map((s) => [s.id, board.library.get(s.id).blob]);
    if (newBlobs.length) {
      await putBlobs(newBlobs);
      for (const [id] of newBlobs) savedBlobIds.add(id);
    }
    await putBoard({
      meta,
      view: { x: board.stage.x(), y: board.stage.y(), scale: board.scale },
      images: snap.map((s) => ({ ...s, name: board.library.get(s.id).name })),
    });
    saveErrorShown = false;
  } catch (e) {
    console.error('保存に失敗しました', e);
    const why = e?.name === 'QuotaExceededError' ? t('toast.quota') : t('toast.cause', { name: e?.name || t('toast.unknown') });
    if (!saveErrorShown) toast(t('toast.saveFailed', { why }), 8000);
    saveErrorShown = true;
  }
}

// 画面を閉じる・切り替えるときは待たずに保存する
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && ready && saveNow());
window.addEventListener('pagehide', () => ready && saveNow());

/** ボードを入れ替えたあと（新規・読み込み）に、保存し直して使わない画像を消す */
async function saveFresh() {
  savedBlobIds = new Set();
  await saveNow();
  try {
    await deleteUnusedBlobs(new Set(board.snapshot().map((s) => s.id)));
  } catch (e) {
    console.warn(e);
  }
}

// ===== 起動時の復元 =====
async function restore() {
  let saved = null;
  try {
    saved = await getBoard();
  } catch (e) {
    console.error(e);
    toast(t('toast.restoreFailed'), 5000);
  }
  if (saved) {
    meta = { ...newMeta(), ...saved.meta };
    const entries = [];
    let missing = 0;
    for (const im of saved.images || []) {
      const blob = await getBlob(im.id).catch(() => null);
      if (blob) entries.push({ ...im, blob });
      else missing++;
    }
    const failed = await placeEntries(board, entries);
    for (const e of entries) savedBlobIds.add(e.id);
    if (missing + failed > 0) toast(t('toast.imagesNotRestored', { n: missing + failed }), 5000);
    const v = saved.view;
    if (v && Number.isFinite(v.scale)) board.setView(v.x, v.y, v.scale);
    else board.fit();
    // 使われていない画像（前回の「元に戻す」用に残っていたもの）を片付ける
    deleteUnusedBlobs(new Set(board.snapshot().map((s) => s.id))).catch(console.warn);
  } else {
    board.fit();
  }
  history.reset(board.snapshot());
  ready = true;
  updateButtons();
  board.changed();
  startSync();
}

// ===== 元に戻す・やり直し =====
function undo() {
  if (lockedNotice()) return;
  const s = history.undo();
  if (s) {
    board.restore(s);
    touched();
  }
}
function redo() {
  if (lockedNotice()) return;
  const s = history.redo();
  if (s) {
    board.restore(s);
    touched();
  }
}

// ===== 画像の追加 =====
function screenCenter() {
  return { x: boardEl.clientWidth / 2, y: board.visibleTop() + board.visibleHeight() / 2 };
}

async function addFiles(files, at = screenCenter()) {
  if (!files || files.length === 0) return;
  if (lockedNotice()) return;
  const { added, skipped } = await addImageFiles(board, files, at);
  if (added === 0) toast(t('toast.chooseImages'));
  else if (skipped > 0) toast(t('toast.skipped', { n: skipped }));
}

fileInput.addEventListener('change', () => {
  addFiles(fileInput.files);
  fileInput.value = ''; // 同じファイルをもう一度選べるようにする
});

// ドラッグ＆ドロップ（PC）。ボードファイルを落とした場合は読み込む
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length === 1 && files[0].name.toLowerCase().endsWith(FILE_EXT)) openBoardFile(files[0]);
  else if (files.length) addFiles(files, { x: e.clientX, y: e.clientY });
  else toast(t('toast.dropImages'));
});

// ===== コピー =====
async function copyImages() {
  if (board.selected.size === 0) return;
  const { count, system } = await copySelection(board);
  if (system) toast(count > 1 ? t('toast.copiedMany', { n: count }) : t('toast.copied'));
  else toast(t('toast.copiedInternal'), 4000);
}

/** 貼り付ける。このアプリでコピーした画像なら、元のファイルのまま並びも保って貼り付ける */
async function pasteFiles(files, at) {
  if (lockedNotice()) return;
  if (await isOwnCopy(files)) {
    await pasteOwnCopy(board, at);
    return;
  }
  if (files.length) addFiles(files, at);
  else toast(t('toast.noClipboardImage'));
}

// 貼り付け Ctrl+V（PC）
window.addEventListener('paste', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length === 0 && !hasOwnCopy()) return;
  e.preventDefault();
  pasteFiles(files, input.getLastMouse() || screenCenter());
});

// メニューの「貼り付け」：クリップボードを直接読む（ブラウザが許可を求めることがある）
// fromTap：スマホのダブルタップから。iPhone の「ペースト」を押さずに閉じたときは何もしない
async function pasteFromMenu(at, { fromTap = false } = {}) {
  if (lockedNotice()) return;
  let files;
  try {
    const items = await navigator.clipboard.read();
    files = [];
    for (const item of items) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (type) {
        const blob = await item.getType(type);
        files.push(new File([blob], t('pastedImage'), { type: blob.type }));
      }
    }
  } catch (e) {
    if (fromTap && e?.name === 'NotAllowedError') return; // 「ペースト」を押さずに閉じた
    // クリップボードを読めなくても、このアプリでコピーした画像があればそれを貼り付ける
    if (hasOwnCopy()) return pasteOwnCopy(board, at);
    toast(t(touch ? 'toast.clipboardReadFailed' : 'toast.useCtrlV'));
    return;
  }
  pasteFiles(files, at);
}

// ===== 書き出し =====
let busy = false;

function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** スマホの共有メニューを出す。共有できたら true、やめたら false */
async function shareFile(file) {
  return shareFiles([file], t('dialog.exportReady'));
}

/** スマホの共有メニューで、複数のファイルをまとめて渡す。共有できない環境ではダウンロードする */
async function shareFiles(files, readyText) {
  if (!(navigator.canShare && navigator.canShare({ files }))) {
    for (const f of files) download(f);
    return true;
  }
  try {
    await navigator.share({ files });
    return true;
  } catch (e) {
    if (e.name === 'AbortError') return false;
    if (e.name !== 'NotAllowedError') throw e;
    // 準備に時間がかかると、ブラウザが「ボタンを押した直後ではない」として共有を止めることがある。
    // その場合はもう一度押してもらう
    hideToast();
    if (!(await showDialog(readyText, t('share')))) return false;
    try {
      await navigator.share({ files });
      return true;
    } catch (e2) {
      if (e2.name === 'AbortError') return false;
      throw e2;
    }
  }
}

/**
 * ボードを書き出す
 * @param {'download'|'share'|'drive'} mode ダウンロード／共有メニュー（スマホ）／保存先を選ぶ（PC の Google Drive）
 */
async function exportBoard(mode) {
  if (busy) return;
  if (board.count === 0) {
    toast(t('toast.noImages'));
    return;
  }
  let handle = null;
  if (mode === 'drive') {
    if (window.showSaveFilePicker) {
      // 保存先を選ぶ画面で、パソコン版 Google Drive のフォルダ（例：G: ドライブ）を選ぶ
      try {
        handle = await window.showSaveFilePicker({
          suggestedName: boardFileName(meta),
          types: [{ description: t('boardFile'), accept: { 'application/json': [FILE_EXT] } }],
        });
      } catch (e) {
        if (e.name === 'AbortError') return;
        console.warn(e);
      }
    }
    if (!handle) {
      toast(t('toast.pickerUnsupported'), 6000);
      mode = 'download';
    }
  }

  busy = true;
  toast(t('toast.exporting'), 0);
  try {
    await saveNow();
    const file = await buildBoardFile(meta, { x: board.stage.x(), y: board.stage.y(), scale: board.scale }, board.snapshot(), board.library);
    let ok = true;
    if (handle) {
      const w = await handle.createWritable();
      await w.write(file);
      await w.close();
      toast(t('toast.saved'));
    } else if (mode === 'share') {
      ok = await shareFile(file);
      hideToast();
    } else {
      download(file);
      toast(t('toast.downloaded'));
    }
    if (ok) {
      meta.exportedAt = new Date().toISOString();
      updateButtons();
      saveSoon(0);
    }
  } catch (e) {
    console.error(e);
    toast(t('toast.exportFailed'), 5000);
  } finally {
    busy = false;
  }
}

// ===== 画像の保存（元のファイルのまま。縮小・再圧縮しないので劣化しない） =====
const IMAGE_EXT = { 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'], 'image/webp': ['.webp'], 'image/gif': ['.gif'] };

/** 選択中の画像の元ファイル（重なり順：奥から手前）。ファイル名には形式に合った拡張子を付け、同じ名前は (2) などで分ける */
function selectedOriginals() {
  const used = new Set();
  return board.selectedNodes().map((n) => {
    const item = board.library.get(n.id());
    const type = item.blob.type;
    const exts = IMAGE_EXT[type] || [];
    let base = (item.name || t('image')).trim().replace(/[\\/:*?"<>|]/g, '_');
    const lower = base.toLowerCase();
    let ext = exts.find((x) => lower.endsWith(x));
    if (ext) base = base.slice(0, -ext.length);
    else ext = exts[0] || '';
    let name = base + ext;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i})${ext}`;
    used.add(name.toLowerCase());
    return new File([item.blob], name, { type });
  });
}

async function saveImages() {
  if (board.selected.size === 0) return;
  const files = selectedOriginals();
  if (touch) {
    // 共有メニューの「画像を保存」で写真に、「"ファイル"に保存」でファイルに入れられる
    try {
      await shareFiles(files, t('dialog.imagesReady'));
    } catch (e) {
      console.error(e);
      toast(t('toast.imageSaveFailed'), 5000);
    }
    return;
  }
  // PC：1枚ずつダウンロード（続けてダウンロードすると、ブラウザが許可を求めることがある）
  for (let i = 0; i < files.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, 250));
    download(files[i]);
  }
  toast(files.length > 1 ? t('toast.imagesSaved', { n: files.length }) : t('toast.imageSaved'));
}

// ===== 読み込み =====
boardInput.addEventListener('change', () => {
  const f = boardInput.files[0];
  boardInput.value = '';
  if (f) openBoardFile(f);
});

/**
 * ボードファイルを開く
 * @param {File|null} file 端末のファイル。Google Drive から開くときは null にして driveFile を渡す
 * @param {object} [driveFile] Google Drive のファイルの情報 { id, name, modifiedTime }
 */
async function openBoardFile(file, driveFile = null) {
  if (busy) return;
  const name = driveFile ? driveFile.name : file.name;
  if (board.count > 0) {
    const ok = await showDialog(
      t('dialog.replace', { name }),
      t('load'),
    );
    if (!ok) return;
  }
  busy = true;
  toast(t('toast.loading'), 0);
  try {
    const failed = await loadBoard(file, { driveFile });
    toast(failed ? t('toast.loadedPartial', { n: failed }) : t('toast.loaded'));
  } catch (e) {
    console.error(e);
    toast(e.message || t('toast.loadFailed'), 6000);
  } finally {
    busy = false;
  }
}

/**
 * ボードファイルの中身で今のボードを置き換える（確認や「処理中」の管理は呼ぶ側で行う）
 * @param {object} [opt.driveFile] Google Drive のファイル { id, name, modifiedTime, account }（file は null でよい）
 * @param {boolean} [opt.keepView] 今の表示位置・倍率と、この端末だけの設定（ロック・自動同期）をそのまま使う（再読み込み・自動同期）
 * @returns {Promise<number>} 読み込めなかった画像の数
 */
async function loadBoard(file, { driveFile = null, keepView = false } = {}) {
  if (driveFile) file = await downloadFile(driveFile.id, driveFile.name);
  const { meta: m, view, entries } = await parseBoardFile(file);
  const oldView = { x: board.stage.x(), y: board.stage.y(), scale: board.scale };
  const local = { locked: meta.locked, autoSync: meta.autoSync };
  board.clear();
  const failed = await placeEntries(board, entries);
  // ファイルから開いた直後は、書き出し済みと同じ状態。
  // ほかの端末の時計が進んでいると更新日時が「未来」になり、この端末での変更が古く見えるので、今の時刻までにそろえる
  const now = new Date().toISOString();
  if (m.updatedAt > now) m.updatedAt = now;
  meta = { ...m, exportedAt: m.updatedAt };
  if (keepView) Object.assign(meta, local);
  // Drive から開いたら、そのファイルとつなげる（次の保存で上書きする）
  if (driveFile) Object.assign(meta, { driveId: driveFile.id, driveName: driveFile.name, driveModified: driveFile.modifiedTime, driveAccount: driveFile.account });
  if (keepView) board.setView(oldView.x, oldView.y, oldView.scale);
  else {
    if (view) board.setView(view.x, view.y, view.scale);
    else board.fit();
    // 開いた端末の画面サイズが違っても見えるように、画像が画面外なら全体表示にする
    if (board.count && board.isOutOfView(board.allNodes())) board.fit();
  }
  history.reset(board.snapshot());
  await saveFresh();
  updateButtons();
  return failed;
}

// ===== Google Drive =====
function driveFailed(e, fallback) {
  if (e?.code === 'cancel') return; // Google のログインをやめた・やり直した
  console.error(e);
  hideToast();
  toast(e instanceof DriveError ? e.message : fallback, 6000);
}

/**
 * Google Drive に保存する。つながっているファイルがあれば上書き、なければ新しく作る
 * @param {boolean} asNew つながっているファイルがあっても、新しいファイルとして保存する
 */
async function saveToDrive(asNew = false) {
  if (busy) return;
  if (board.count === 0) {
    toast(t('toast.noImages'));
    return;
  }
  // 必要なら Google のログイン画面が出る（ボタンを押した直後に呼ぶ必要がある）。
  // 新しいファイルを作るときはアカウントを選んでもらい、上書きのときはそのファイルのアカウントを使う。
  // ログインの間は「処理中」にしない（ログイン画面を閉じて返事が来なくても、もう一度押せるように）
  let account;
  try {
    account = await getToken(asNew || !meta.driveId ? { selectAccount: true } : { account: meta.driveAccount });
  } catch (e) {
    driveFailed(e, t('toast.loginFailed'));
    return;
  }
  if (busy) return;
  busy = true;
  try {
    toast(t('toast.driveSaving'), 0);
    let id = asNew ? null : meta.driveId;
    let created = false;
    if (id) {
      const info = await getFileInfo(id);
      if (!info) {
        id = null; // Drive 側で消されていたら、新しく作る
        created = true;
      } else if (meta.driveModified && info.modifiedTime !== meta.driveModified) {
        // ほかの端末で先に保存されていた
        hideToast();
        const ok = await showDialog(
          t('dialog.driveConflict', { name: info.name }),
          t('overwrite'),
        );
        if (!ok) return;
        toast(t('toast.driveSaving'), 0);
      }
    }
    if (!id) {
      // 新しいファイルを作るときは、名前を決めてもらう（ログインの後に聞く：ログイン画面はボタンを押した直後でないと出せないため）
      hideToast();
      const value = await showDialog(
        t(created ? 'dialog.driveSaveMissing' : 'dialog.driveSaveNew'),
        t('save'),
        { input: meta.name === DEFAULT_NAME ? '' : meta.name },
      );
      if (value === false) return;
      meta.name = value.trim() || DEFAULT_NAME;
      updateButtons();
      toast(t('toast.driveSaving'), 0);
    }
    await saveNow();
    const rev = meta.rev || 0;
    const file = await buildBoardFile(meta, { x: board.stage.x(), y: board.stage.y(), scale: board.scale }, board.snapshot(), board.library);
    const res = await uploadBoard(file, { id, name: file.name });
    Object.assign(meta, { driveId: res.id, driveName: res.name, driveModified: res.modifiedTime, driveAccount: account, exportedAt: new Date().toISOString(), syncedRev: rev });
    syncLoginAsked = false;
    updateButtons();
    saveSoon(0);
    if (id) toast(t('toast.driveOverwritten'));
    else toast(account ? t('toast.driveSavedAccount', { account, name: res.name }) : t('toast.driveSaved', { name: res.name }), 4000);
  } catch (e) {
    driveFailed(e, t('toast.driveSaveFailed'));
  } finally {
    busy = false;
  }
}

/** Google Drive から開く：このアプリで保存したボードの一覧を出す */
async function openFromDrive() {
  if (busy) return;
  let files, account;
  try {
    account = await getToken({ selectAccount: true }); // どのアカウントの Drive から開くか選んでもらう
  } catch (e) {
    driveFailed(e, t('toast.loginFailed'));
    return;
  }
  if (busy) return;
  busy = true;
  try {
    toast(t('toast.driveChecking'), 0);
    files = await listBoards();
    hideToast();
  } catch (e) {
    driveFailed(e, t('toast.driveOpenFailed'));
    return;
  } finally {
    busy = false;
  }
  if (files.length === 0) {
    toast(account ? t('toast.driveEmptyAccount', { account }) : t('toast.driveEmpty'), 5000);
    return;
  }
  const f = await pickDriveFile(files, account);
  if (f) openBoardFile(null, { ...f, account });
}

// ファイルの一覧から1つ選んでもらう。やめたら null
let driveResolve = null;
function pickDriveFile(files, account) {
  $('drive-title').textContent = account ? t('drive.openTitleAccount', { account }) : t('drive.openTitle');
  const ul = $('drive-files');
  ul.replaceChildren();
  const fmt = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
  for (const f of files) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = f.name + (f.id === meta.driveId ? t('drive.current') : '');
    const info = document.createElement('span');
    info.className = 'info';
    const mb = Number(f.size || 0) / 1024 / 1024;
    info.textContent = `${fmt.format(new Date(f.modifiedTime))} · ${mb < 0.1 ? '0.1' : mb.toFixed(1)} MB`;
    btn.append(name, info);
    btn.addEventListener('click', () => closeDrivePicker(f));
    li.append(btn);
    ul.append(li);
  }
  $('drive-dialog').hidden = false;
  document.body.classList.add('modal');
  closeMenu();
  return new Promise((resolve) => (driveResolve = resolve));
}
function closeDrivePicker(result) {
  $('drive-dialog').hidden = true;
  document.body.classList.remove('modal');
  const r = driveResolve;
  driveResolve = null;
  r?.(result);
}
$('drive-cancel').addEventListener('click', () => closeDrivePicker(null));
$('drive-dialog').addEventListener('pointerdown', (e) => e.target === $('drive-dialog') && closeDrivePicker(null));

// ===== 名前の変更 =====
async function renameBoard() {
  if (busy) return;
  const current = meta.name === DEFAULT_NAME ? '' : meta.name;
  const text = t(meta.driveId ? 'dialog.renameDrive' : 'dialog.rename');
  const value = await showDialog(text, t('change'), { input: current });
  if (value === false) return;
  const name = value.trim() || DEFAULT_NAME;
  if (name === meta.name) return;
  meta.name = name;
  meta.updatedAt = new Date().toISOString();
  updateButtons();
  saveSoon(0);
  if (!meta.driveId) {
    toast(t('toast.renamed'));
    return;
  }
  // Drive のファイル名も変える
  try {
    await getToken({ account: meta.driveAccount });
  } catch (e) {
    driveFailed(e, t('toast.renameDriveFailed'));
    return;
  }
  if (busy) return;
  busy = true;
  try {
    const res = await renameFile(meta.driveId, boardFileName(meta));
    Object.assign(meta, { driveName: res.name, driveModified: res.modifiedTime });
    updateButtons();
    saveSoon(0);
    toast(t('toast.renamed'));
  } catch (e) {
    driveFailed(e, t('toast.renameDriveFailed'));
  } finally {
    busy = false;
  }
}

// ===== 新規ボード =====
async function newBoard() {
  if (board.count > 0) {
    const ok = await showDialog(t('dialog.newBoard'), t('clear'));
    if (!ok) return;
  }
  board.clear();
  meta = newMeta();
  board.fit();
  history.reset([]);
  await saveFresh();
  updateButtons();
}

// ===== Google Drive の再読み込み・自動同期 =====
// 自動同期は将来の有料版の機能。2026-12-10 に作ったが、今は出さない（false：メニューに出さず、動かない）。
// 出すときは true（有料化するときは利用者ごとの判定に変える）
const PRO = false;
const SYNC_PUSH_DELAY = 8000; // 最後の変更から、これだけ待ってから Drive に保存する（続けて変えたらまとめて1回）
const SYNC_PULL_INTERVAL = 30000; // ほかの端末の変更を確かめる間隔
let syncTimer = 0;
let syncLoginAsked = false; // 「ログインしてください」のお知らせを出したか（1回だけ出す）
const pointers = new Set(); // 画面に触れている指・押しているボタン（操作の途中でボードを入れ替えないため）
document.addEventListener('pointerdown', (e) => pointers.add(e.pointerId), true);
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, (e) => pointers.delete(e.pointerId), true);
window.addEventListener('blur', () => pointers.clear());

/** 自動同期が働いているか（オンにしていて、Drive のファイルとつながっている） */
function syncActive() {
  return PRO && drive && !!meta.autoSync && !!meta.driveId;
}
/** Drive に保存していない変更があるか（時計のずれに左右されないよう、変更の回数で比べる） */
function unsynced() {
  return (meta.rev || 0) !== (meta.syncedRev || 0);
}

/** 起動時：自動同期がオンなら確かめ始める（ログインが要るなら、そう知らせる） */
function startSync() {
  if (!syncActive()) return;
  if (!hasToken(meta.driveAccount)) syncNeedsLogin();
}

function syncNeedsLogin() {
  if (syncLoginAsked) return;
  syncLoginAsked = true;
  toast(t('toast.syncLogin'), 8000);
}

/** 変更があったら、少し待ってから Drive に保存する */
function scheduleSyncPush(delay = SYNC_PUSH_DELAY) {
  if (!syncActive()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncPush, delay);
}

async function syncPush() {
  if (!syncActive() || !unsynced()) return;
  if (busy || !$('dialog').hidden) {
    scheduleSyncPush(); // ほかの処理中・確認中なら後でやり直す
    return;
  }
  if (!hasToken(meta.driveAccount)) {
    syncNeedsLogin();
    return;
  }
  busy = true;
  let conflict = null;
  try {
    const info = await getFileInfo(meta.driveId);
    if (!info) {
      meta.autoSync = false;
      updateButtons();
      saveSoon(0);
      toast(t('toast.syncMissing'), 6000);
      return;
    }
    if (meta.driveModified && info.modifiedTime !== meta.driveModified) {
      conflict = info; // ほかの端末でも変更されていた
      return;
    }
    const startedAt = new Date().toISOString();
    const rev = meta.rev || 0; // これより後の変更は、次の同期で送る
    await saveNow();
    const file = await buildBoardFile(meta, { x: board.stage.x(), y: board.stage.y(), scale: board.scale }, board.snapshot(), board.library);
    const res = await uploadBoard(file, { id: meta.driveId, name: file.name });
    Object.assign(meta, { driveName: res.name, driveModified: res.modifiedTime, exportedAt: startedAt, syncedRev: rev });
    updateButtons();
    saveSoon(0);
  } catch (e) {
    console.warn(e);
    if (e?.code === 'auth') syncNeedsLogin();
    else scheduleSyncPush(30000); // 通信の失敗などは、しばらくしてからやり直す
  } finally {
    busy = false;
  }
  if (conflict) await syncConflict(conflict);
  else if (unsynced()) scheduleSyncPush();
}

/** ほかの端末の変更を確かめて、あれば読み込む（この端末に同期していない変更もあれば、どちらを残すか聞く） */
async function syncPull() {
  if (!syncActive() || busy || pointers.size || !$('dialog').hidden || !$('drive-dialog').hidden || document.hidden) return;
  if (!hasToken(meta.driveAccount)) return;
  let info;
  try {
    info = await getFileInfo(meta.driveId);
  } catch (e) {
    console.warn(e);
    return;
  }
  if (!info || info.modifiedTime === meta.driveModified || busy || !syncActive()) return;
  if (unsynced()) {
    await syncConflict(info);
    return;
  }
  // 指を置いている間は入れ替えない（次の確認で読み込む）
  if (pointers.size) return;
  busy = true;
  try {
    await loadBoard(null, { driveFile: { ...info, account: meta.driveAccount }, keepView: true });
    toast(t('toast.syncPulled'));
  } catch (e) {
    console.warn(e);
  } finally {
    busy = false;
  }
}

/** Drive とこの端末の両方で変更されていたとき：どちらを残すか聞く */
async function syncConflict(info) {
  hideToast();
  const useDrive = await showDialog(t('dialog.syncConflict', { name: info.name }), t('sync.useDrive'), { cancelLabel: t('sync.useThis') });
  if (dialogDismissed || !syncActive()) return; // 答えずに閉じたら、次の確認でもう一度聞く
  if (useDrive) {
    busy = true;
    try {
      toast(t('toast.loading'), 0);
      await loadBoard(null, { driveFile: { ...info, account: meta.driveAccount }, keepView: true });
      toast(t('toast.syncPulled'));
    } catch (e) {
      driveFailed(e, t('toast.loadFailed'));
    } finally {
      busy = false;
    }
  } else {
    meta.driveModified = info.modifiedTime; // Drive 側の変更は消してよい、とみなして上書きする
    scheduleSyncPush(0);
  }
}

setInterval(syncPull, SYNC_PULL_INTERVAL);
document.addEventListener('visibilitychange', () => !document.hidden && syncPull());
window.addEventListener('focus', () => syncPull());

/** メニューの「Google Drive から再読み込み」：つながっている Drive のファイルを読み込み直す */
async function reloadFromDrive() {
  if (busy || !meta.driveId) return;
  try {
    await getToken({ account: meta.driveAccount }); // 必要なら Google のログイン画面（ボタンを押した直後に呼ぶ）
  } catch (e) {
    driveFailed(e, t('toast.loginFailed'));
    return;
  }
  syncLoginAsked = false;
  if (busy) return;
  busy = true;
  try {
    toast(t('toast.driveChecking'), 0);
    const info = await getFileInfo(meta.driveId);
    if (!info) {
      hideToast();
      toast(t('err.notFound'), 6000);
      return;
    }
    if (info.modifiedTime === meta.driveModified && !unsynced()) {
      toast(t('toast.reloadLatest'));
      return;
    }
    if (unsynced()) {
      hideToast();
      const ok = await showDialog(t('dialog.reloadDiscard', { name: info.name }), t('load'));
      if (!ok) return;
    }
    toast(t('toast.loading'), 0);
    const failed = await loadBoard(null, { driveFile: { ...info, account: meta.driveAccount }, keepView: true });
    toast(failed ? t('toast.loadedPartial', { n: failed }) : t('toast.reloaded'));
  } catch (e) {
    driveFailed(e, t('toast.loadFailed'));
  } finally {
    busy = false;
  }
}

/** メニューの「自動同期」：オン・オフを切り替える（この端末だけの設定。ボードファイルには入れない） */
async function toggleSync() {
  if (meta.autoSync) {
    meta.autoSync = false;
    clearTimeout(syncTimer);
    updateButtons();
    saveSoon(0);
    toast(t('toast.syncOff'));
    return;
  }
  if (!meta.driveId) {
    // まだ Drive に保存していなければ、まず保存してもらう（名前を決める・アカウントを選ぶ）
    await saveToDrive();
    if (!meta.driveId) return;
  } else {
    try {
      await getToken({ account: meta.driveAccount });
    } catch (e) {
      driveFailed(e, t('toast.loginFailed'));
      return;
    }
  }
  syncLoginAsked = false;
  // この機能より前からある、Drive に保存していない変更も送る
  if (!unsynced() && meta.exportedAt && meta.exportedAt < meta.updatedAt) meta.rev = (meta.rev || 0) + 1;
  meta.autoSync = true;
  updateButtons();
  saveSoon(0);
  toast(t('toast.syncOn'), 4000);
  await syncPull(); // 先にほかの端末の変更を確かめてから
  scheduleSyncPush(0); // この端末の変更を送る
}

// ===== ボタンとメニューの動作 =====
let menuAt = null; // 右クリックした位置（画像の追加先）

function run(act) {
  switch (act) {
    case 'add':
      fileInput.click();
      break;
    case 'deselect':
      keepSelectionBar = false;
      board.select([]);
      placeSelectionBar();
      break;
    case 'copy':
      copyImages();
      break;
    case 'save-image':
      saveImages();
      break;
    case 'paste':
      pasteFromMenu(menuAt || screenCenter());
      break;
    case 'fit':
      board.fit();
      break;
    case 'lock':
      toggleLock();
      break;
    case 'undo':
      undo();
      break;
    case 'redo':
      redo();
      break;
    case 'front':
      board.bringToFront();
      break;
    case 'back':
      board.sendToBack();
      break;
    case 'delete':
      board.deleteSelected();
      break;
    case 'new':
      newBoard();
      break;
    case 'rename':
      renameBoard();
      break;
    case 'open':
      boardInput.click();
      break;
    case 'export':
      exportBoard(touch ? 'share' : 'download');
      break;
    case 'save': // スマホのツールバーの「書き出し／保存」
      if (drive) saveToDrive();
      else exportBoard('share');
      break;
    case 'drive':
      if (drive) saveToDrive();
      else exportBoard('drive'); // 保存先を選ぶ画面で、パソコン版 Google Drive のフォルダを選ぶ方式
      break;
    case 'drive-new':
      saveToDrive(true);
      break;
    case 'drive-open':
      openFromDrive();
      break;
    case 'drive-reload':
      reloadFromDrive();
      break;
    case 'sync':
      toggleSync();
      break;
    case 'lang': // 表示言語の切り替え（英語 ⇔ 日本語）
      setLang(lang === 'en' ? 'ja' : 'en');
      updateButtons();
      board.changed();
      break;
    case 'privacy':
      window.open('/privacy', '_blank', 'noopener');
      break;
    case 'more':
      if (menu.hidden) openMenu();
      else closeMenu();
      break;
  }
}

for (const btn of document.querySelectorAll('.toolbar button, #lock-badge')) {
  btn.addEventListener('click', () => {
    if (btn.closest('.tb-sel') && (btn.dataset.act === 'undo' || btn.dataset.act === 'redo')) keepSelectionBar = true;
    run(btn.dataset.act);
    if (touch) placeSelectionBar();
  });
}
// 選択用の中身の、横にスクロールできる部分。続きがあると分かるように：
// (1) 右端のボタンが半分だけ見える幅にする　(2) 最初の数回だけ、出たときに少し右へ動かして戻す
const selScroll = document.querySelector('.tb-scroll');
function fitSelectionScroll() {
  selScroll.style.width = '';
  const buttons = selScroll.querySelectorAll('button');
  if (buttons.length < 2) return;
  const step = buttons[1].offsetLeft - buttons[0].offsetLeft; // ボタン1個＋間隔
  const btnW = buttons[0].offsetWidth;
  const pad = buttons[0].offsetLeft;
  const avail = selScroll.clientWidth;
  if (selScroll.scrollWidth <= avail + 1) return; // 全部並ぶ（iPad など）
  const n = Math.max(1, Math.floor((avail - pad - btnW / 2) / step));
  selScroll.style.width = `${pad + n * step + btnW / 2}px`;
}
// 動きの途中でツールバーに触れたら（指・マウス・ホイール）、その位置で止める
let stopSelNudge = () => {};
for (const type of ['pointerdown', 'touchstart', 'wheel']) {
  selScroll.addEventListener(type, () => stopSelNudge(), { passive: true, capture: true });
}
function onSelectionBarShown() {
  selScroll.scrollLeft = 0;
  fitSelectionScroll();
  if (selScroll.scrollWidth <= selScroll.clientWidth + 1) return;
  // 一番右の項目が見える位置から、一番左へスクロールして戻る動き（すぐ動き出し、なめらかに減速して止まる）
  stopSelNudge();
  const max = selScroll.scrollWidth - selScroll.clientWidth;
  selScroll.scrollLeft = max;
  let finished = false;
  const start = performance.now();
  const DURATION = 320; // ツールバーがふわっと出る動き（style.css の tb-in）と同じ長さ
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const step = (now) => {
    if (finished) return;
    const t = Math.min(1, Math.max(0, (now - start) / DURATION));
    selScroll.scrollLeft = max * (1 - ease(t));
    if (t < 1) requestAnimationFrame(step);
    else finished = true;
  };
  requestAnimationFrame(step);
  // 念のため：画面の描き直しが止まっていても、最後は一番左に戻しておく（途中で触れたり、もう終わっていたら何もしない）
  const fallback = setTimeout(() => {
    if (finished) return;
    finished = true;
    selScroll.scrollLeft = 0;
  }, DURATION + 400);
  stopSelNudge = () => {
    finished = true;
    clearTimeout(fallback);
    stopSelNudge = () => {};
  };
}
window.addEventListener('resize', () => document.body.classList.contains('has-selection') && fitSelectionScroll());

// キャンバスに触れたら、選択用の中身を出したままにするのをやめる
boardEl.addEventListener('pointerdown', () => {
  if (!keepSelectionBar) return;
  keepSelectionBar = false;
  placeSelectionBar();
}, true);
// ツールバー上の操作がキャンバスに伝わらないようにする
for (const el of document.querySelectorAll('.toolbar, .menu, .lock-badge')) {
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

// メニュー（PC は右クリックした位置、スマホは画面下から出る）
function openMenu(x, y) {
  menuAt = x === undefined ? null : { x, y };
  for (const b of menu.querySelectorAll('[data-needs-selection]')) b.disabled = board.selected.size === 0;
  updateButtons();
  menu.hidden = false;
  if (touch) {
    // 上下の位置は CSS で決める。iPad など画面が広いときは、PC の右クリックメニューのように
    // 「その他」ボタンの左端あたりから右へ出す（画面からはみ出す場合は右端に寄せる）
    const more = document.querySelector('.toolbar [data-act="more"]').getBoundingClientRect();
    const left = Math.max(12, Math.min(more.left - 8, window.innerWidth - menu.offsetWidth - 16));
    menu.style.setProperty('--menu-left', `${left}px`);
    return;
  }
  // 画面からはみ出さない位置に出す
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = `${Math.min(x, window.innerWidth - w - 8)}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - h - 8))}px`;
}
function closeMenu() {
  menu.hidden = true;
}
menu.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  closeMenu();
  run(btn.dataset.act);
});
// メニューの外を押したら閉じる（「その他」ボタン自体は除く）
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!menu.hidden && !menu.contains(e.target) && !e.target.closest('[data-act="more"]')) closeMenu();
  },
  true,
);
window.addEventListener('blur', closeMenu);
// 画面の大きさが変わったら閉じる（iPad の回転など。スマホは文字入力のキーボードでも高さが変わるので、幅が変わったときだけ）
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (!touch || window.innerWidth !== lastWidth) closeMenu();
  lastWidth = window.innerWidth;
});

// ===== キーボード（PC） =====
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (!$('drive-dialog').hidden) {
    if (e.key === 'Escape') closeDrivePicker(null);
    return;
  }
  if (!$('dialog').hidden) {
    if (e.key === 'Escape') dismissDialog();
    if (e.key === 'Enter') closeDialog(true);
    return;
  }
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && isKey(e, 'Z')) {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  } else if (ctrl && isKey(e, 'C') && !e.shiftKey && !e.altKey && board.selected.size > 0) {
    e.preventDefault();
    copyImages();
  } else if (ctrl && isKey(e, 'R') && !e.shiftKey && !e.altKey) {
    e.preventDefault(); // ブラウザの再読み込みの代わりにロックの切り替え（PureRef と同じ）。再読み込みは F5 でできる
    toggleLock();
  } else if (ctrl && isKey(e, 'S')) {
    e.preventDefault(); // ブラウザの「ページを保存」を出さない
    if (drive) saveToDrive();
    else exportBoard('download');
  } else if (e.key === 'Escape') {
    closeMenu();
  }
});

const input = setupInput(board, {
  onContextMenu: openMenu,
  // スマホ：何もない所をダブルタップしたら、その位置に貼り付ける（ほかのアプリの画像は iPhone の「ペースト」を押してから）
  onEmptyTap: (p) => pasteFromMenu(p, { fromTap: true }),
});

restore();
preloadDrive()?.catch(console.warn);
