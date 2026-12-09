// ボードファイル（書き出し・読み込み）。
// 中身は JSON。画像は元ファイルのまま Base64（文字列にする方式）に変えて中に入れるので、画質は変わらない。
//
// {
//   "format": "refboard", "version": 1,
//   "name": "...", "createdAt": "...", "updatedAt": "...",
//   "view": { "x": 0, "y": 0, "scale": 1 },
//   "images": [ { "id", "name", "type", "x", "y", "width", "height", "z", "data" }, ... ]
// }

import { t } from './i18n.js';

export const FORMAT = 'refboard';
export const FORMAT_VERSION = 1;
export const FILE_EXT = '.json'; // 拡張子は未決。決まったらここを変える
export const DEFAULT_NAME = '無題のボード';

/** ボードの名前から、ファイル名を作る。名前を付けていなければ日付入りの名前 */
export function boardFileName(meta) {
  const name = (meta?.name || '').trim();
  if (!name || name === DEFAULT_NAME) return exportFileName();
  // ファイル名に使えない文字は「_」にする
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') + FILE_EXT;
}

/** Blob → Base64 文字列 */
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',', 2)[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Base64 文字列 → Blob */
async function base64ToBlob(data, type) {
  const res = await fetch(`data:${type};base64,${data}`);
  return res.blob();
}

/** 書き出すときのファイル名（例：refboard_2026-12-09_1530.json） */
export function exportFileName(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `refboard_${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}${FILE_EXT}`;
}

/**
 * ボードを1つのファイルにまとめる
 * @param {object} meta { name, createdAt, updatedAt }
 * @param {object} view { x, y, scale }
 * @param {Array} snap board.snapshot()
 * @param {Map} library board.library
 */
export async function buildBoardFile(meta, view, snap, library) {
  const head = {
    format: FORMAT,
    version: FORMAT_VERSION,
    name: meta.name,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    view,
  };
  // 画像が大きいとき1本の巨大な文字列を作るとメモリが足りなくなるので、部品に分けて Blob にする
  const parts = [JSON.stringify(head).slice(0, -1), ',"images":['];
  for (let i = 0; i < snap.length; i++) {
    const s = snap[i];
    const item = library.get(s.id);
    const info = {
      id: s.id,
      name: item.name,
      type: item.blob.type,
      x: s.x,
      y: s.y,
      width: s.width,
      height: s.height,
      z: i,
    };
    const data = await blobToBase64(item.blob);
    parts.push(i ? ',' : '', JSON.stringify(info).slice(0, -1), ',"data":"', data, '"}');
  }
  parts.push(']}');
  return new File(parts, boardFileName(meta), { type: 'application/json' });
}

/**
 * ボードファイルを読み込む
 * @returns {Promise<{meta:object, view:object, entries:Array}>} entries は奥から手前の順
 */
export async function parseBoardFile(file) {
  let json;
  try {
    json = JSON.parse(await file.text());
  } catch {
    throw new Error(t('err.notBoard'));
  }
  if (!json || json.format !== FORMAT || !Array.isArray(json.images)) throw new Error(t('err.notBoard'));
  if (json.version > FORMAT_VERSION) throw new Error(t('err.newerVersion'));

  const images = [...json.images].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
  const entries = [];
  for (const im of images) {
    if (typeof im.data !== 'string' || typeof im.type !== 'string') continue;
    const blob = await base64ToBlob(im.data, im.type);
    entries.push({
      id: String(im.id),
      name: im.name || '',
      blob: new File([blob], im.name || 'image', { type: im.type }),
      x: Number(im.x) || 0,
      y: Number(im.y) || 0,
      width: Number(im.width) || 1,
      height: Number(im.height) || 1,
    });
  }
  const now = new Date().toISOString();
  return {
    meta: { name: json.name || DEFAULT_NAME, createdAt: json.createdAt || now, updatedAt: json.updatedAt || now },
    view: json.view && Number.isFinite(json.view.scale) ? json.view : null,
    entries,
  };
}
