/**
 * Poly1305 ({@link https://cr.yp.to/mac/poly1305-20050329.pdf | PDF},
 * {@link https://en.wikipedia.org/wiki/Poly1305 | wiki})
 * is a fast and parallel secret-key message-authentication code suitable for
 * a wide variety of applications. It was standardized in
 * {@link https://www.rfc-editor.org/rfc/rfc8439 | RFC 8439} and is now used in TLS 1.3.
 *
 * Polynomial MACs are not perfect for every situation:
 * they lack Random Key Robustness: the MAC can be forged, and can't be used in PAKE schemes.
 * See {@link https://keymaterial.net/2020/09/07/invisible-salamanders-in-aes-gcm-siv/ | the invisible salamanders attack writeup}.
 * To combat invisible salamanders, `hash(key)` can be included in ciphertext,
 * however, this would violate ciphertext indistinguishability:
 * an attacker would know which key was used - so `HKDF(key, i)`
 * could be used instead.
 *
 * Check out the {@link https://cr.yp.to/mac.html | original website}.
 * Based on public-domain {@link https://github.com/floodyberry/poly1305-donna | poly1305-donna}.
 * @module
 */
// prettier-ignore
import { abytes, aexists, aoutput, clean, copyBytes, wrapMacConstructor } from "./utils.js";
// A simple-loop reference version (`poly1305_small`) lives in
// `test/misc/micro-ciphers.ts`, provided for auditability.
// Little-endian 2-byte load used by the Poly1305 limb decomposition.
function u8to16(a, i) {
    return (a[i++] & 0xff) | ((a[i++] & 0xff) << 8);
}
/**
 * Incremental Poly1305 MAC state.
 * Prefer `poly1305()` for one-shot use.
 * @param key - 32-byte Poly1305 one-time key.
 * @example
 * Feeds one chunk into an incremental Poly1305 state with a fresh one-time key.
 *
 * ```ts
 * import { Poly1305 } from '@noble/ciphers/_poly1305.js';
 * import { randomBytes } from '@noble/ciphers/utils.js';
 * const key = randomBytes(32);
 * const mac = new Poly1305(key);
 * mac.update(new Uint8Array([1, 2, 3]));
 * mac.digest();
 * ```
 */
export class Poly1305 {
    blockLen = 16;
    outputLen = 16;
    buffer = new Uint8Array(16);
    r = new Uint16Array(10); // Allocating 1 array with .subarray() here is slower than 3
    h = new Uint16Array(10);
    pad = new Uint16Array(8);
    pos = 0;
    finished = false;
    destroyed = false;
    // Can be speed-up using BigUint64Array, at the cost of complexity
    constructor(key) {
        key = copyBytes(abytes(key, 32, 'key'));
        const inputWord0 = u8to16(key, 0);
        const inputWord1 = u8to16(key, 2);
        const inputWord2 = u8to16(key, 4);
        const inputWord3 = u8to16(key, 6);
        const inputWord4 = u8to16(key, 8);
        const inputWord5 = u8to16(key, 10);
        const inputWord6 = u8to16(key, 12);
        const inputWord7 = u8to16(key, 14);
        // RFC 8439 §2.5.1 / RFC 7539 §2.5.1 clamp r before multiplication.
        // These masks unpack that clamped value into 13-bit limbs, while pad
        // keeps the raw s half for finalize().
        // {@link https://github.com/floodyberry/poly1305-donna/blob/e6ad6e091d30d7f4ec2d4f978be1fcfcbce72781/poly1305-donna-16.h#L47 | poly1305-donna reference}
        this.r[0] = inputWord0 & 0x1fff;
        this.r[1] = ((inputWord0 >>> 13) | (inputWord1 << 3)) & 0x1fff;
        this.r[2] = ((inputWord1 >>> 10) | (inputWord2 << 6)) & 0x1f03;
        this.r[3] = ((inputWord2 >>> 7) | (inputWord3 << 9)) & 0x1fff;
        this.r[4] = ((inputWord3 >>> 4) | (inputWord4 << 12)) & 0x00ff;
        this.r[5] = (inputWord4 >>> 1) & 0x1ffe;
        this.r[6] = ((inputWord4 >>> 14) | (inputWord5 << 2)) & 0x1fff;
        this.r[7] = ((inputWord5 >>> 11) | (inputWord6 << 5)) & 0x1f81;
        this.r[8] = ((inputWord6 >>> 8) | (inputWord7 << 8)) & 0x1fff;
        this.r[9] = (inputWord7 >>> 5) & 0x007f;
        for (let i = 0; i < 8; i++)
            this.pad[i] = u8to16(key, 16 + 2 * i);
    }
    process(data, offset, isLast = false) {
        // RFC 8439 §2.5 / §2.5.1 and RFC 7539 §2.5 / §2.5.1 add an extra high
        // bit to every full 16-byte block. The final partial block gets its
        // explicit `1` byte during digestInto(), so `hibit` stays zero there.
        const hibit = isLast ? 0 : 1 << 11;
        const { h, r } = this;
        const keyLimb0 = r[0];
        const keyLimb1 = r[1];
        const keyLimb2 = r[2];
        const keyLimb3 = r[3];
        const keyLimb4 = r[4];
        const keyLimb5 = r[5];
        const keyLimb6 = r[6];
        const keyLimb7 = r[7];
        const keyLimb8 = r[8];
        const keyLimb9 = r[9];
        const inputWord0 = u8to16(data, offset + 0);
        const inputWord1 = u8to16(data, offset + 2);
        const inputWord2 = u8to16(data, offset + 4);
        const inputWord3 = u8to16(data, offset + 6);
        const inputWord4 = u8to16(data, offset + 8);
        const inputWord5 = u8to16(data, offset + 10);
        const inputWord6 = u8to16(data, offset + 12);
        const inputWord7 = u8to16(data, offset + 14);
        let accumulator0 = h[0] + (inputWord0 & 0x1fff);
        let accumulator1 = h[1] + (((inputWord0 >>> 13) | (inputWord1 << 3)) & 0x1fff);
        let accumulator2 = h[2] + (((inputWord1 >>> 10) | (inputWord2 << 6)) & 0x1fff);
        let accumulator3 = h[3] + (((inputWord2 >>> 7) | (inputWord3 << 9)) & 0x1fff);
        let accumulator4 = h[4] + (((inputWord3 >>> 4) | (inputWord4 << 12)) & 0x1fff);
        let accumulator5 = h[5] + ((inputWord4 >>> 1) & 0x1fff);
        let accumulator6 = h[6] + (((inputWord4 >>> 14) | (inputWord5 << 2)) & 0x1fff);
        let accumulator7 = h[7] + (((inputWord5 >>> 11) | (inputWord6 << 5)) & 0x1fff);
        let accumulator8 = h[8] + (((inputWord6 >>> 8) | (inputWord7 << 8)) & 0x1fff);
        let accumulator9 = h[9] + ((inputWord7 >>> 5) | hibit);
        let c = 0;
        let product0 = c + accumulator0 * keyLimb0 + accumulator1 * (5 * keyLimb9) + accumulator2 * (5 * keyLimb8) + accumulator3 * (5 * keyLimb7) + accumulator4 * (5 * keyLimb6);
        c = product0 >>> 13;
        product0 &= 0x1fff;
        product0 += accumulator5 * (5 * keyLimb5) + accumulator6 * (5 * keyLimb4) + accumulator7 * (5 * keyLimb3) + accumulator8 * (5 * keyLimb2) + accumulator9 * (5 * keyLimb1);
        c += product0 >>> 13;
        product0 &= 0x1fff;
        let product1 = c + accumulator0 * keyLimb1 + accumulator1 * keyLimb0 + accumulator2 * (5 * keyLimb9) + accumulator3 * (5 * keyLimb8) + accumulator4 * (5 * keyLimb7);
        c = product1 >>> 13;
        product1 &= 0x1fff;
        product1 += accumulator5 * (5 * keyLimb6) + accumulator6 * (5 * keyLimb5) + accumulator7 * (5 * keyLimb4) + accumulator8 * (5 * keyLimb3) + accumulator9 * (5 * keyLimb2);
        c += product1 >>> 13;
        product1 &= 0x1fff;
        let product2 = c + accumulator0 * keyLimb2 + accumulator1 * keyLimb1 + accumulator2 * keyLimb0 + accumulator3 * (5 * keyLimb9) + accumulator4 * (5 * keyLimb8);
        c = product2 >>> 13;
        product2 &= 0x1fff;
        product2 += accumulator5 * (5 * keyLimb7) + accumulator6 * (5 * keyLimb6) + accumulator7 * (5 * keyLimb5) + accumulator8 * (5 * keyLimb4) + accumulator9 * (5 * keyLimb3);
        c += product2 >>> 13;
        product2 &= 0x1fff;
        let product3 = c + accumulator0 * keyLimb3 + accumulator1 * keyLimb2 + accumulator2 * keyLimb1 + accumulator3 * keyLimb0 + accumulator4 * (5 * keyLimb9);
        c = product3 >>> 13;
        product3 &= 0x1fff;
        product3 += accumulator5 * (5 * keyLimb8) + accumulator6 * (5 * keyLimb7) + accumulator7 * (5 * keyLimb6) + accumulator8 * (5 * keyLimb5) + accumulator9 * (5 * keyLimb4);
        c += product3 >>> 13;
        product3 &= 0x1fff;
        let product4 = c + accumulator0 * keyLimb4 + accumulator1 * keyLimb3 + accumulator2 * keyLimb2 + accumulator3 * keyLimb1 + accumulator4 * keyLimb0;
        c = product4 >>> 13;
        product4 &= 0x1fff;
        product4 += accumulator5 * (5 * keyLimb9) + accumulator6 * (5 * keyLimb8) + accumulator7 * (5 * keyLimb7) + accumulator8 * (5 * keyLimb6) + accumulator9 * (5 * keyLimb5);
        c += product4 >>> 13;
        product4 &= 0x1fff;
        let product5 = c + accumulator0 * keyLimb5 + accumulator1 * keyLimb4 + accumulator2 * keyLimb3 + accumulator3 * keyLimb2 + accumulator4 * keyLimb1;
        c = product5 >>> 13;
        product5 &= 0x1fff;
        product5 += accumulator5 * keyLimb0 + accumulator6 * (5 * keyLimb9) + accumulator7 * (5 * keyLimb8) + accumulator8 * (5 * keyLimb7) + accumulator9 * (5 * keyLimb6);
        c += product5 >>> 13;
        product5 &= 0x1fff;
        let product6 = c + accumulator0 * keyLimb6 + accumulator1 * keyLimb5 + accumulator2 * keyLimb4 + accumulator3 * keyLimb3 + accumulator4 * keyLimb2;
        c = product6 >>> 13;
        product6 &= 0x1fff;
        product6 += accumulator5 * keyLimb1 + accumulator6 * keyLimb0 + accumulator7 * (5 * keyLimb9) + accumulator8 * (5 * keyLimb8) + accumulator9 * (5 * keyLimb7);
        c += product6 >>> 13;
        product6 &= 0x1fff;
        let product7 = c + accumulator0 * keyLimb7 + accumulator1 * keyLimb6 + accumulator2 * keyLimb5 + accumulator3 * keyLimb4 + accumulator4 * keyLimb3;
        c = product7 >>> 13;
        product7 &= 0x1fff;
        product7 += accumulator5 * keyLimb2 + accumulator6 * keyLimb1 + accumulator7 * keyLimb0 + accumulator8 * (5 * keyLimb9) + accumulator9 * (5 * keyLimb8);
        c += product7 >>> 13;
        product7 &= 0x1fff;
        let product8 = c + accumulator0 * keyLimb8 + accumulator1 * keyLimb7 + accumulator2 * keyLimb6 + accumulator3 * keyLimb5 + accumulator4 * keyLimb4;
        c = product8 >>> 13;
        product8 &= 0x1fff;
        product8 += accumulator5 * keyLimb3 + accumulator6 * keyLimb2 + accumulator7 * keyLimb1 + accumulator8 * keyLimb0 + accumulator9 * (5 * keyLimb9);
        c += product8 >>> 13;
        product8 &= 0x1fff;
        let product9 = c + accumulator0 * keyLimb9 + accumulator1 * keyLimb8 + accumulator2 * keyLimb7 + accumulator3 * keyLimb6 + accumulator4 * keyLimb5;
        c = product9 >>> 13;
        product9 &= 0x1fff;
        product9 += accumulator5 * keyLimb4 + accumulator6 * keyLimb3 + accumulator7 * keyLimb2 + accumulator8 * keyLimb1 + accumulator9 * keyLimb0;
        c += product9 >>> 13;
        product9 &= 0x1fff;
        c = ((c << 2) + c) | 0;
        c = (c + product0) | 0;
        product0 = c & 0x1fff;
        c = c >>> 13;
        product1 += c;
        h[0] = product0;
        h[1] = product1;
        h[2] = product2;
        h[3] = product3;
        h[4] = product4;
        h[5] = product5;
        h[6] = product6;
        h[7] = product7;
        h[8] = product8;
        h[9] = product9;
    }
    finalize() {
        const { h, pad } = this;
        const g = new Uint16Array(10);
        let c = h[1] >>> 13;
        h[1] &= 0x1fff;
        for (let i = 2; i < 10; i++) {
            h[i] += c;
            c = h[i] >>> 13;
            h[i] &= 0x1fff;
        }
        h[0] += c * 5;
        c = h[0] >>> 13;
        h[0] &= 0x1fff;
        h[1] += c;
        c = h[1] >>> 13;
        h[1] &= 0x1fff;
        h[2] += c;
        // RFC 8439 §2.5 / RFC 7539 §2.5 reduce modulo 2^130-5 before repacking
        // to 16-bit words and adding the raw s half.
        g[0] = h[0] + 5;
        c = g[0] >>> 13;
        g[0] &= 0x1fff;
        for (let i = 1; i < 10; i++) {
            g[i] = h[i] + c;
            c = g[i] >>> 13;
            g[i] &= 0x1fff;
        }
        g[9] -= 1 << 13;
        let mask = (c ^ 1) - 1;
        for (let i = 0; i < 10; i++)
            g[i] &= mask;
        mask = ~mask;
        for (let i = 0; i < 10; i++)
            h[i] = (h[i] & mask) | g[i];
        h[0] = (h[0] | (h[1] << 13)) & 0xffff;
        h[1] = ((h[1] >>> 3) | (h[2] << 10)) & 0xffff;
        h[2] = ((h[2] >>> 6) | (h[3] << 7)) & 0xffff;
        h[3] = ((h[3] >>> 9) | (h[4] << 4)) & 0xffff;
        h[4] = ((h[4] >>> 12) | (h[5] << 1) | (h[6] << 14)) & 0xffff;
        h[5] = ((h[6] >>> 2) | (h[7] << 11)) & 0xffff;
        h[6] = ((h[7] >>> 5) | (h[8] << 8)) & 0xffff;
        h[7] = ((h[8] >>> 8) | (h[9] << 5)) & 0xffff;
        let f = h[0] + pad[0];
        h[0] = f & 0xffff;
        for (let i = 1; i < 8; i++) {
            f = (((h[i] + pad[i]) | 0) + (f >>> 16)) | 0;
            h[i] = f & 0xffff;
        }
        clean(g);
    }
    update(data) {
        aexists(this);
        abytes(data);
        data = copyBytes(data);
        const { buffer, blockLen } = this;
        const len = data.length;
        for (let pos = 0; pos < len;) {
            const take = Math.min(blockLen - this.pos, len - pos);
            // Fast path: we have at least one block in input
            if (take === blockLen) {
                for (; blockLen <= len - pos; pos += blockLen)
                    this.process(data, pos);
                continue;
            }
            buffer.set(data.subarray(pos, pos + take), this.pos);
            this.pos += take;
            pos += take;
            if (this.pos === blockLen) {
                this.process(buffer, 0, false);
                this.pos = 0;
            }
        }
        return this;
    }
    destroy() {
        // `aexists(this)` guards update/digest paths, so destroy must mark the instance unusable too.
        this.destroyed = true;
        clean(this.h, this.r, this.buffer, this.pad);
    }
    digestInto(out) {
        aexists(this);
        aoutput(out, this);
        this.finished = true;
        const { buffer, h } = this;
        let { pos } = this;
        if (pos) {
            // RFC 8439 §2.5 / RFC 7539 §2.5: the final short block appends a
            // single `0x01` byte and zero-fills the remaining bytes before the
            // last multiplication step.
            buffer[pos++] = 1;
            for (; pos < 16; pos++)
                buffer[pos] = 0;
            this.process(buffer, 0, true);
        }
        this.finalize();
        let opos = 0;
        for (let i = 0; i < 8; i++) {
            out[opos++] = h[i] >>> 0;
            out[opos++] = h[i] >>> 8;
        }
    }
    digest() {
        const { buffer, outputLen } = this;
        this.digestInto(buffer);
        // Copy out before destroy() zeroes the internal buffer.
        const res = buffer.slice(0, outputLen);
        this.destroy();
        return res;
    }
}
/**
 * Poly1305 MAC from RFC 8439.
 * @param msg - Message bytes to authenticate.
 * @param key - 32-byte Poly1305 one-time key.
 * @returns 16-byte authentication tag.
 * @example
 * Authenticates one message with a one-shot Poly1305 call and a fresh key.
 *
 * ```ts
 * import { poly1305 } from '@noble/ciphers/_poly1305.js';
 * import { randomBytes } from '@noble/ciphers/utils.js';
 * const key = randomBytes(32);
 * poly1305(new Uint8Array(), key);
 * ```
 */
export const poly1305 = /* @__PURE__ */ wrapMacConstructor(32, (key) => new Poly1305(key));
