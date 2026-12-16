/**
 * Canonical JSON and integrity helpers for immutable Series Producer OTIO snapshots.
 * Reject non-JSON values and ambiguous object/array shapes before hashing.
 */
export function canonicalSeasonOtioJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") {
    const encoded = JSON.stringify(value);
    if (typeof encoded !== "string") throw new TypeError("The conform snapshot is not JSON-compatible.");
    return encoded;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("The conform snapshot contains a non-finite number.");
    return JSON.stringify(value);
  }
  if (!value || typeof value !== "object") throw new TypeError("The conform snapshot is not JSON-compatible.");
  if (Array.isArray(value)) {
    const keys = Reflect.ownKeys(value).filter((key) => key !== "length");
    if (keys.length !== value.length || keys.some((key) => typeof key !== "string" || !/^[0-9]+$/.test(key))) {
      throw new TypeError("The conform snapshot contains a sparse or extended array.");
    }
    const items: string[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new TypeError("The conform snapshot contains an invalid array element.");
      }
      items.push(canonicalSeasonOtioJson(descriptor.value));
    }
    return "[" + items.join(",") + "]";
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError("The conform snapshot contains a non-plain object.");
  const keys = Reflect.ownKeys(value);
  if (keys.some((key) => typeof key !== "string")) throw new TypeError("The conform snapshot contains a symbol key.");
  const entries = (keys as string[]).map((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("The conform snapshot contains an invalid property.");
    }
    return [key, descriptor.value] as const;
  }).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + canonicalSeasonOtioJson(item)).join(",") + "}";
}

export async function computeSeasonOtioSnapshotChecksum(snapshot: unknown): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("This browser cannot verify the saved OTIO checksum. Use a secure, up-to-date browser.");
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(canonicalSeasonOtioJson(snapshot)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
