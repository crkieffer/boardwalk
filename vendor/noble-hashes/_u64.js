const U32_MASK64 = /* @__PURE__ */ (() => BigInt(2 ** 32 - 1))();
const _32n = /* @__PURE__ */ BigInt(32);
// Split bigint into two 32-bit halves. With `littleEndian=true`, returned fields become `{ h: low, l: high
// }` to match little-endian word order rather than the property names.
function fromBig(value, littleEndian = false) {
    if (littleEndian)
        return { h: Number(value & U32_MASK64), l: Number((value >> _32n) & U32_MASK64) };
    return { h: Number((value >> _32n) & U32_MASK64) | 0, l: Number(value & U32_MASK64) | 0 };
}
// Split bigint list into `[highWords, lowWords]` when `littleEndian=false`; with `littleEndian=true`, the first array
// holds the low halves because `fromBig(...)` swaps the semantic meaning of `h` and `l`.
function split(lst, littleEndian = false) {
    const len = lst.length;
    let aHigh = new Uint32Array(len);
    let aLow = new Uint32Array(len);
    for (let i = 0; i < len; i++) {
        const { h, l } = fromBig(lst[i], littleEndian);
        [aHigh[i], aLow[i]] = [h, l];
    }
    return [aHigh, aLow];
}
// Combine explicit `(high, low)` 32-bit halves into a bigint; `>>> 0` normalizes signed JS
// bitwise results back to uint32 first, and little-endian callers must swap.
const toBig = (h, l) => (BigInt(h >>> 0) << _32n) | BigInt(l >>> 0);
// Split a JS number into u32 halves without a BigInt allocation. Exact only for integers
// `0 <= n < 2**53`; callers use it on byte / bit counters, which JS length math caps far below
// that (an ArrayBuffer cannot exceed 2**53 - 1 bytes).
const fromNumH = (value) => (value / 2 ** 32) | 0;
const fromNumL = (value) => value >>> 0;
// Drop-in replacement for `view.setBigUint64(byteOffset, BigInt(n), isLE)` without the per-call
// BigInt allocation. Same `n < 2**53` precondition as `fromNumH`/`fromNumL`.
function setU64FromNum(view, byteOffset, value, isLE) {
    const h = fromNumH(value);
    const l = fromNumL(value);
    view.setUint32(byteOffset, isLE ? l : h, isLE);
    view.setUint32(byteOffset + 4, isLE ? h : l, isLE);
}
// High 32-bit half of a 64-bit logical right shift for `shift` in `0..31`.
const shrSH = (h, _l, shift) => h >>> shift;
// Low 32-bit half of a 64-bit logical right shift, valid for `shift` in `1..31`.
const shrSL = (h, l, shift) => (h << (32 - shift)) | (l >>> shift);
// High 32-bit half of a 64-bit right rotate, valid for `shift` in `1..31`.
const rotrSH = (h, l, shift) => (h >>> shift) | (l << (32 - shift));
// Low 32-bit half of a 64-bit right rotate, valid for `shift` in `1..31`.
const rotrSL = (h, l, shift) => (h << (32 - shift)) | (l >>> shift);
// High 32-bit half of a 64-bit right rotate, valid for `shift` in `33..63`; `32` uses `rotr32*`.
const rotrBH = (h, l, shift) => (h << (64 - shift)) | (l >>> (shift - 32));
// Low 32-bit half of a 64-bit right rotate, valid for `shift` in `33..63`; `32` uses `rotr32*`.
const rotrBL = (h, l, shift) => (h >>> (shift - 32)) | (l << (64 - shift));
// High 32-bit half of a 64-bit right rotate for `shift === 32`; this is just the swapped low half.
const rotr32H = (_h, l) => l;
// Low 32-bit half of a 64-bit right rotate for `shift === 32`; this is just the swapped high half.
const rotr32L = (h, _l) => h;
// 64-bit left rotates (rotl*) are not defined here: sha3.ts, their only consumer, keeps
// local copies so V8 inlines them into keccakP.
// Add two split 64-bit words and return the split `{ h, l }` sum.
// JS uses 32-bit signed integers for bitwise operations, so we cannot simply shift the carry out
// of the low sum and instead use division.
function add(aHigh, aLow, bHigh, bLow) {
    const l = (aLow >>> 0) + (bLow >>> 0);
    return { h: (aHigh + bHigh + ((l / 2 ** 32) | 0)) | 0, l: l | 0 };
}
// Addition with more than 2 elements
// Unmasked low-word accumulator for 3-way addition; pass the raw result into `add3H(...)`.
const add3L = (aLow, bLow, cLow) => (aLow >>> 0) + (bLow >>> 0) + (cLow >>> 0);
// High-word finalize step for 3-way addition; `low` must be the untruncated output of `add3L(...)`.
const add3H = (low, aHigh, bHigh, cHigh) => (aHigh + bHigh + cHigh + ((low / 2 ** 32) | 0)) | 0;
// Unmasked low-word accumulator for 4-way addition; pass the raw result into `add4H(...)`.
const add4L = (aLow, bLow, cLow, dLow) => (aLow >>> 0) + (bLow >>> 0) + (cLow >>> 0) + (dLow >>> 0);
// High-word finalize step for 4-way addition; `low` must be the untruncated output of `add4L(...)`.
const add4H = (low, aHigh, bHigh, cHigh, dHigh) => (aHigh + bHigh + cHigh + dHigh + ((low / 2 ** 32) | 0)) | 0;
// Unmasked low-word accumulator for 5-way addition; pass the raw result into `add5H(...)`.
const add5L = (aLow, bLow, cLow, dLow, eLow) => (aLow >>> 0) + (bLow >>> 0) + (cLow >>> 0) + (dLow >>> 0) + (eLow >>> 0);
// High-word finalize step for 5-way addition; `low` must be the untruncated output of `add5L(...)`.
const add5H = (low, aHigh, bHigh, cHigh, dHigh, eHigh) => (aHigh + bHigh + cHigh + dHigh + eHigh + ((low / 2 ** 32) | 0)) | 0;
// prettier-ignore
export { add, add3H, add3L, add4H, add4L, add5H, add5L, fromBig, fromNumH, fromNumL, rotr32H, rotr32L, rotrBH, rotrBL, rotrSH, rotrSL, setU64FromNum, shrSH, shrSL, split, toBig };
