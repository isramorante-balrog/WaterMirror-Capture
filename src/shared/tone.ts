// Windows composes HDR displays in linear light, where 1.0 is 80 nits and the white of normal programs sits higher.
import type { Frame } from './stitch';

/** From a half float to its value. */
export function half(h: number) {
  const s = h & 0x8000 ? -1 : 1, e = h >> 10 & 31, f = h & 1023;
  return s * (e === 0 ? f * 2 ** -24 : e === 31 ? (f ? 0 : 65504) : (1 + f / 1024) * 2 ** (e - 15));
}
const encode = (v: number) => v <= 0 ? 0 : v >= 1 ? 255 : Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
export interface Tone { white: number; byte: Uint8Array; light: Float32Array }
let last: Tone | null = null;
/** Tables for one white level, because a picture has millions of values and only 65,536 are different. */
export function tone(white: number): Tone {
  if (last?.white === white) return last;
  const byte = new Uint8Array(65536), light = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) { light[i] = half(i) / white; byte[i] = encode(light[i]); }
  return last = { white, byte, light };
}
export interface Raw { data: Uint16Array; /** Values from one row to the next. */ stride: number; w: number; h: number }
/** Quarter turns clockwise from the panel to the desktop. */
export type Turns = 0 | 1 | 2 | 3;
export interface Part { x: number; y: number; w: number; h: number }

/**
 * Turns HDR pixels into normal ones. Everything up to the white of normal programs comes out exact.
 * What is brighter keeps its hue instead of turning white or yellow. `part` is in pixels of the desktop.
 */
export function flatten(src: Raw, white: number, turns: Turns = 0, rgba = false, part?: Part): Frame {
  const side = turns & 1, W = side ? src.h : src.w, H = side ? src.w : src.h;
  const x0 = Math.max(0, Math.min(W - 1, part?.x ?? 0)), y0 = Math.max(0, Math.min(H - 1, part?.y ?? 0)), w = Math.min(W - x0, part?.w ?? W), h = Math.min(H - y0, part?.h ?? H);
  const { byte, light } = tone(white), d = src.data, out = new Uint8Array(w * h * 4), red = rgba ? 0 : 2, blue = 2 - red;
  // Where a step to the right and the first pixel of a row land in the source.
  const at = (x: number, y: number) => { const [sx, sy] = turns === 0 ? [x, y] : turns === 1 ? [y, src.h - 1 - x] : turns === 2 ? [src.w - 1 - x, src.h - 1 - y] : [src.w - 1 - y, x]; return sy * src.stride + sx * 4; };
  const step = turns === 0 ? 4 : turns === 1 ? -src.stride : turns === 2 ? -4 : src.stride;
  for (let y = 0, o = 0; y < h; y++) for (let x = 0, i = at(x0, y0 + y); x < w; x++, i += step, o += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], lr = light[r], lg = light[g], lb = light[b];
    if (lr > 1 || lg > 1 || lb > 1) {
      const top = Math.max(lr, lg, lb);
      out[o + red] = encode(lr / top); out[o + 1] = encode(lg / top); out[o + blue] = encode(lb / top);
    } else { out[o + red] = byte[r]; out[o + 1] = byte[g]; out[o + blue] = byte[b]; }
    out[o + 3] = 255;
  }
  return { w, h, data: out };
}

/**
 * Compares the same pixels of a corrected picture and of the video that the system gives, both RGBA.
 * Black and white look the same in both, so only the tones between them count. Null when there are too few to know.
 */
export function washed(right: ArrayLike<number>, video: ArrayLike<number>): boolean | null {
  const by: number[] = [];
  for (let i = 0; i + 3 < right.length; i += 4) { const a = right[i + 1]; if (a >= 40 && a <= 170) by.push(video[i + 1] / a); }
  if (by.length < 60) return null;
  return by.sort((a, b) => a - b)[by.length >> 1] > 1.12;
}
