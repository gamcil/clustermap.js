// Ordinary links have numeric positions; factorised links use [match, query,
// target] so their order remains exact even when the implied count is huge.
export function comparePainterOrder(left, right) {
  if (typeof left === "number" && typeof right === "number") return left - right;
  const a = Array.isArray(left) ? left : [left], b = Array.isArray(right) ? right : [right];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

export function validPainterOrder(order) {
  return Number.isFinite(order) || Array.isArray(order) && order.length > 0 && order.every(Number.isSafeInteger);
}
