// 表示言語（英語・日本語）の切り替え。
// 画面の文字はすべてここの辞書から出す。最初は英語。選んだ言語はブラウザ（localStorage）に覚える。
//
// 使い方：
//   t('toast.saved')                 → 今の言語の文字
//   t('toast.imagesSaved', { n: 3 }) → 文字の中の {n} を 3 に置き換える
//   HTML では data-i18n="キー"（文字）、data-i18n-html="キー"（改行など HTML を含む文字）、
//   data-i18n-aria="キー"（読み上げ用の名前）、data-i18n-title="キー"（マウスを乗せたときの説明）を付けておくと、applyI18n() で入れ替わる

const STORAGE_KEY = 'lang';
export const LANGS = ['en', 'ja'];

const dict = {
  en: {
    appName: 'Reference Board',
    langSwitch: '日本語で表示',

    // 画像がないときの案内
    'empty.pc': 'Drag &amp; drop images, paste with Ctrl+V,<br />or right-click → “Add images…”',
    'empty.touch': 'Tap + below to add images',

    // 右クリックメニュー・「その他」
    'menu.add': 'Add images…',
    'menu.copy': 'Copy',
    'menu.saveImage': 'Save image (original quality)',
    'menu.paste': 'Paste',
    'menu.fit': 'Fit all',
    'menu.lock': 'Lock canvas',
    'menu.unlock': 'Unlock canvas',
    'menu.undo': 'Undo',
    'menu.redo': 'Redo',
    'menu.front': 'Bring to front',
    'menu.back': 'Send to back',
    'menu.delete': 'Delete',
    'menu.new': 'New board',
    'menu.rename': 'Rename…',
    'menu.open': 'Open board file…',
    'menu.export': 'Export',
    'menu.exportDownload': ' (download)',
    'menu.exportShare': ' (share)',
    'menu.driveSave': 'Save to Google Drive',
    'menu.driveOverwrite': 'Save to “{name}”',
    'menu.driveNew': 'Save to Google Drive as new',
    'menu.driveOpen': 'Open from Google Drive…',
    'menu.driveReload': 'Reload from Google Drive',
    'menu.syncOff': 'Auto sync: Off',
    'menu.syncOn': 'Auto sync: On',
    'dialog.reloadDiscard': 'Reload “{name}” from Google Drive?\nChanges on this device that are not saved to Google Drive will be lost.',
    'dialog.syncConflict': '“{name}” on Google Drive was updated on another device, and this device also has changes that are not synced yet.\nWhich one do you want to keep?',
    'sync.useDrive': 'Load Google Drive',
    'sync.useThis': 'Keep this device',
    'toast.reloadLatest': 'Already up to date',
    'toast.reloaded': 'Reloaded from Google Drive',
    'toast.syncOn': 'Auto sync is on: changes are saved to Google Drive automatically',
    'toast.syncOff': 'Auto sync is off',
    'toast.syncPulled': 'Loaded changes from another device',
    'toast.syncLogin': 'To continue auto sync, press Save (Ctrl+S) to sign in to Google',
    'toast.syncMissing': 'The file was not found on Google Drive, so auto sync was turned off',
    'menu.privacy': 'Privacy policy',

    // スマホ：選択時のボタン・ツールバー
    'sel.delete': 'Delete',
    'sel.copy': 'Copy',
    'sel.saveImage': 'Save',
    'sel.front': 'Front',
    'sel.back': 'Back',
    'sel.deselect': 'Deselect',
    'tool.add': 'Add images',
    'tool.fit': 'Fit all',
    'tool.lock': 'Lock',
    'tool.undo': 'Undo',
    'tool.export': 'Export',
    'tool.save': 'Save',
    'tool.more': 'More',
    locked: 'Locked',
    unlockHint: 'Locked. Click to unlock (Ctrl+R)',
    unlockAria: 'Unlock canvas',

    // 確認の画面
    cancel: 'Cancel',
    ok: 'OK',
    share: 'Share',
    load: 'Open',
    overwrite: 'Overwrite',
    save: 'Save',
    change: 'Rename',
    clear: 'Clear',
    'dialog.replace': 'Replace the current board with “{name}”?\nThe current board will be lost. Save it first if you want to keep it.',
    'dialog.newBoard': 'Clear the current board and start a new one?\nThis cannot be undone. Export it first if you want to keep it.',
    'dialog.driveConflict': '“{name}” on Google Drive was updated elsewhere (e.g. on another device).\nSaving this board will overwrite those changes.',
    'dialog.driveSaveNew': 'Save to Google Drive.\nBoard name',
    'dialog.driveSaveMissing': 'The original file was not found on Google Drive, so it will be saved as a new file.\nBoard name',
    'dialog.rename': 'Board name',
    'dialog.renameDrive': 'Board name (the Google Drive file will be renamed too)',
    'dialog.exportReady': 'The export is ready.',
    'dialog.imagesReady': 'The images are ready.',
    'drive.openTitle': 'Open from Google Drive',
    'drive.openTitleAccount': 'Open from Google Drive ({account})',
    'drive.current': ' (current board)',

    // お知らせ
    'toast.lockOn': 'Canvas locked (you can only pan and zoom)',
    'toast.lockOff': 'Canvas unlocked',
    'toast.lockedTouch': 'The canvas is locked. Tap the lock button below to unlock',
    'toast.lockedPc': 'The canvas is locked (Ctrl+R to unlock)',
    'toast.saveFailed': 'Could not save in the browser ({why}). Please export the board',
    'toast.quota': 'not enough storage',
    'toast.cause': 'reason: {name}',
    'toast.unknown': 'unknown',
    'toast.restoreFailed': 'Could not read the saved board from the browser',
    'toast.imagesNotRestored': 'Could not restore {n} image(s)',
    'toast.chooseImages': 'Please choose JPEG, PNG, WebP or GIF images',
    'toast.skipped': '{n} file(s) could not be added',
    'toast.dropImages': 'Please drop image files (save images from web pages first)',
    'toast.copiedMany': 'Copied {n} images (other apps get the frontmost one)',
    'toast.copied': 'Copied',
    'toast.copiedInternal': 'Copied (this browser cannot paste into other apps)',
    'toast.noClipboardImage': 'No image on the clipboard',
    'toast.clipboardReadFailed': 'Could not read the image on the clipboard',
    'toast.useCtrlV': 'Please paste with Ctrl+V',
    'toast.noImages': 'The board has no images',
    'toast.pickerUnsupported': 'This browser cannot choose where to save, so the file will be downloaded. Please move it into Google Drive',
    'toast.exporting': 'Preparing the export…',
    'toast.saved': 'Saved',
    'toast.downloaded': 'Downloaded',
    'toast.exportFailed': 'Could not export',
    'toast.imageSaveFailed': 'Could not save the images',
    'toast.imagesSaved': 'Saved {n} images (original quality)',
    'toast.imageSaved': 'Saved the image (original quality)',
    'toast.loading': 'Opening…',
    'toast.loadedPartial': 'Opened ({n} image(s) could not be read)',
    'toast.loaded': 'Opened',
    'toast.loadFailed': 'Could not open the file',
    'toast.loginFailed': 'Could not sign in to Google',
    'toast.driveSaving': 'Saving to Google Drive…',
    'toast.driveOverwritten': 'Saved',
    'toast.driveSaved': 'Saved to Google Drive as “{name}”',
    'toast.driveSavedAccount': 'Saved to Google Drive ({account}) as “{name}”',
    'toast.driveSaveFailed': 'Could not save to Google Drive',
    'toast.driveChecking': 'Checking Google Drive…',
    'toast.driveOpenFailed': 'Could not open Google Drive',
    'toast.driveEmpty': 'No boards saved by this app on Google Drive',
    'toast.driveEmptyAccount': 'No boards saved by this app on the Google Drive of {account}',
    'toast.renamed': 'Renamed',
    'toast.renameDriveFailed': 'Renamed, but the Google Drive file could not be renamed',

    // ファイル名
    pastedImage: 'pasted image',
    image: 'image',
    boardFile: 'Board file',

    // ボードファイル・Google Drive のエラー
    'err.notBoard': 'This does not look like a board file',
    'err.newerVersion': 'This file was made with a newer version of the app. Reload the page and try again',
    'err.gisLoad': 'Could not load the Google sign-in component',
    'err.notReady': 'Google is still getting ready. Please wait a moment and try again',
    'err.login': 'Could not sign in to Google',
    'err.loginPopup': 'Could not open the Google sign-in window',
    'err.expired': 'The Google sign-in expired. Please try again',
    'err.notFound': 'The file was not found on Google Drive',
    'err.http': 'Google Drive request failed ({status})',
    'err.uploadPrepare': 'Could not prepare the upload to Google Drive',
    'err.upload': 'Could not upload to Google Drive ({status})',
  },

  ja: {
    appName: 'リファレンスボード',
    langSwitch: 'Show in English',

    'empty.pc': '画像をドラッグ＆ドロップ、Ctrl+V で貼り付け、<br />または右クリック →「画像を追加…」',
    'empty.touch': '下の「＋」から画像を選んでください',

    'menu.add': '画像を追加…',
    'menu.copy': 'コピー',
    'menu.saveImage': '画像を保存（元の画質）',
    'menu.paste': '貼り付け',
    'menu.fit': '全体を表示',
    'menu.lock': 'キャンバスをロック',
    'menu.unlock': 'ロックを解除',
    'menu.undo': '元に戻す',
    'menu.redo': 'やり直し',
    'menu.front': '手前に送る',
    'menu.back': '奥に送る',
    'menu.delete': '削除',
    'menu.new': '新規ボード',
    'menu.rename': '名前を変更…',
    'menu.open': 'ボードを読み込む…',
    'menu.export': '書き出す',
    'menu.exportDownload': '（ダウンロード）',
    'menu.exportShare': '（共有）',
    'menu.driveSave': 'Google Drive に保存',
    'menu.driveOverwrite': '上書き保存（{name}）',
    'menu.driveNew': 'Google Drive に新しく保存',
    'menu.driveOpen': 'Google Drive から開く…',
    'menu.driveReload': 'Google Drive から再読み込み',
    'menu.syncOff': '自動同期：オフ',
    'menu.syncOn': '自動同期：オン',
    'dialog.reloadDiscard': 'Google Drive の「{name}」を読み込み直しますか？\nこの端末で Google Drive に保存していない変更は消えます。',
    'dialog.syncConflict': 'Google Drive の「{name}」が、ほかの端末で更新されました。この端末にも、まだ同期していない変更があります。\nどちらを残しますか？',
    'sync.useDrive': 'Drive の内容を読み込む',
    'sync.useThis': 'この端末の内容で上書き',
    'toast.reloadLatest': '最新の状態です',
    'toast.reloaded': 'Google Drive から読み込み直しました',
    'toast.syncOn': '自動同期をオンにしました。変更は自動で Google Drive に保存されます',
    'toast.syncOff': '自動同期をオフにしました',
    'toast.syncPulled': 'ほかの端末の変更を読み込みました',
    'toast.syncLogin': '自動同期を続けるには、保存（Ctrl+S・保存ボタン）を押して Google にログインしてください',
    'toast.syncMissing': 'Google Drive にファイルが見つからないため、自動同期をオフにしました',
    'menu.privacy': 'プライバシーポリシー',

    'sel.delete': '削除',
    'sel.copy': 'コピー',
    'sel.saveImage': '画像保存',
    'sel.front': '手前へ',
    'sel.back': '奥へ',
    'sel.deselect': '選択を解除',
    'tool.add': '追加',
    'tool.fit': '全体を表示',
    'tool.lock': 'ロック',
    'tool.undo': '元に戻す',
    'tool.export': '書き出し',
    'tool.save': '保存',
    'tool.more': 'その他',
    locked: 'ロック中',
    unlockHint: 'ロック中。クリックで解除（Ctrl+R）',
    unlockAria: 'ロックを解除',

    cancel: 'やめる',
    ok: 'OK',
    share: '共有する',
    load: '読み込む',
    overwrite: '上書きする',
    save: '保存',
    change: '変更',
    clear: '空にする',
    'dialog.replace': '今のボードを「{name}」で置き換えます。\n今のボードは消えます。残したい場合は、先に保存してください。',
    'dialog.newBoard': '今のボードを空にして、新しいボードを始めます。\nこの操作は元に戻せません。残したい場合は、先に書き出してください。',
    'dialog.driveConflict': 'Google Drive の「{name}」は、ほかの端末などで更新されています。\nこのボードで上書きすると、そちらの変更は消えます。',
    'dialog.driveSaveNew': 'Google Drive に保存します。\nボードの名前',
    'dialog.driveSaveMissing': 'Google Drive に元のファイルが見つからないため、新しく保存します。\nボードの名前',
    'dialog.rename': 'ボードの名前',
    'dialog.renameDrive': 'ボードの名前（Google Drive のファイル名も変わります）',
    'dialog.exportReady': '書き出しの準備ができました。',
    'dialog.imagesReady': '画像の準備ができました。',
    'drive.openTitle': 'Google Drive から開く',
    'drive.openTitleAccount': 'Google Drive から開く（{account}）',
    'drive.current': '（今のボード）',

    'toast.lockOn': 'ロックしました（キャンバスの移動とズームだけできます）',
    'toast.lockOff': 'ロックを解除しました',
    'toast.lockedTouch': 'ロック中です。下の鍵のボタンで解除できます',
    'toast.lockedPc': 'ロック中です（Ctrl+R で解除）',
    'toast.saveFailed': 'ブラウザ内に保存できませんでした（{why}）。「書き出し」で保存してください',
    'toast.quota': '空き容量が足りません',
    'toast.cause': '原因：{name}',
    'toast.unknown': '不明',
    'toast.restoreFailed': 'ブラウザ内の保存を読み込めませんでした',
    'toast.imagesNotRestored': '{n} 枚の画像を復元できませんでした',
    'toast.chooseImages': 'JPEG・PNG・WebP・GIF の画像を選んでください',
    'toast.skipped': '{n} 件のファイルは追加できませんでした',
    'toast.dropImages': '画像ファイルをドロップしてください（Web ページの画像は、いったん保存してから）',
    'toast.copiedMany': '{n} 枚をコピーしました（他のアプリには一番手前の1枚が貼り付けられます）',
    'toast.copied': 'コピーしました',
    'toast.copiedInternal': 'コピーしました（このブラウザでは、他のアプリへの貼り付けはできません）',
    'toast.noClipboardImage': 'クリップボードに画像がありません',
    'toast.clipboardReadFailed': 'クリップボードの画像を読み取れませんでした',
    'toast.useCtrlV': 'Ctrl+V で貼り付けてください',
    'toast.noImages': 'ボードに画像がありません',
    'toast.pickerUnsupported': 'このブラウザでは保存先を選べないため、ダウンロードします。ダウンロードしたファイルを Google Drive に入れてください',
    'toast.exporting': '書き出しの準備中…',
    'toast.saved': '保存しました',
    'toast.downloaded': 'ダウンロードしました',
    'toast.exportFailed': '書き出せませんでした',
    'toast.imageSaveFailed': '画像を保存できませんでした',
    'toast.imagesSaved': '{n} 枚の画像を保存しました（元の画質のまま）',
    'toast.imageSaved': '画像を保存しました（元の画質のまま）',
    'toast.loading': '読み込み中…',
    'toast.loadedPartial': '読み込みました（{n} 枚の画像は開けませんでした）',
    'toast.loaded': '読み込みました',
    'toast.loadFailed': '読み込めませんでした',
    'toast.loginFailed': 'Google にログインできませんでした',
    'toast.driveSaving': 'Google Drive に保存中…',
    'toast.driveOverwritten': '上書き保存しました',
    'toast.driveSaved': 'Google Drive に「{name}」として保存しました',
    'toast.driveSavedAccount': 'Google Drive（{account}）に「{name}」として保存しました',
    'toast.driveSaveFailed': 'Google Drive に保存できませんでした',
    'toast.driveChecking': 'Google Drive を確認中…',
    'toast.driveOpenFailed': 'Google Drive を開けませんでした',
    'toast.driveEmpty': 'Google Drive に、このアプリで保存したボードがありません',
    'toast.driveEmptyAccount': '{account} の Google Drive に、このアプリで保存したボードがありません',
    'toast.renamed': '名前を変更しました',
    'toast.renameDriveFailed': '名前は変わりましたが、Google Drive のファイル名は変えられませんでした',

    pastedImage: '貼り付け画像',
    image: '画像',
    boardFile: 'ボードファイル',

    'err.notBoard': 'ボードファイルではないようです',
    'err.newerVersion': '新しい版のアプリで作られたファイルです。ページを再読み込みしてから開いてください',
    'err.gisLoad': 'Google のログイン部品を読み込めませんでした',
    'err.notReady': 'Google の準備中です。少し待ってから、もう一度押してください',
    'err.login': 'Google にログインできませんでした',
    'err.loginPopup': 'Google のログイン画面を開けませんでした',
    'err.expired': 'Google のログインの期限が切れました。もう一度押してください',
    'err.notFound': 'Google Drive にファイルが見つかりません',
    'err.http': 'Google Drive とのやり取りに失敗しました（{status}）',
    'err.uploadPrepare': 'Google Drive への送り先を用意できませんでした',
    'err.upload': 'Google Drive に送れませんでした（{status}）',
  },
};

function savedLang() {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return LANGS.includes(v) ? v : 'en';
  } catch {
    return 'en';
  }
}

/** 今の表示言語（'en' か 'ja'）。最初は英語 */
export let lang = savedLang();

/** 辞書の文字を出す。{名前} は vars の値に置き換える */
export function t(key, vars) {
  let s = dict[lang][key] ?? dict.ja[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

/** 日付の表示に使う地域の設定 */
export function locale() {
  return lang === 'ja' ? 'ja-JP' : 'en-US';
}

/** 画面の文字（data-i18n などを付けた部分）を今の言語にする */
export function applyI18n(root = document) {
  document.documentElement.lang = lang;
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
}

/** 言語を切り替えて覚える */
export function setLang(next) {
  if (!LANGS.includes(next)) return;
  lang = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // 覚えられなくても、今回の表示は切り替える
  }
  applyI18n();
}
