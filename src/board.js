// ボード本体：Konva のキャンバス、画像の一覧、選択、表示位置とズームを受け持つ。
// 画面の操作（マウスやタッチ）は input.js、ボタンやメニューは main.js が担当する。
import Konva from 'konva';

// ?css=1 で開くと、指で動かしている間は以前の方式（描き直さず、画面の絵を拡大縮小するだけ）にする（比べる用）
const CSS_PREVIEW = new URLSearchParams(location.search).has('css');

export const MIN_SCALE = 0.01; // 1%
export const MAX_SCALE = 64; // 6400%
const ACCENT = '#7b7bff';

// 識別子を作る（http で開いたスマホでは crypto.randomUUID が使えないので予備あり）
function newId() {
  if (window.crypto?.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

export class Board {
  constructor(container, { touch }) {
    this.container = container;
    this.touch = touch;
    this.locked = false; // ロック中か（setLocked で切り替える）
    // 全体表示のときに空けておく画面端の余白（スマホはツールバーの分を空ける）
    this.insets = touch ? { top: 16, right: 16, bottom: 110, left: 16 } : { top: 40, right: 40, bottom: 40, left: 40 };

    this.stage = new Konva.Stage({
      container,
      width: container.clientWidth,
      height: container.clientHeight,
    });
    // 指で動かすときは、この要素を CSS の transform で動かす（previewView）。
    // 動かし始めるたびに「別の層として扱う」準備をすると、ドラッグの最初の1コマが引っかかるので、最初から準備しておく
    this.stage.content.style.transformOrigin = '0 0';
    this.stage.content.style.willChange = 'transform';

    // 画像を置く層。当たり判定は自前で計算するので Konva の判定は切って軽くする
    this.imageLayer = new Konva.Layer({ listening: false });
    // 選択枠や範囲選択の四角を置く層
    this.uiLayer = new Konva.Layer();
    this.stage.add(this.imageLayer, this.uiLayer);

    // 複数選んだときの1枚ずつの枠。画像の上の層に、全体の枠と同じ 1px で描く
    // （画像そのものに枠を付けると、Konva は枠を描いてから画像を重ねるので、枠の内側半分が隠れて細く見えた）
    this.outlines = new Konva.Shape({
      listening: false,
      sceneFunc: (ctx) => {
        if (this.selected.size < 2) return;
        ctx.beginPath();
        for (const n of this.selectedNodes()) ctx.rect(n.x(), n.y(), n.width() * n.scaleX(), n.height() * n.scaleY());
        ctx.setAttr('strokeStyle', ACCENT);
        ctx.setAttr('lineWidth', 1 / this.stage.scaleX()); // ズームしても画面上で 1px
        ctx.stroke();
      },
    });
    this.uiLayer.add(this.outlines);

    // 画像の元データ置き場：ID → { blob（元ファイルそのまま）, name, source（表示用の縮小画像の一式。mipmap.js） }
    // 削除しても「元に戻す」で戻せるよう、ここからは消さない（新規ボード・読み込みのときだけ空にする）
    /** @type {Map<string, {id:string, blob:Blob, name:string, source:import('./mipmap.js').ImageSource}>} */
    this.library = new Map();
    /** 選択中の画像の ID */
    this.selected = new Set();

    // 選択枠（角のハンドルで拡大縮小できる）
    this.tr = new Konva.Transformer({
      rotateEnabled: false,
      flipEnabled: false,
      keepRatio: true,
      shiftBehavior: 'none',
      enabledAnchors: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
      borderStroke: ACCENT,
      borderStrokeWidth: 1,
      anchorStroke: ACCENT,
      anchorFill: ACCENT, // 角のハンドルは白ではなく差し色で塗る（目立ちすぎないように）
      anchorStrokeWidth: 0,
      anchorSize: touch ? 6 : 5,
      anchorCornerRadius: touch ? 3 : 0,
      ignoreStroke: true,
      anchorStyleFunc: (anchor) => {
        // 指で掴みやすいように、見た目より広い範囲を反応させる（見た目は小さくても掴める範囲は変えない）
        // 角を中心にした塗りつぶしの円の範囲で反応させる（線の太さで広げると、点と線の間に反応しない隙間ができた）
        const r = touch ? 22 : 8;
        anchor.hitFunc((ctx, shape) => {
          ctx.beginPath();
          ctx.arc(shape.width() / 2, shape.height() / 2, r, 0, Math.PI * 2);
          ctx.closePath();
          ctx.fillShape(shape);
        });
      },
      // 画面上で 8px より小さくはしない
      boundBoxFunc: (oldBox, newBox) => (Math.abs(newBox.width) < 8 || Math.abs(newBox.height) < 8 ? oldBox : newBox),
    });
    this.uiLayer.add(this.tr);
    this.tr.on('transform', () => this.changed());
    this.tr.on('transformend', () => {
      // 拡大率（scale）を幅・高さに書き戻して、データを分かりやすく保つ
      for (const node of this.tr.nodes()) {
        node.setAttrs({
          width: node.width() * node.scaleX(),
          height: node.height() * node.scaleY(),
          scaleX: 1,
          scaleY: 1,
        });
      }
      this.commit();
    });

    // 範囲選択の四角
    this.marquee = new Konva.Rect({
      visible: false,
      listening: false,
      fill: 'rgba(123,123,255,0.12)',
      stroke: ACCENT,
      strokeWidth: 1,
      strokeScaleEnabled: false,
    });
    this.uiLayer.add(this.marquee);

    // 変化を知らせる相手（main.js が設定する）
    this.onChange = () => {}; // 表示が変わった（画面の部品を更新する）
    this.onCommit = () => {}; // 操作が1つ確定した（元に戻すの記録と自動保存）
    this._raf = 0;

    new ResizeObserver(() => {
      this.stage.size({ width: container.clientWidth, height: container.clientHeight });
      this.changed();
    }).observe(container);
  }

  // 何か変わったら、次の描画タイミングで1回だけ画面更新を呼ぶ
  changed() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.onChange();
    });
  }

  /** 画像の追加・移動・削除などの操作が確定したときに呼ぶ */
  commit() {
    this.changed();
    this.onCommit();
  }

  // ===== 表示位置とズーム =====

  get scale() {
    return this.stage.scaleX();
  }

  /** 画面上の点 → キャンバス上（ワールド）の点 */
  toWorld(p) {
    return { x: (p.x - this.stage.x()) / this.scale, y: (p.y - this.stage.y()) / this.scale };
  }

  setView(x, y, scale) {
    this.stage.position({ x, y });
    this.stage.scale({ x: scale, y: scale });
    // 選択枠を画像と同じタイミングで動かす（遅れると、ピンチ中に枠だけガタつく）
    if (this.selected.size) this.tr.forceUpdate();
    this.changed();
  }

  // ===== 動かしている間の「仮の表示」（スマホのピンチ・指での移動） =====
  // 動かしている間は描き直さず、今の画面を絵として拡大縮小・移動するだけにする（画面の書き換えに必ず間に合う）。
  // 指を離したら endPreview() で本当の表示位置にして、正しい細かさで描き直す。

  /** 今の表示位置（仮の表示中はその値） */
  view() {
    return this._preview || { x: this.stage.x(), y: this.stage.y(), scale: this.scale };
  }

  previewView(x, y, scale) {
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    if (!CSS_PREVIEW) {
      // 表示用の縮小画像で軽く描けるので、動かしている間も毎回本当に描き直す（画面の外にあった画像も途切れずに見える）
      if (!this._moving) {
        this._moving = true;
        this.uiLayer.listening(false); // Konva が指の動きのたびに行う当たり判定（重い）を止める
      }
      this.setView(x, y, scale);
      return;
    }
    if (!this._preview) {
      this._previewFrom = { x: this.stage.x(), y: this.stage.y(), scale: this.scale };
      // 動かしている間は、Konva が指の動きのたびに行う当たり判定（画面の色を読み出すので重い）を止める
      this.uiLayer.listening(false);
    }
    this._preview = { x, y, scale };
    const el = this.stage.content;
    el.style.transform = this._previewTransform(x, y, scale);
    this.changed();
  }

  /** 仮の表示の transform（_previewFrom からの移動と拡大） */
  _previewTransform(x, y, scale) {
    const f = this._previewFrom;
    const k = scale / f.scale;
    return `translate(${x - f.x * k}px, ${y - f.y * k}px) scale(${k})`;
  }

  endPreview() {
    if (this._moving) {
      this._moving = false;
      this.uiLayer.listening(true);
      return;
    }
    if (!this._preview) return;
    const { x, y, scale } = this._preview;
    this._preview = null;
    this.uiLayer.listening(true);
    this.setView(x, y, scale);
    this.stage.draw(); // 絵を外す前に、本当の表示で描き終えておく（ちらつかないように）
    const el = this.stage.content;
    el.style.transform = '';
  }

  panBy(dx, dy) {
    this.setView(this.stage.x() + dx, this.stage.y() + dy, this.scale);
  }

  /** 画面上の点 p を中心に、倍率を scale にする */
  zoomTo(p, scale) {
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    const w = this.toWorld(p);
    this.setView(p.x - w.x * scale, p.y - w.y * scale, scale);
  }

  zoomAt(p, factor) {
    this.zoomTo(p, this.scale * factor);
  }

  /** 指定した画像（省略時はすべて）が画面に収まるようにする */
  /** キャンバスのうち、ブラウザのバーに隠れずに見えている範囲の上端（スマホは上のバーの裏にも描くため、ページを少し下げてある） */
  visibleTop() {
    return window.scrollY || 0;
  }

  /** キャンバスのうち、ブラウザのバーに隠れずに見えている高さ（スマホはキャンバスがバーの裏まであるため） */
  visibleHeight() {
    // innerHeight はページが拡大されると小さくなるので、拡大の影響を受けない clientHeight を使う
    return Math.min(this.stage.height() - this.visibleTop(), document.documentElement.clientHeight || window.innerHeight);
  }

  fit(nodes = this.allNodes()) {
    if (nodes.length === 0) {
      this.setView(this.stage.width() / 2, this.visibleTop() + this.visibleHeight() / 2, 1);
      return;
    }
    const box = boundsOf(nodes);
    const { top, right, bottom, left } = this.insets;
    const availW = Math.max(1, this.stage.width() - left - right);
    const availH = Math.max(1, this.visibleHeight() - top - bottom);
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min(availW / box.width, availH / box.height)));
    const x = left + availW / 2 - (box.x + box.width / 2) * scale;
    const y = this.visibleTop() + top + availH / 2 - (box.y + box.height / 2) * scale;
    this.setView(x, y, scale);
  }

  /** 画像が今の画面からはみ出しているか */
  isOutOfView(nodes) {
    const box = boundsOf(nodes);
    const vt = this.visibleTop();
    const a = this.toWorld({ x: 0, y: vt });
    const b = this.toWorld({ x: this.stage.width(), y: vt + this.visibleHeight() });
    return box.x < a.x || box.y < a.y || box.x + box.width > b.x || box.y + box.height > b.y;
  }

  // ===== 画像 =====

  allNodes() {
    return this.imageLayer.getChildren().slice();
  }

  get count() {
    return this.imageLayer.getChildren().length;
  }

  /**
   * 画像を追加する（id を渡さなければ新しく作る）
   * @param {{id?:string, blob:Blob, name:string, image:CanvasImageSource, url?:string, width:number, height:number, x:number, y:number}} data
   */
  addImage(data) {
    const id = data.id || newId();
    data.source.onReady = () => this.imageLayer.batchDraw(); // 大きい段ができたら描き直す
    this.library.set(id, { id, blob: data.blob, name: data.name, source: data.source });
    const node = this._createNode(id, data);
    this.changed();
    return node;
  }

  _createNode(id, attrs) {
    const node = new Konva.Image({
      id,
      x: attrs.x,
      y: attrs.y,
      width: attrs.width,
      height: attrs.height,
      perfectDrawEnabled: false,
      // 画面上の大きさに合った表示用の画像で描く（画面の外にある画像は描かない）
      sceneFunc: (ctx, shape) => this._drawImage(ctx, shape),
    });
    this.imageLayer.add(node);
    return node;
  }

  _drawImage(ctx, shape) {
    const source = this.library.get(shape.id())?.source;
    if (!source) return;
    const k = this.stage.scaleX();
    const w = shape.width() * shape.scaleX();
    const h = shape.height() * shape.scaleY();
    // 画面上の位置（画面の外なら描かない。大きい段を作り始めてしまわないように）
    const sx = this.stage.x() + shape.x() * k;
    const sy = this.stage.y() + shape.y() * k;
    if (sx > this.stage.width() || sy > this.stage.height() || sx + w * k < 0 || sy + h * k < 0) return;
    const ratio = this.imageLayer.getCanvas().getPixelRatio();
    const img = source.pick(Math.max(w, h) * k * ratio);
    if (img) ctx.drawImage(img, 0, 0, shape.width(), shape.height());
  }

  /** 今の配置の記録（奥から手前の順）。元に戻す・保存・書き出しに使う */
  snapshot() {
    return this.allNodes().map((n) => ({ id: n.id(), x: n.x(), y: n.y(), width: n.width(), height: n.height() }));
  }

  /** 記録した配置に戻す */
  restore(snap) {
    const nodes = new Map(this.allNodes().map((n) => [n.id(), n]));
    const keep = new Set(snap.map((s) => s.id));
    for (const [id, n] of nodes) if (!keep.has(id)) n.destroy();
    snap.forEach((s, i) => {
      let n = nodes.get(s.id);
      if (!n) n = this._createNode(s.id, s);
      n.setAttrs({ x: s.x, y: s.y, width: s.width, height: s.height, scaleX: 1, scaleY: 1 });
      n.zIndex(i);
    });
    this.select([...this.selected].filter((id) => keep.has(id)));
    this.tr.nodes(this.selectedNodes());
    this.changed();
  }

  /** ボードを空にする（新規ボード・読み込みのとき） */
  clear() {
    this.select([]);
    this.imageLayer.destroyChildren();
    for (const item of this.library.values()) item.source?.dispose(); // 表示用の画像を解放
    this.library.clear();
    this.changed();
  }

  /** 画面上の点に一番手前で重なっている画像を返す */
  hitTest(p) {
    const w = this.toWorld(p);
    const nodes = this.allNodes();
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (w.x >= n.x() && w.x <= n.x() + n.width() && w.y >= n.y() && w.y <= n.y() + n.height()) return n;
    }
    return null;
  }

  /** 画面上の点が選択枠の角のハンドルの上か */
  isOnHandle(p) {
    const shape = this.stage.getIntersection(p);
    return !!shape && shape.getParent() === this.tr;
  }

  // ===== 選択 =====

  select(ids) {
    const next = new Set(this.locked ? [] : ids); // ロック中は選べない
    if (next.size === this.selected.size && [...next].every((id) => this.selected.has(id))) return;
    this.selected = next;
    // 複数選んだときは、全体を囲む枠に加えて1枚ずつにも枠を付ける（this.outlines が描く）
    this.tr.nodes(this.selectedNodes());
    this.uiLayer.batchDraw();
    this.changed();
  }

  /** ロック：画像を選んだり動かしたりできなくする（キャンバスの移動とズームはできる） */
  setLocked(v) {
    this.locked = !!v;
    if (this.locked) this.select([]);
    this.changed();
  }

  selectAll() {
    this.select(this.allNodes().map((n) => n.id()));
  }

  toggleSelect(id) {
    const next = new Set(this.selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.select(next);
  }

  /** 選択中の画像（重なり順：奥から手前） */
  selectedNodes() {
    return this.allNodes().filter((n) => this.selected.has(n.id()));
  }

  /** 選択中の画像を一番手前へ */
  bringToFront() {
    if (this.selected.size === 0) return;
    for (const n of this.selectedNodes()) n.moveToTop();
    this.commit();
  }

  /** 選択中の画像を一番奥へ */
  sendToBack() {
    if (this.selected.size === 0) return;
    for (const n of this.selectedNodes().reverse()) n.moveToBottom();
    this.commit();
  }

  deleteSelected() {
    if (this.selected.size === 0) return;
    for (const n of this.selectedNodes()) n.destroy(); // 元データは library に残す（元に戻す用）
    this.select([]);
    this.commit();
  }

  // ===== 範囲選択の四角 =====

  showMarquee(a, b) {
    this.marquee.setAttrs({
      visible: true,
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(a.x - b.x),
      height: Math.abs(a.y - b.y),
    });
  }

  hideMarquee() {
    this.marquee.visible(false);
  }

  /** ワールド座標の四角に重なる画像 */
  nodesInRect(a, b) {
    const x1 = Math.min(a.x, b.x);
    const x2 = Math.max(a.x, b.x);
    const y1 = Math.min(a.y, b.y);
    const y2 = Math.max(a.y, b.y);
    return this.allNodes().filter((n) => n.x() < x2 && n.x() + n.width() > x1 && n.y() < y2 && n.y() + n.height() > y1);
  }
}

/** 画像の集まりを囲む四角（ワールド座標） */
export function boundsOf(nodes) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const n of nodes) {
    x1 = Math.min(x1, n.x());
    y1 = Math.min(y1, n.y());
    x2 = Math.max(x2, n.x() + n.width());
    y2 = Math.max(y2, n.y() + n.height());
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}
