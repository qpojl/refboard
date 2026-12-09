// Google Drive への保存・上書き・読み込み。
//
// ・利用者自身の Google Drive に保存する（運用コスト0円）。サーバーは使わず、ブラウザから直接 Google とやり取りする
// ・権限は「drive.file」だけ：このアプリで作った（または開いた）ファイルにしか触れない。Drive のほかのファイルは見えない
// ・ログインには Google の公式の仕組み（Google Identity Services）を使う。パスワードはこのアプリには一切渡らない

// Google Cloud で作った「OAuth クライアント ID」。公開しても問題ない値（パスワードではない）
import { t } from './i18n.js';

const CLIENT_ID = '782019342789-mr6886im6q6vpe36jc3nf70tl0d8uu2t.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FIELDS = 'id,name,modifiedTime,size';

let token = null;
let tokenExpires = 0;
let tokenClient = null;
let pendingReject = null; // 返事を待っているログインの取り消し（画面を閉じても返事が来ないことがあるため）
let currentAccount = ''; // 今の合鍵の Google アカウント（メールアドレス）
let gisPromise = null;

/** Drive の設定（クライアント ID）が済んでいるか */
export function driveConfigured() {
  return !!CLIENT_ID;
}

/** Google のログイン用の部品を読み込んでおく（ボタンを押した瞬間にログイン画面を出せるように、起動時に呼ぶ） */
export function preloadDrive() {
  if (!driveConfigured() || gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    s.onerror = () => {
      gisPromise = null;
      reject(new Error(t('err.gisLoad')));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

/**
 * 使える合鍵（アクセストークン）を用意する。必要なら Google のログイン画面を出す。
 * ログイン画面はボタンを押した直後でないと出せないため、クリックやキー操作の処理の「最初」に呼ぶこと
 * @param {object} [opt]
 * @param {boolean} [opt.selectAccount] Google アカウントを選ぶ画面を必ず出す（新しく保存する・開くとき）
 * @param {string} [opt.account] このアカウント（メールアドレス）で使う（上書き保存のとき）
 * @returns {Promise<string>} 使っているアカウントのメールアドレス（分からなければ空）
 */
export function getToken({ selectAccount = false, account = '' } = {}) {
  const valid = token && Date.now() < tokenExpires - 60_000;
  if (valid && !selectAccount && (!account || !currentAccount || account === currentAccount)) {
    return Promise.resolve(currentAccount);
  }
  return new Promise((resolve, reject) => {
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      preloadDrive();
      reject(new DriveError('not-ready', t('err.notReady')));
      return;
    }
    if (!tokenClient) tokenClient = oauth2.initTokenClient({ client_id: CLIENT_ID, scope: SCOPE, callback: () => {} });
    // 前のログインの返事を待っていたら、それは捨てて新しくやり直す。
    // Google の画面を閉じたときなどに返事が来ないままになり、ボタンが効かなくなるのを防ぐ
    pendingReject?.(new DriveError('cancel', ''));
    pendingReject = reject;
    const done = () => {
      if (pendingReject === reject) pendingReject = null;
    };
    tokenClient.callback = async (res) => {
      done();
      if (res.error) {
        reject(new DriveError('auth', t('err.login')));
        return;
      }
      token = res.access_token;
      tokenExpires = Date.now() + Number(res.expires_in || 3600) * 1000;
      currentAccount = await fetchAccount();
      resolve(currentAccount);
    };
    tokenClient.error_callback = (err) => {
      done();
      // 画面を閉じただけなら、お知らせは出さない
      reject(err?.type === 'popup_closed' ? new DriveError('cancel', '') : new DriveError('auth', t('err.loginPopup')));
    };
    // select_account：アカウントを選ぶ画面を出す。login_hint：そのアカウントを自動で選ぶ
    tokenClient.requestAccessToken(selectAccount ? { prompt: 'select_account' } : { prompt: '', login_hint: account || undefined });
  });
}

/** ログインし直さずに使える合鍵があるか（自動同期は、ボタンを押していないときに動くので、ログイン画面を出せない） */
export function hasToken(account = '') {
  return !!token && Date.now() < tokenExpires - 60_000 && (!account || !currentAccount || account === currentAccount);
}

/** 今の合鍵がどの Google アカウントのものか（メールアドレス） */
async function fetchAccount() {
  try {
    const res = await fetch(`${API}/about?fields=user(emailAddress)`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return '';
    return (await res.json()).user?.emailAddress || '';
  } catch {
    return '';
  }
}

export class DriveError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function api(url, options = {}) {
  const res = await fetch(url, { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) } });
  if (res.status === 401) {
    token = null; // 合鍵の期限切れ。次に押したときに取り直す
    throw new DriveError('auth', t('err.expired'));
  }
  if (res.status === 404) throw new DriveError('not-found', t('err.notFound'));
  if (!res.ok) throw new DriveError('http', t('err.http', { status: res.status }));
  return res;
}

/** このアプリで作ったボードファイルの一覧（新しい順） */
export async function listBoards() {
  const q = encodeURIComponent("appProperties has { key='refboard' and value='1' } and trashed=false");
  const res = await api(`${API}/files?q=${q}&orderBy=modifiedTime desc&pageSize=100&fields=files(${FIELDS})`);
  return (await res.json()).files || [];
}

/** ファイルの情報（消されていたら null） */
export async function getFileInfo(id) {
  try {
    const res = await api(`${API}/files/${id}?fields=${FIELDS},trashed`);
    const info = await res.json();
    return info.trashed ? null : info;
  } catch (e) {
    if (e.code === 'not-found') return null;
    throw e;
  }
}

/** ファイルの名前を変える */
export async function renameFile(id, name) {
  const res = await api(`${API}/files/${id}?fields=${FIELDS}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name }),
  });
  return res.json();
}

/** ファイルの中身を読み込む */
export async function downloadFile(id, name) {
  const res = await api(`${API}/files/${id}?alt=media`);
  const blob = await res.blob();
  return new File([blob], name || 'board.json', { type: 'application/json' });
}

/**
 * ボードファイルを保存する。id があればそのファイルを上書き、なければ新しく作る
 * @returns {Promise<{id:string, name:string, modifiedTime:string}>}
 */
export async function uploadBoard(file, { id, name }) {
  // 大きなファイルでも確実に送れる「再開可能アップロード」を使う：
  // ① 送り先を予約する → ② 予約した送り先に中身を送る
  // 上書きのときは名前を送らない（Drive 側で名前を変えていても、そのままにする）
  const metadata = id ? {} : { name, mimeType: 'application/json', appProperties: { refboard: '1' } };
  const url = id ? `${UPLOAD}/files/${id}?uploadType=resumable&fields=${FIELDS}` : `${UPLOAD}/files?uploadType=resumable&fields=${FIELDS}`;
  const init = await api(url, {
    method: id ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  const location = init.headers.get('Location');
  if (!location) throw new DriveError('http', t('err.uploadPrepare'));
  const res = await fetch(location, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: file });
  if (!res.ok) throw new DriveError('http', t('err.upload', { status: res.status }));
  return res.json();
}
