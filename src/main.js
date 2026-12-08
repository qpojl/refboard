// アプリの入口：ボードを作り、保存・元に戻す・書き出しと、画面の部品（メニュー・ツールバーなど）をつなぐ。
import { Board } from './board.js';
import { setupInput, isKey } from './input.js';
import { addImageFiles, placeEntries } from './images.js';
import { History } from './history.js';
import { getBoard, getBlob, putBoard, putBlobs, deleteUnusedBlobs, requestPersist } from './storage.js';
import { copySelection, isOwnCopy, pasteOwnCopy, hasOwnCopy } from './clipboard.js';
import { buildBoardFile, parseBoardFile, exportFileName, FILE_EXT } from './boardfile.js';

// スマホ・タブレット（指で操作する端末）かどうか
const touch = window.matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', touch);

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const board = new Board(boardEl, { touch });
const history = new History();

const fileInput = $('file-input');
const boardInput = $('board-input');
const menu = $('menu');
const selbar = $('selbar');

// ボードの情報（名前・作成日時・更新日時・最後に書き出した日時）
const newMeta = () => {
  const now = new Date().toISOString();
  return { name: '無題のボード', createdAt: now, updatedAt: now, exportedAt: null };
};
let meta = newMeta();
let ready = false; // 起動時の復元が終わったか

// ===== 画面の更新（ボードが変わるたびに呼ばれる） =====
board.onChange = () => {
  const s = board.scale;
  $('zoom').textContent = `${Math.round(s * 100)}%`;
  $('empty').hidden = !ready || board.count > 0;

  // 点のグリッド：ズームしても間隔が 12〜48px に収まるよう 2 倍単位で切り替える
  let g = 24 * s;
  while (g < 12) g *= 2;
  while (g > 48) g /= 2;
  boardEl.style.backgroundSize = `${g}px ${g}px`;
  boardEl.style.backgroundPosition = `${board.stage.x() - g / 2}px ${board.stage.y() - g / 2}px`;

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
  updateButtons();
  saveSoon();
  firstTimeTip();
}

// スマホ：選択中の画像の上に「削除・手前へ・奥へ」を出す
function placeSelectionBar() {
  if (board.selected.size === 0) {
    selbar.hidden = true;
    return;
  }
  selbar.hidden = false;
  const box = board.tr.getClientRect();
  const w = selbar.offsetWidth;
  const h = selbar.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = box.x + box.width / 2 - w / 2;
  left = Math.min(Math.max(8, left), vw - w - 8);
  let top = box.y - h - 10; // 選択枠の上
  if (top < 8) top = box.y + box.height + 10; // 上に入らなければ下
  top = Math.min(Math.max(8, top), vh - h - 110);
  selbar.style.left = `${left}px`;
  selbar.style.top = `${top}px`;
}

// ボタンが押せるかどうか・書き出しのお知らせの点を更新
function updateButtons() {
  for (const b of document.querySelectorAll('[data-act="undo"]')) b.disabled = !history.canUndo;
  for (const b of document.querySelectorAll('[data-act="redo"]')) b.disabled = !history.canRedo;
  // 書き出してから変更があれば、スマホの「書き出し」ボタンに点を付けて保存を勧める
  const notExported = board.count > 0 && (!meta.exportedAt || meta.exportedAt < meta.updatedAt);
  $('export-badge').hidden = !notExported;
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

// ===== スマホ：何もない所をタップしたときの「貼り付け」 =====
const pastePop = $('paste-pop');
let pastePopAt = null;
function showPastePop(p) {
  pastePopAt = p;
  pastePop.hidden = false;
  const w = pastePop.offsetWidth;
  const h = pastePop.offsetHeight;
  pastePop.style.left = `${Math.min(Math.max(8, p.x - w / 2), window.innerWidth - w - 8)}px`;
  pastePop.style.top = `${Math.max(8, p.y - h - 14)}px`;
}
function hidePastePop() {
  pastePop.hidden = true;
}
pastePop.addEventListener('click', () => {
  hidePastePop();
  pasteFromMenu(pastePopAt || screenCenter());
});
// ほかの所を触ったら消す
document.addEventListener('pointerdown', (e) => e.target !== pastePop && hidePastePop(), true);
board.container.addEventListener('wheel', hidePastePop, { passive: true });

// ===== 確認の画面 =====
// showDialog('文章', 'はいのボタン名') → 押されたら true、やめたら false
let dialogResolve = null;
function showDialog(text, okLabel) {
  $('dialog-text').textContent = text;
  $('dialog-ok').textContent = okLabel;
  $('dialog').hidden = false;
  document.body.classList.add('modal');
  closeMenu();
  return new Promise((resolve) => (dialogResolve = resolve));
}
function closeDialog(result) {
  $('dialog').hidden = true;
  document.body.classList.remove('modal');
  const r = dialogResolve;
  dialogResolve = null;
  r?.(result);
}
$('dialog-ok').addEventListener('click', () => closeDialog(true));
$('dialog-cancel').addEventListener('click', () => closeDialog(false));
$('dialog').addEventListener('pointerdown', (e) => e.target === $('dialog') && closeDialog(false));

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
    const why = e?.name === 'QuotaExceededError' ? '空き容量が足りません' : `原因：${e?.name || '不明'}`;
    if (!saveErrorShown) toast(`ブラウザ内に保存できませんでした（${why}）。「書き出し」で保存してください`, 8000);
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
    toast('ブラウザ内の保存を読み込めませんでした', 5000);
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
    if (missing + failed > 0) toast(`${missing + failed} 枚の画像を復元できませんでした`, 5000);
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
}

// ===== 元に戻す・やり直し =====
function undo() {
  const s = history.undo();
  if (s) {
    board.restore(s);
    touched();
  }
}
function redo() {
  const s = history.redo();
  if (s) {
    board.restore(s);
    touched();
  }
}

// ===== 画像の追加 =====
function screenCenter() {
  return { x: boardEl.clientWidth / 2, y: boardEl.clientHeight / 2 };
}

async function addFiles(files, at = screenCenter()) {
  if (!files || files.length === 0) return;
  const { added, skipped } = await addImageFiles(board, files, at);
  if (added === 0) toast('JPEG・PNG・WebP・GIF の画像を選んでください');
  else if (skipped > 0) toast(`${skipped} 件のファイルは追加できませんでした`);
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
  else toast('画像ファイルをドロップしてください（Web ページの画像は、いったん保存してから）');
});

// ===== コピー =====
async function copyImages() {
  if (board.selected.size === 0) return;
  const { count, system } = await copySelection(board);
  if (system) toast(count > 1 ? `${count} 枚をコピーしました（他のアプリには一番手前の1枚が貼り付けられます）` : 'コピーしました');
  else toast('コピーしました（このブラウザでは、他のアプリへの貼り付けはできません）', 4000);
}

/** 貼り付ける。このアプリでコピーした画像なら、元のファイルのまま並びも保って貼り付ける */
async function pasteFiles(files, at) {
  if (await isOwnCopy(files)) {
    await pasteOwnCopy(board, at);
    return;
  }
  if (files.length) addFiles(files, at);
  else toast('クリップボードに画像がありません');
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
async function pasteFromMenu(at) {
  let files;
  try {
    const items = await navigator.clipboard.read();
    files = [];
    for (const item of items) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (type) {
        const blob = await item.getType(type);
        files.push(new File([blob], '貼り付け画像', { type: blob.type }));
      }
    }
  } catch {
    // クリップボードを読めなくても、このアプリでコピーした画像があればそれを貼り付ける
    if (hasOwnCopy()) return pasteOwnCopy(board, at);
    toast(touch ? 'クリップボードの画像を読み取れませんでした' : 'Ctrl+V で貼り付けてください');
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
  if (!(navigator.canShare && navigator.canShare({ files: [file] }))) {
    download(file);
    return true;
  }
  try {
    await navigator.share({ files: [file] });
    return true;
  } catch (e) {
    if (e.name === 'AbortError') return false;
    if (e.name !== 'NotAllowedError') throw e;
    // 準備に時間がかかると、ブラウザが「ボタンを押した直後ではない」として共有を止めることがある。
    // その場合はもう一度押してもらう
    hideToast();
    if (!(await showDialog('書き出しの準備ができました。', '共有する'))) return false;
    try {
      await navigator.share({ files: [file] });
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
    toast('ボードに画像がありません');
    return;
  }
  let handle = null;
  if (mode === 'drive') {
    if (window.showSaveFilePicker) {
      // 保存先を選ぶ画面で、パソコン版 Google Drive のフォルダ（例：G: ドライブ）を選ぶ
      try {
        handle = await window.showSaveFilePicker({
          suggestedName: exportFileName(),
          types: [{ description: 'ボードファイル', accept: { 'application/json': [FILE_EXT] } }],
        });
      } catch (e) {
        if (e.name === 'AbortError') return;
        console.warn(e);
      }
    }
    if (!handle) {
      toast('このブラウザでは保存先を選べないため、ダウンロードします。ダウンロードしたファイルを Google Drive に入れてください', 6000);
      mode = 'download';
    }
  }

  busy = true;
  toast('書き出しの準備中…', 0);
  try {
    await saveNow();
    const file = await buildBoardFile(meta, { x: board.stage.x(), y: board.stage.y(), scale: board.scale }, board.snapshot(), board.library);
    let ok = true;
    if (handle) {
      const w = await handle.createWritable();
      await w.write(file);
      await w.close();
      toast('保存しました');
    } else if (mode === 'share') {
      ok = await shareFile(file);
      hideToast();
    } else {
      download(file);
      toast('ダウンロードしました');
    }
    if (ok) {
      meta.exportedAt = new Date().toISOString();
      updateButtons();
      saveSoon(0);
    }
  } catch (e) {
    console.error(e);
    toast('書き出せませんでした', 5000);
  } finally {
    busy = false;
  }
}

// ===== 読み込み =====
boardInput.addEventListener('change', () => {
  const f = boardInput.files[0];
  boardInput.value = '';
  if (f) openBoardFile(f);
});

async function openBoardFile(file) {
  if (busy) return;
  if (board.count > 0) {
    const ok = await showDialog(
      `今のボードを「${file.name}」で置き換えます。\n今のボードは消えます。残したい場合は、先に書き出してください。`,
      '読み込む',
    );
    if (!ok) return;
  }
  busy = true;
  toast('読み込み中…', 0);
  try {
    const { meta: m, view, entries } = await parseBoardFile(file);
    board.clear();
    const failed = await placeEntries(board, entries);
    meta = { ...m, exportedAt: m.updatedAt }; // ファイルから開いた直後は、書き出し済みと同じ状態
    if (view) board.setView(view.x, view.y, view.scale);
    else board.fit();
    // 開いた端末の画面サイズが違っても見えるように、画像が画面外なら全体表示にする
    if (board.count && board.isOutOfView(board.allNodes())) board.fit();
    history.reset(board.snapshot());
    await saveFresh();
    updateButtons();
    toast(failed ? `読み込みました（${failed} 枚の画像は開けませんでした）` : '読み込みました');
  } catch (e) {
    console.error(e);
    toast(e.message || '読み込めませんでした', 6000);
  } finally {
    busy = false;
  }
}

// ===== 新規ボード =====
async function newBoard() {
  if (board.count > 0) {
    const ok = await showDialog('今のボードを空にして、新しいボードを始めます。\nこの操作は元に戻せません。残したい場合は、先に書き出してください。', '空にする');
    if (!ok) return;
  }
  board.clear();
  meta = newMeta();
  board.fit();
  history.reset([]);
  await saveFresh();
  updateButtons();
}

// ===== ボタンとメニューの動作 =====
let menuAt = null; // 右クリックした位置（画像の追加先）

function run(act) {
  switch (act) {
    case 'add':
      fileInput.click();
      break;
    case 'copy':
      copyImages();
      break;
    case 'paste':
      pasteFromMenu(menuAt || screenCenter());
      break;
    case 'fit':
      board.fit();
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
    case 'open':
      boardInput.click();
      break;
    case 'export':
      exportBoard(touch ? 'share' : 'download');
      break;
    case 'drive':
      exportBoard('drive');
      break;
    case 'more':
      if (menu.hidden) openMenu();
      else closeMenu();
      break;
  }
}

for (const btn of document.querySelectorAll('.toolbar button, .selbar button')) {
  btn.addEventListener('click', () => run(btn.dataset.act));
}
// ツールバー上の操作がキャンバスに伝わらないようにする
for (const el of document.querySelectorAll('.toolbar, .selbar, .menu')) {
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

// メニュー（PC は右クリックした位置、スマホは画面下から出る）
function openMenu(x, y) {
  menuAt = x === undefined ? null : { x, y };
  for (const b of menu.querySelectorAll('[data-needs-selection]')) b.disabled = board.selected.size === 0;
  updateButtons();
  menu.hidden = false;
  if (touch) return; // 位置は CSS で決める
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
window.addEventListener('resize', () => !touch && closeMenu());

// ===== キーボード（PC） =====
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (!$('dialog').hidden) {
    if (e.key === 'Escape') closeDialog(false);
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
  } else if (ctrl && isKey(e, 'S')) {
    e.preventDefault(); // ブラウザの「ページを保存」を出さない
    exportBoard('download');
  } else if (e.key === 'Escape') {
    closeMenu();
  }
});

const input = setupInput(board, {
  onContextMenu: openMenu,
  onEmptyTap: showPastePop,
});

restore();
