/**
 * Serialize JSON data deterministically for fingerprints and immutable snapshots.
 * Reject JavaScript values that JSON.stringify would silently omit or coerce.
 */
export function canonicalJson(value) {
  const ancestors = new Set();

  function encode(current) {
    if (current === null) return "null";
    if (typeof current === "string" || typeof current === "boolean") return JSON.stringify(current);
    if (typeof current === "number") {
      if (!Number.isFinite(current)) throw new TypeError("Canonical JSON cannot contain non-finite numbers.");
      return JSON.stringify(current);
    }
    if (typeof current !== "object") {
      throw new TypeError("Canonical JSON accepts only JSON-compatible values.");
    }
    if (ancestors.has(current)) throw new TypeError("Canonical JSON cannot contain circular references.");
    ancestors.add(current);
    try {
      const ownKeys = Reflect.ownKeys(current);
      if (ownKeys.some(key => typeof key !== "string")) {
        throw new TypeError("Canonical JSON cannot contain symbol keys.");
      }
      if (Array.isArray(current)) {
        const keys = ownKeys.filter(key => key !== "length");
        if (keys.length !== current.length) throw new TypeError("Canonical JSON arrays must be dense and have no extra properties.");
        const values = [];
        for (let index = 0; index < current.length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
          if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
            throw new TypeError("Canonical JSON arrays must contain enumerable data elements without accessors.");
          }
          values.push(encode(descriptor.value));
        }
        return "[" + values.join(",") + "]";
      }
      const prototype = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError("Canonical JSON objects must have a plain or null prototype.");
      }
      const entries = ownKeys.map(key => {
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
          throw new TypeError("Canonical JSON objects must contain enumerable data properties without accessors.");
        }
        return [key, descriptor.value];
      }).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
      return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + encode(item)).join(",") + "}";
    } finally {
      ancestors.delete(current);
    }
  }

  return encode(value);
}
