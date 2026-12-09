// 画像ファイルを読み込んでボードに置く。
// 画質を守るため、元のファイル（Blob）はそのまま持ち、縮小や再圧縮はしない。

import { t } from './i18n.js';

export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** 画像ファイルを表示できる形にする */
export async function decode(file) {
  if (file.type === 'image/gif') {
    // GIF は最初のコマだけを静止画として表示する（元ファイルはそのまま保存）
    const bitmap = await createImageBitmap(file);
    return { image: bitmap, width: bitmap.width, height: bitmap.height };
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  return { image: img, url, width: img.naturalWidth, height: img.naturalHeight };
}

/**
 * 複数の画像ファイルを、画面上の点 at を中心に横一列に並べて追加する
 * @returns {Promise<{added:number, skipped:number}>}
 */
export async function addImageFiles(board, files, at) {
  const list = [...files].filter((f) => ACCEPTED_TYPES.includes(f.type));
  let skipped = files.length - list.length;
  const decoded = [];
  for (const file of list) {
    try {
      decoded.push({ file, ...(await decode(file)) });
    } catch (e) {
      console.warn('画像を読み込めませんでした', file.name, e);
      skipped++;
    }
  }
  if (decoded.length === 0) return { added: 0, skipped };

  // 元の大きさ（1ピクセル＝キャンバスの1単位）で並べる
  const gap = 20;
  const totalW = decoded.reduce((s, d) => s + d.width, 0) + gap * (decoded.length - 1);
  const center = board.toWorld(at);
  let x = center.x - totalW / 2;
  const nodes = [];
  for (const d of decoded) {
    nodes.push(
      board.addImage({
        blob: d.file,
        name: d.file.name || t('pastedImage'),
        image: d.image,
        url: d.url,
        width: d.width,
        height: d.height,
        x,
        y: center.y - d.height / 2,
      }),
    );
    x += d.width + gap;
  }
  board.select(nodes.map((n) => n.id()));
  // 画面からはみ出すなら、追加した画像が見えるように表示を合わせる
  if (board.isOutOfView(nodes)) board.fit(nodes);
  board.commit();
  return { added: nodes.length, skipped };
}

/**
 * 保存しておいた画像（ID・位置・大きさ・元ファイル）をボードに並べ直す（復元・読み込みのとき）
 * entries は奥から手前の順。読めなかった画像は飛ばして、その数を返す
 */
export async function placeEntries(board, entries) {
  const decoded = await Promise.all(
    entries.map(async (e) => {
      try {
        return { e, d: await decode(e.blob) };
      } catch (err) {
        console.warn('画像を復元できませんでした', e.name, err);
        return null;
      }
    }),
  );
  let failed = 0;
  for (const r of decoded) {
    if (!r) {
      failed++;
      continue;
    }
    const { e, d } = r;
    board.addImage({ id: e.id, blob: e.blob, name: e.name, image: d.image, url: d.url, x: e.x, y: e.y, width: e.width, height: e.height });
  }
  return failed;
}
