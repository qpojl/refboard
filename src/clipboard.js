// 画像のコピー（Ctrl+C／スマホの「コピー」ボタン）。
//
// ・パソコンやスマホのクリップボードには、一番手前の1枚を PNG で入れる（他のアプリにも貼り付けられる）。
//   ブラウザが画像として受け付けるのは PNG だけなので、JPEG などは PNG に変換して入れる（PNG は画質が落ちない形式）。
// ・同時に、選んでいた画像すべての「元のファイル・大きさ・並び」をアプリの中に覚えておく。
//   このアプリに貼り付けたときは、クリップボードの PNG ではなく、覚えておいた元のファイルを使う（画質を守るため）。
import { placeEntries } from './images.js';

/** アプリの中に覚えておくコピー内容 */
let internal = null; // { entries:[{blob,name,width,height,dx,dy}], key:{width,height}, systemOk:boolean }

/** 表示用の画像を PNG にする（元が PNG ならそのまま） */
function toPng(item) {
  if (item.blob.type === 'image/png') return Promise.resolve(item.blob);
  const img = item.image;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(img, 0, 0);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG に変換できませんでした'))), 'image/png'));
}

/**
 * 選択中の画像をコピーする。キー操作やボタンを押したその場で呼ぶこと（Safari はそうしないと書き込めない）
 * @returns {Promise<{count:number, system:boolean}>} system はパソコン側のクリップボードに入れられたか
 */
export async function copySelection(board) {
  const nodes = board.selectedNodes();
  if (nodes.length === 0) return { count: 0, system: false };

  // 並びを保つため、選択範囲の中心からのずれを覚える
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const n of nodes) {
    x1 = Math.min(x1, n.x());
    y1 = Math.min(y1, n.y());
    x2 = Math.max(x2, n.x() + n.width());
    y2 = Math.max(y2, n.y() + n.height());
  }
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const entries = nodes.map((n) => {
    const item = board.library.get(n.id());
    return { blob: item.blob, name: item.name, width: n.width(), height: n.height(), dx: n.x() - cx, dy: n.y() - cy };
  });

  // クリップボードに入れるのは一番手前の1枚
  const top = board.library.get(nodes[nodes.length - 1].id());
  const img = top.image;
  internal = {
    stayed: true, // コピーしてから、ほかのアプリに切り替えていないか
    entries,
    key: { width: img.naturalWidth || img.width, height: img.naturalHeight || img.height },
    systemOk: false,
  };

  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('unsupported');
    // PNG ができあがるのを待たずに書き込みを始める（Safari 対策）
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(top) })]);
    internal.systemOk = true;
  } catch (e) {
    console.warn('クリップボードに書き込めませんでした', e);
  }
  return { count: nodes.length, system: internal.systemOk };
}

/**
 * 貼り付けられた画像が、このアプリでコピーしたものか調べる。
 * クリップボードの画像の大きさが、コピーした一番手前の画像と同じなら「このアプリのコピー」とみなす
 */
export async function isOwnCopy(files) {
  if (!internal) return false;
  if (files.length === 0) return !internal.systemOk; // クリップボードに入れられなかったときは、アプリ内の分を使う
  if (files.length !== 1 || files[0].type !== 'image/png') return false;
  try {
    const bmp = await createImageBitmap(files[0]);
    const same = bmp.width === internal.key.width && bmp.height === internal.key.height;
    bmp.close?.();
    return same;
  } catch {
    return false;
  }
}

/** アプリ内に覚えておいた画像を、画面上の点 at を中心に貼り付ける */
export async function pasteOwnCopy(board, at) {
  if (!internal) return 0;
  const before = new Set(board.allNodes().map((n) => n.id()));
  const c = board.toWorld(at);
  await placeEntries(
    board,
    internal.entries.map((e) => ({ blob: e.blob, name: e.name, x: c.x + e.dx, y: c.y + e.dy, width: e.width, height: e.height })),
  );
  const added = board.allNodes().filter((n) => !before.has(n.id()));
  board.select(added.map((n) => n.id()));
  board.commit();
  return added.length;
}

export function hasOwnCopy() {
  return !!internal;
}

/**
 * このアプリでコピーしてから、ほかのアプリに切り替えていないか。
 * 切り替えていなければ、クリップボードの中身はこのアプリでコピーした画像のはずなので、
 * クリップボードを読まずに（iPhone の「ペースト」の確認を出さずに）貼り付けられる
 */
export function ownCopyIsCurrent() {
  return !!internal?.stayed;
}
const leftApp = () => {
  if (internal) internal.stayed = false;
};
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && leftApp());
// iPad の Split View・Slide Over などでは、ほかのアプリを使ってもこのページは隠れない（visibilitychange が来ない）。
// そのままだと、ほかのアプリでコピーした画像ではなく、前にこのアプリでコピーした画像を確認なしで貼ってしまった。
// ほかのアプリに触れるとこのページはフォーカスを失う（blur）ので、それでも切り替えたとみなす
window.addEventListener('blur', leftApp);
