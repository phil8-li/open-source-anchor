// Test helpers: deterministic random data, deep freezing and leak checks. Synthetic data only.
import assert from 'node:assert/strict'

/** Recursively freeze plain objects and arrays (typed arrays cannot be frozen and are skipped). */
export function deepFreeze(value) {
  if (value && typeof value === 'object' && !ArrayBuffer.isView(value) && !Object.isFrozen(value)) {
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key])
    Object.freeze(value)
  }
  return value
}

/** Seeded PRNG (mulberry32) so property tests replay exactly. */
export function rng(seed) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  next.int = (min, max) => min + Math.floor(next() * (max - min + 1))
  next.pick = list => list[Math.floor(next() * list.length)]
  return next
}

/** Atoms that stress code point handling: ASCII, CJK, astral emoji, combining marks, flags, ZWJ. */
export const ATOMS = Object.freeze(['a', 'b', ' ', 'e\u0301', '😀', '🧪', '试', '验', '🇺🇳', '👩‍🔬', 'ß', '\n'])

/** A random well-formed string made from ATOMS. */
export function randomText(next, maxAtoms) {
  let s = ''
  const n = next.int(1, maxAtoms)
  for (let i = 0; i < n; i++) s += next.pick(ATOMS)
  return s
}

/** Assert that fn throws an Error with exactly this message, and that the message leaks none of the markers. */
export function throwsClean(fn, message, markers = []) {
  let caught
  try {
    fn()
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof Error, `expected an Error with message "${message}"`)
  assert.equal(caught.message, message)
  for (const marker of markers) assert.ok(!caught.message.includes(marker), 'error message leaks caller data')
  return caught
}

/** Async variant of throwsClean. */
export async function rejectsClean(fn, message, markers = []) {
  let caught
  try {
    await fn()
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof Error, `expected an Error with message "${message}"`)
  assert.equal(caught.message, message)
  for (const marker of markers) assert.ok(!caught.message.includes(marker), 'error message leaks caller data')
  return caught
}

/** Snapshot then compare, to prove a call did not change caller data. */
export function unchanged(value) {
  const before = structuredClone(value)
  return () => assert.deepEqual(value, before)
}
