export function isPlainObject(value) {
  if (!value || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Clone arrays and plain records while retaining primitive and class leaves. */
export function clonePlainValue(value) {
  if (Array.isArray(value)) return value.map(clonePlainValue);
  if (!isPlainObject(value)) return value;
  const result = {};
  for (const key of Object.keys(value)) {
    const child = clonePlainValue(value[key]);
    if (key === "__proto__") Object.defineProperty(result, key, { value: child, enumerable: true, writable: true, configurable: true });
    else result[key] = child;
  }
  return result;
}

export function sameValue(a, b) {
  if (Object.is(a, b) || a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

export const sameArray = (one, two) => one === two || Array.isArray(one) && Array.isArray(two) &&
  one.length === two.length && one.every((value, index) => value === two[index]);

export const isRecordId = (value) => typeof value === "string" ? Boolean(value.trim()) : Number.isFinite(value);

/** Compare computed coordinates while allowing only floating-point roundoff. */
export const sameCoordinate = (a, b, c = 0, d = 0, e = 0) =>
  Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d) && Number.isFinite(e) &&
  Math.abs(a - b) <= Number.EPSILON * 16 * Math.max(1, Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d), Math.abs(e));
