import { describe, expect, it } from 'vitest';
import { flatten, half, washed, type Raw, type Turns } from '../../src/shared/tone';

/** To a half float, rounding to the nearest, as a graphics card does. */
function toHalf(v: number) {
  const s = v < 0 ? 0x8000 : 0; v = Math.abs(v);
  if (v < 2 ** -14) return s | Math.round(v * 2 ** 24);
  const e = Math.floor(Math.log2(v)), m = Math.round((v / 2 ** e - 1) * 1024);
  return s | ((e + 15) << 10) + m;
}
const linear = (b: number) => { const c = b / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** What Windows composes on an HDR display for pixels of a normal program. */
const screen = (px: number[][], w: number, white: number, pad = 0): Raw => {
  const h = px.length / w, stride = w * 4 + pad, data = new Uint16Array(stride * h);
  px.forEach((p, i) => { const o = Math.floor(i / w) * stride + (i % w) * 4; p.forEach((v, c) => { data[o + c] = toHalf(linear(v) * white); }); data[o + 3] = toHalf(1); });
  return { data, stride, w, h };
};
describe('HDR displays', () => {
  it('reads half floats', () => { for (const [h, v] of [[0, 0], [0x3C00, 1], [0xC000, -2], [0x4100, 2.5], [0x3555, 0.333251953125], [0x7BFF, 65504], [1, 2 ** -24]]) expect(half(h)).toBeCloseTo(v, 10); });
  it.each([80, 200, 203, 240, 480])('gives back every colour of normal programs with white at %i nits', nits => {
    const px = Array.from({ length: 256 }, (_, i) => [i, 255 - i, (i * 7) % 256]), f = flatten(screen(px, 16, nits / 80, 8), nits / 80);
    px.forEach(([r, g, b], i) => { expect([...f.data.slice(i * 4, i * 4 + 4)]).toEqual([b, g, r, 255]); });
  });
  it('keeps the hue of what is brighter than white, and drops colours outside of the range', () => {
    const d = new Uint16Array(8); [10, 5, 0, 1, -0.2, 0.5, 2.5, 1].forEach((v, i) => { d[i] = toHalf(v); });
    const f = flatten({ data: d, stride: 8, w: 2, h: 1 }, 2.5, 0, true);
    expect([...f.data.slice(0, 4)]).toEqual([255, 188, 0, 255]);
    expect(f.data[4]).toBe(0); expect(f.data[6]).toBe(255);
  });
  it('turns the panel to the desktop', () => {
    // 0 1 2 / 3 4 5
    const src = screen([0, 1, 2, 3, 4, 5].map(v => [v * 40, 0, 0]), 3, 1, 4), read = (t: Turns, part?: { x: number; y: number; w: number; h: number }) => { const f = flatten(src, 1, t, true, part); return [f.w, f.h, ...Array.from({ length: f.w * f.h }, (_, i) => f.data[i * 4] / 40)]; };
    expect(read(0)).toEqual([3, 2, 0, 1, 2, 3, 4, 5]);
    expect(read(1)).toEqual([2, 3, 3, 0, 4, 1, 5, 2]);
    expect(read(2)).toEqual([3, 2, 5, 4, 3, 2, 1, 0]);
    expect(read(3)).toEqual([2, 3, 2, 5, 1, 4, 0, 3]);
    expect(read(1, { x: 1, y: 1, w: 1, h: 2 })).toEqual([1, 2, 1, 2]);
  });
  it('knows when the video of the system is washed out', () => {
    const px = (f: (v: number) => number) => Array.from({ length: 400 }, (_, i) => { const v = f((i * 13) % 256); return [v, v, v, 255]; }).flat();
    expect(washed(px(v => v), px(v => Math.min(255, v + 3)))).toBe(false);
    expect(washed(px(v => v), px(v => Math.min(255, v * 1.5)))).toBe(true);
    expect(washed(px(v => v > 128 ? 255 : 0), px(v => v > 128 ? 255 : 0))).toBe(null);
  });
  it('is quick with a 4K picture', () => {
    const w = 3840, h = 2160, src = { data: new Uint16Array(w * h * 4).fill(0x3A00), stride: w * 4, w, h };
    flatten(src, 2.5); const t = performance.now(); flatten(src, 2.5); const ms = performance.now() - t;
    console.log(`4K: ${ms.toFixed(0)} ms`); expect(ms).toBeLessThan(1000);
  });
});
