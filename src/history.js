// 元に戻す・やり直し。
// 操作が確定するたびに「配置の記録（snapshot）」を積み、戻すときはその記録に配置を戻す。
// 画像の元データは board.library に残っているので、記録には位置と大きさだけを持てば足りる。

const LIMIT = 100; // 戻せる回数の上限

export class History {
  constructor() {
    this.past = [];
    this.present = [];
    this.future = [];
  }

  /** 記録を消して、今の状態から始め直す（起動・新規ボード・読み込みのとき） */
  reset(snap) {
    this.past = [];
    this.future = [];
    this.present = snap;
  }

  /** 操作が確定したときに呼ぶ。前と変わっていなければ何もしない */
  commit(snap) {
    if (same(snap, this.present)) return false;
    this.past.push(this.present);
    if (this.past.length > LIMIT) this.past.shift();
    this.present = snap;
    this.future = [];
    return true;
  }

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  /** 1つ前の記録を返す（なければ null） */
  undo() {
    if (!this.canUndo) return null;
    this.future.push(this.present);
    this.present = this.past.pop();
    return this.present;
  }

  redo() {
    if (!this.canRedo) return null;
    this.past.push(this.present);
    this.present = this.future.pop();
    return this.present;
  }
}

function same(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const p = a[i];
    const q = b[i];
    if (p.id !== q.id || p.x !== q.x || p.y !== q.y || p.width !== q.width || p.height !== q.height) return false;
  }
  return true;
}
