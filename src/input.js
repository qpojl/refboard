// マウス・タッチ・キーボードの操作。PC の操作は PureRef 2.1 の初期設定に合わせている。
//
//  PC  ：左クリックで選択／ドラッグで移動、Shift＋クリックで追加選択、何もない所のドラッグで範囲選択
//        中ボタンドラッグ or Alt＋左ドラッグでキャンバス移動、ホイール or Z＋左ドラッグでズーム
//        Ctrl＋Alt＋左ドラッグ or 選択枠の角で拡大縮小、Ctrl+A／↑↓／Delete
//  スマホ：タップで選択、1本指ドラッグで移動・範囲選択、2本指でキャンバス移動、ピンチでズーム
//        何もない所をダブルタップで「貼り付け」
//  ロック中（PureRef の Lock canvas）：画像は選べず、左ドラッグ・1本指ドラッグでキャンバス移動
//
// 「action」は今行っている操作（pan＝キャンバス移動、zoom、move＝画像移動、scale＝拡大縮小、
// marquee＝範囲選択、pinch＝2本指）を表す。

import { MIN_SCALE, MAX_SCALE } from './board.js';

/** 押されたキーが文字 ch か（キーの位置と文字の両方で判定。Shift で大文字になっても同じ） */
export function isKey(e, ch) {
  return e.code === `Key${ch.toUpperCase()}` || (e.key || '').toLowerCase() === ch.toLowerCase();
}

const DRAG_THRESHOLD = 4; // これ以上動いたらドラッグとみなす（画面上の px）
// スマホ：触れてからこの時間は、画像の移動や範囲選択を始めない（2本目の指が来てピンチになるのを待つ）
const TOUCH_WAIT_MS = 60;
const DOUBLE_TAP_MS = 350; // ダブルタップとみなす間隔
const DOUBLE_TAP_PX = 30; // ダブルタップとみなす距離
const CATCH_UP = 0.35; // 最初にまとめて届いた指の動きに、1コマごとに追いつく割合

/** action.debt（まだ反映していない指の動き）の一部を dx, dy に足して返す */
function payDebt(action, dx, dy) {
  const d = action.debt;
  if (!d) return [dx, dy];
  if (Math.hypot(d.x, d.y) < 0.5) {
    action.debt = null;
    return [dx + d.x, dy + d.y];
  }
  const px = d.x * CATCH_UP;
  const py = d.y * CATCH_UP;
  d.x -= px;
  d.y -= py;
  return [dx + px, dy + py];
}

export function setupInput(board, { onContextMenu, onEmptyTap }) {
  const el = board.container;
  const pointers = new Map(); // 押されている指やマウスボタン：pointerId → 画面上の点
  let action = null;
  let zHeld = false;
  let lastMouse = null; // 貼り付け位置に使う
  let lastTap = null; // 直前に何もない所をタップした時刻と位置（ダブルタップの判定用）
  // ダブルタップした位置。指を離した瞬間ではなく、タップが完了（click）してから貼り付けを呼ぶ。
  // 指を離した瞬間に iPhone の「ペースト」を出すと、iOS のタップの処理が終わっておらず、
  // 何もない所をタップしても「ペースト」が閉じなくなり、操作を一切受け付けなくなるため
  let pendingTap = null;

  // ----- 惰性（スマホ）：指を払って離したら、キャンバスが少し滑ってから止まる -----
  // 指の動き（2本指は中点）を少し覚えておき、離したときの速さで滑らせる。滑っている間も描き直さない（previewView）
  let track = []; // 最近の指の位置：{ t, x, y }
  let glide = false; // 滑っている途中か
  const trackPoint = (p) => {
    const t = performance.now();
    track.push({ t, x: p.x, y: p.y });
    while (track.length > 2 && t - track[0].t > 100) track.shift();
  };
  /** 離したときの指の速さ（px/ms）。最後に動いてから少し止めていたら null */
  const releaseVelocity = () => {
    const now = performance.now();
    const last = track[track.length - 1];
    const first = track[0];
    track = [];
    if (!last || now - last.t > 60 || last.t - first.t < 10) return null;
    const dt = last.t - first.t;
    return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
  };
  /** 速さ v で滑らせる。速さが小さければ何もしないで false を返す */
  function startGlide(v) {
    if (!v || Math.hypot(v.x, v.y) < 0.3) return false;
    // iOS のスクロールと同じ減り方：1ミリ秒ごとに速さが 0.998 倍になる。止まるまでの道のりを先に計算し、
    // 動かすのはブラウザのアニメーションに任せる（1コマずつ JS で描かないので、120Hz の画面ではその速さで動く）
    const DECAY = 0.998;
    const lnK = Math.log(DECAY);
    const speed = Math.hypot(v.x, v.y);
    const duration = Math.min(2500, Math.log(0.02 / speed) / lnK); // 速さが 0.02px/ms になるまで
    const start = board.view();
    const points = [];
    const N = 48;
    for (let i = 0; i <= N; i++) {
      const t = (duration * i) / N;
      const d = (Math.pow(DECAY, t) - 1) / lnK; // t ミリ秒で進む距離（速さ 1 のとき）
      points.push({ x: start.x + v.x * d, y: start.y + v.y * d });
    }
    glide = true;
    board.animatePreview(points, duration, () => {
      glide = false;
      board.endPreview();
      board.changed();
    });
    return true;
  }
  /**
   * 滑っているのを、その場で止める。keepPreview のときは描き直さず、仮の表示のまま続けて指で動かせるようにする
   * （描き直しは元の画質の画像を描くので時間がかかり、その間に指が進んで、触れた瞬間に画面が飛んで見えるため）
   */
  function stopGlide(keepPreview) {
    if (!glide) return;
    glide = false;
    if (keepPreview) board.stopPreviewAnimation();
    else board.endPreview(); // 今見えている位置で止めて描き直す
  }

  const local = (e) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const setCursor = (c) => (el.style.cursor = c);

  // ----- 押したとき -----
  el.addEventListener('pointerdown', (e) => {
    const p = local(e);
    pendingTap = null;
    // 滑っている途中で触れたら止める。ロック中の1本指（キャンバスを動かすだけ）なら描き直さずにそのまま動かす
    stopGlide(board.locked && e.pointerType === 'touch' && pointers.size === 0);
    // 他に触れている指がない（ブラウザが「最初の指」と判断した）のに、前の指の記録が残っている場合は捨てる。
    // iPhone・iPad の「ペースト」の表示中などは、指を離したことがページに届かないことがあり、
    // 記録が残ったままだと、次の1本指が2本目の指（ピンチ）扱いになり、ピンチも3本指扱いで効かなくなる
    if (e.pointerType === 'touch' && e.isPrimary && pointers.size > 0) {
      cancelAction();
      pointers.clear();
    }
    pointers.set(e.pointerId, p);

    // 2本目の指が来たら、それまでの操作を取り消して2本指操作に切り替える
    if (e.pointerType === 'touch' && pointers.size === 2) {
      cancelAction();
      startPinch();
      return;
    }
    if (pointers.size > 1) return;
    if (e.button === 2) return; // 右クリックは contextmenu で扱う

    // 選択枠の角のハンドルは Konva に任せる
    if (board.isOnHandle(p)) {
      action = { type: 'konva' };
      return;
    }

    const ctrl = e.ctrlKey || e.metaKey;

    // キャンバス移動：中ボタン、または Alt＋左ドラッグ
    if (e.button === 1 || (e.button === 0 && e.altKey && !ctrl)) {
      e.preventDefault();
      action = { type: 'pan', last: p };
      setCursor('grabbing');
      return;
    }
    if (e.button !== 0) return;

    // ズーム：Z を押しながら左ドラッグ
    if (zHeld) {
      action = { type: 'zoom', start: p, startScale: board.scale };
      setCursor('zoom-in');
      return;
    }

    // ロック中：左ドラッグ（スマホは1本指）でキャンバス移動だけ
    if (board.locked) {
      action = { type: 'pan', last: p, touch: e.pointerType === 'touch' };
      track = [];
      setCursor('grabbing');
      return;
    }

    const node = board.hitTest(p);

    // 拡大縮小：Ctrl＋Alt＋左ドラッグ
    if (ctrl && e.altKey) {
      if (!node) return;
      if (!board.selected.has(node.id())) board.select([node.id()]);
      action = startScale(p);
      return;
    }

    if (node) {
      const id = node.id();
      if (e.shiftKey) {
        board.toggleSelect(id);
        if (!board.selected.has(id)) return;
      } else if (!board.selected.has(id)) {
        board.select([id]);
      }
      action = {
        type: 'move',
        touch: e.pointerType === 'touch',
        startTime: performance.now(),
        id,
        startScreen: p,
        startWorld: board.toWorld(p),
        moved: false,
        // 複数選択中にクリックだけした場合は、その1枚だけを選び直す
        clickToSingle: !e.shiftKey && board.selected.size > 1,
        origin: board.selectedNodes().map((n) => ({ n, x: n.x(), y: n.y() })),
      };
    } else {
      // 何もない所：選択の解除は、範囲選択が始まったとき（動かしたとき）か、離したときに行う。
      // すぐに解除すると、スマホでピンチを始めた瞬間（1本目の指が触れたとき）に選択枠が一瞬消えてガタつく
      const before = new Set(board.selected);
      action = {
        type: 'marquee',
        clear: !e.shiftKey,
        startTime: performance.now(),
        touch: e.pointerType === 'touch',
        startScreen: p,
        startWorld: board.toWorld(p),
        base: e.shiftKey ? before : new Set(),
        before,
        moved: false,
      };
    }
  });

  // ----- 動かしたとき -----
  window.addEventListener('pointermove', (e) => {
    const p = local(e);
    if (e.pointerType === 'mouse') lastMouse = p;
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, p);
    if (!action) return;

    switch (action.type) {
      case 'pinch': {
        updatePinch();
        const [a, b] = [...pointers.values()];
        if (a && b) trackPoint(midpoint(a, b));
        break;
      }
      case 'pan':
        if (action.touch) {
          // スマホ（ロック中の1本指）：動かしている間は描き直さない
          let dx = p.x - action.last.x;
          let dy = p.y - action.last.y;
          // iPhone は、指が少し動くまで最初の動きをまとめて遅れて渡してくる（5〜20px）。
          // それを一度に動かすと最初の1コマで画面が飛ぶので、少し遅れて追いつくように数コマに分けて動かす
          if (!action.started) {
            action.started = true;
            action.debt = { x: dx, y: dy };
            dx = dy = 0;
          }
          [dx, dy] = payDebt(action, dx, dy);
          const v = board.view();
          board.previewView(v.x + dx, v.y + dy, v.scale);
          trackPoint(p);
        } else {
          board.panBy(p.x - action.last.x, p.y - action.last.y);
        }
        action.last = p;
        break;
      case 'zoom': {
        // 右・上に動かすと拡大、左・下で縮小
        const d = p.x - action.start.x - (p.y - action.start.y);
        board.zoomTo(action.start, action.startScale * Math.exp(d * 0.006));
        break;
      }
      case 'move': {
        if (!action.moved && !dragStarted(p)) return;
        action.moved = true;
        setCursor('move');
        const w = board.toWorld(p);
        const dx = w.x - action.startWorld.x;
        const dy = w.y - action.startWorld.y;
        for (const o of action.origin) o.n.position({ x: o.x + dx, y: o.y + dy });
        board.changed();
        break;
      }
      case 'scale': {
        const w = board.toWorld(p);
        const f = Math.max(0.01, dist(w, action.center) / Math.max(1e-6, action.startDist));
        for (const o of action.origin) {
          o.n.setAttrs({
            x: action.center.x + (o.x - action.center.x) * f,
            y: action.center.y + (o.y - action.center.y) * f,
            width: Math.max(1, o.w * f),
            height: Math.max(1, o.h * f),
          });
        }
        board.changed();
        break;
      }
      case 'marquee': {
        if (!action.moved && !dragStarted(p)) return;
        action.moved = true;
        if (action.clear) {
          action.clear = false;
          board.select([]);
        }
        const w = board.toWorld(p);
        board.showMarquee(action.startWorld, w);
        const ids = new Set(action.base);
        for (const n of board.nodesInRect(action.startWorld, w)) ids.add(n.id());
        board.select(ids);
        break;
      }
    }
  });

  // ----- 離したとき -----
  const onUp = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (action?.type === 'pinch') {
      // 指が1本でも離れたら2本指操作は終わり。残りの指は離されるまで何もしない
      if (pointers.size < 2) {
        action = pointers.size ? { type: 'wait' } : null;
        if (!startGlide(releaseVelocity())) board.endPreview();
      }
      return;
    }
    if (pointers.size > 0) return;
    const done = action;
    action = null;
    setCursor('');
    if (done?.type === 'pan' && done.touch && done.debt) {
      // まだ追いついていない分を反映してから、滑らせる・描き直す
      const v = board.view();
      board.previewView(v.x + done.debt.x, v.y + done.debt.y, v.scale);
    }
    if (done?.type === 'pan' && done.touch && startGlide(releaseVelocity())) {
      // ロック中の1本指で払った：滑り終わるまで描き直さない
    } else if (!glide) board.endPreview();
    if (done?.type === 'move' && !done.moved && done.clickToSingle) board.select([done.id]);
    if (done?.type === 'marquee') board.hideMarquee();
    if (done?.type === 'marquee' && done.clear) board.select([]); // 何もない所をタップ（クリック）した
    // スマホで何もない所をダブルタップしたとき
    if (done?.type === 'marquee' && !done.moved && done.touch) {
      const now = performance.now();
      if (lastTap && now - lastTap.time < DOUBLE_TAP_MS && dist(lastTap.p, done.startScreen) < DOUBLE_TAP_PX) {
        lastTap = null;
        const tap = { p: done.startScreen, time: now };
        pendingTap = tap;
        // 念のため：タップの完了（click）が来ないブラウザでも貼り付けが効くように、少し待ってから呼ぶ
        setTimeout(() => {
          if (pendingTap !== tap) return;
          pendingTap = null;
          onEmptyTap(tap.p);
        }, 500);
      } else {
        lastTap = { time: now, p: done.startScreen };
      }
    }
    // 画像を動かした・大きさを変えたときは操作を確定（元に戻すの記録と自動保存）
    if ((done?.type === 'move' && done.moved) || done?.type === 'scale') board.commit();
    else board.changed();
  };
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  // ダブルタップのタップが完了したら貼り付ける（上の pendingTap の説明を参照）
  el.addEventListener('click', () => {
    const tap = pendingTap;
    pendingTap = null;
    if (tap && performance.now() - tap.time < 1000) onEmptyTap(tap.p);
  });

  // ドラッグが始まったか：少し動かしたら。スマホは触れてから少し待つ（ピンチの1本目の指で画像が動いたり選択が消えたりしないように）
  function dragStarted(p) {
    if (dist(p, action.startScreen) < DRAG_THRESHOLD) return false;
    return !(action.touch && performance.now() - action.startTime < TOUCH_WAIT_MS);
  }

  function cancelAction() {
    board.endPreview();
    if (!action) return;
    if (action.type === 'move') for (const o of action.origin) o.n.position({ x: o.x, y: o.y });
    if (action.type === 'scale') for (const o of action.origin) o.n.setAttrs({ x: o.x, y: o.y, width: o.w, height: o.h });
    if (action.type === 'marquee') {
      board.hideMarquee();
      board.select(action.before);
    }
    if (action.type === 'konva') board.tr.stopTransform();
    action = null;
    setCursor('');
    board.changed();
  }

  // 拡大縮小：選択範囲の中心を基準に、中心からの距離の比で大きさを変える
  function startScale(p) {
    const nodes = board.selectedNodes();
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const n of nodes) {
      x1 = Math.min(x1, n.x());
      y1 = Math.min(y1, n.y());
      x2 = Math.max(x2, n.x() + n.width());
      y2 = Math.max(y2, n.y() + n.height());
    }
    const center = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    setCursor('nwse-resize');
    return {
      type: 'scale',
      center,
      startDist: dist(board.toWorld(p), center),
      origin: nodes.map((n) => ({ n, x: n.x(), y: n.y(), w: n.width(), h: n.height() })),
    };
  }

  // 2本指：中点の動きでキャンバス移動、指の間隔の変化でズーム
  function startPinch() {
    const [a, b] = [...pointers.values()];
    const mid = midpoint(a, b);
    track = [];
    action = { type: 'pinch', startDist: Math.max(1, dist(a, b)), startScale: board.scale, anchor: board.toWorld(mid) };
  }
  function updatePinch() {
    const [a, b] = [...pointers.values()];
    const mid = midpoint(a, b);
    let ratio = dist(a, b) / action.startDist;
    // 1本指の移動と同じく、最初にまとめて届いた動きは一度に反映せず、数コマかけて追いつく
    if (!action.started) {
      action.started = true;
      action.startMid = mid;
      // 最初の動きの分だけ逆にずらしておき（画面は動かない）、そのずれを少しずつ小さくする
      action.fix = { x: action.startMid.x - mid.x, y: action.startMid.y - mid.y, k: 1 / ratio };
    }
    const f = action.fix;
    let scale = action.startScale * ratio * f.k;
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    // 動かしている間は描き直さず、画面を絵として動かす（指を離したら描き直す）
    board.previewView(mid.x + f.x - action.anchor.x * scale, mid.y + f.y - action.anchor.y * scale, scale);
    f.x *= 1 - CATCH_UP;
    f.y *= 1 - CATCH_UP;
    f.k = Math.pow(f.k, 1 - CATCH_UP);
    if (Math.abs(f.x) < 0.5 && Math.abs(f.y) < 0.5 && Math.abs(f.k - 1) < 0.002) action.fix = { x: 0, y: 0, k: 1 };
  }

  // ----- ホイールでズーム（カーソル位置を中心に） -----
  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault(); // ページのスクロールや Ctrl＋ホイールのブラウザズームを止める
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 33;
      else if (e.deltaMode === 2) dy *= el.clientHeight;
      // トラックパッドのピンチは ctrlKey 付きの細かい値で届くので、感度を上げる
      const k = e.ctrlKey ? 0.01 : 0.0015;
      board.zoomAt(local(e), Math.exp(-dy * k));
    },
    { passive: false },
  );
  // 画面のどこでも Ctrl＋ホイールのブラウザズームはさせない
  window.addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), { passive: false });

  // 中ボタンの自動スクロールを止める
  el.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault());
  el.addEventListener('auxclick', (e) => e.button === 1 && e.preventDefault());

  // iPhone の Safari でページ自体がピンチ拡大されるのを止める
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // ----- 右クリック -----
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (e.pointerType === 'touch' || board.touch) return; // スマホの長押しでは出さない
    const p = local(e);
    const node = board.locked ? null : board.hitTest(p);
    if (node && !board.selected.has(node.id())) board.select([node.id()]);
    onContextMenu(e.clientX, e.clientY);
  });

  // ----- キーボード -----
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || document.body.classList.contains("modal")) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'Alt') e.preventDefault(); // Firefox でメニューバーが出るのを防ぐ
    if (isKey(e, 'Z') && !ctrl && !e.altKey) {
      zHeld = true;
      return;
    }
    if (ctrl && isKey(e, 'A')) {
      e.preventDefault();
      board.selectAll();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (board.selected.size) {
        e.preventDefault();
        board.deleteSelected();
      }
    } else if (e.key === 'ArrowUp' && !ctrl) {
      e.preventDefault();
      board.bringToFront();
    } else if (e.key === 'ArrowDown' && !ctrl) {
      e.preventDefault();
      board.sendToBack();
    } else if (e.key === 'Escape') {
      board.select([]);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (isKey(e, 'Z')) zHeld = false;
  });
  window.addEventListener('blur', () => {
    zHeld = false;
    cancelAction();
    pointers.clear();
  });

  return { getLastMouse: () => lastMouse };
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
