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
 * 複数の画像ファイルを、画面上の点 at を中心に格子状に並べて追加する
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

  // 元の大きさ（1ピクセル＝キャンバスの1単位）で、選んだ順に左上から並べる
  const gap = 20;
  const aspect = board.stage.width() / board.visibleHeight();
  const rows = layoutRows(decoded, gap, aspect);
  const totalW = Math.max(...rows.map((r) => r.width));
  const totalH = rows.reduce((s, r) => s + r.height, 0) + gap * (rows.length - 1);
  const center = board.toWorld(at);
  const nodes = [];
  let y = center.y - totalH / 2;
  for (const row of rows) {
    let x = center.x - totalW / 2;
    for (const d of row.items) {
      nodes.push(
        board.addImage({
          blob: d.file,
          name: d.file.name || t('pastedImage'),
          image: d.image,
          url: d.url,
          width: d.width,
          height: d.height,
          x,
          y: y + (row.height - d.height) / 2, // 行の中で上下中央にそろえる
        }),
      );
      x += d.width + gap;
    }
    y += row.height + gap;
  }
  board.select(nodes.map((n) => n.id()));
  // 画面からはみ出すなら、追加した画像が見えるように表示を合わせる
  if (board.isOutOfView(nodes)) board.fit(nodes);
  board.commit();
  return { added: nodes.length, skipped };
}

/**
 * 画像を何行かに分ける。1行の幅をいくつか試し、並べた全体の縦横比が画面にいちばん近いものを選ぶ
 * （数枚で横に並べても画面に収まりやすいなら、横一列のまま）
 */
function layoutRows(items, gap, aspect) {
  const widest = Math.max(...items.map((d) => d.width));
  const full = items.reduce((s, d) => s + d.width, 0) + gap * (items.length - 1);
  const tries = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const target = widest * Math.pow(full / widest, i / steps);
    const rows = splitRows(items, gap, target);
    const w = Math.max(...rows.map((r) => r.width));
    const h = rows.reduce((s, r) => s + r.height, 0) + gap * (rows.length - 1);
    tries.push({ rows, score: Math.abs(Math.log(w / h / aspect)) });
  }
  // ほぼ同じくらい画面に合うなら、行の少ない（横に並ぶ）ほうを選ぶ
  const min = Math.min(...tries.map((x) => x.score));
  const ok = tries.filter((x) => x.score <= min + 0.1);
  return ok.reduce((a, x) => (x.rows.length < a.rows.length ? x : a)).rows;
}

/** 1行の幅の目安 target を超えたら次の行へ送る */
function splitRows(items, gap, target) {
  const rows = [];
  let row = null;
  for (const d of items) {
    if (!row || (row.items.length > 0 && row.width + gap + d.width > target + 0.5)) {
      row = { items: [], width: 0, height: 0 };
      rows.push(row);
    }
    row.width += (row.items.length ? gap : 0) + d.width;
    row.height = Math.max(row.height, d.height);
    row.items.push(d);
  }
  return rows;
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
