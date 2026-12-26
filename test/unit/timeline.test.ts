import { describe, expect, it } from 'vitest';
import { Stretch } from '../../src/shared/stretch';
import { captionsOf, chunks, locate, loud, loudness, place, subtitles, total, withoutSilence, zoomAt, zoomsFrom } from '../../src/shared/timeline';
import type { Clip } from '../../src/shared/types';

const RATE = 16000;
let n = 0;
const id = () => String(++n);
/** A tone during the given spans and faint noise elsewhere. */
const sound = (length: number, on: [number, number][]) => Float32Array.from({ length: length * RATE }, (_, i) => { const t = i / RATE; return on.some(([a, b]) => t >= a && t < b) ? 0.3 * Math.sin(i * 0.2) : 0.0005 * Math.sin(i * 1.7); });
const clip = (a: number, b: number, more: Partial<Clip> = {}): Clip => ({ id: id(), src: 'x/video.mp4', kind: 'video', in: a, out: b, ...more });

describe('timeline', () => {
  it('counts the speed of each clip', () => {
    const l = [clip(0, 4, { speed: 2 }), clip(10, 12)];
    expect(total(l)).toBe(4);
    expect(locate(l, 1)).toMatchObject({ index: 0, at: 2 });
    expect(locate(l, 3)).toMatchObject({ index: 1, start: 2, at: 11 });
  });
  it('moves captions with the cuts', () => {
    const l = [clip(5, 6), clip(0, 2, { speed: 2 })], c = [{ id: 'a', src: 'x/video.mp4', from: 1, to: 1.6, text: 'hola' }, { id: 'b', src: 'x/video.mp4', from: 3, to: 4, text: 'cut' }, { id: 'c', src: '', from: 0.2, to: 9, text: 'voz' }];
    const p = place(c, l);
    expect(p.map(x => x.mark.id)).toEqual(['c', 'a']);
    expect(p[1].from).toBeCloseTo(1.5); expect(p[1].to).toBeCloseTo(1.8); expect(p[0].to).toBe(2);
    expect(subtitles(c, l, 'srt')).toBe('1\n00:00:00,200 --> 00:00:02,000\nvoz\n\n2\n00:00:01,500 --> 00:00:01,800\nhola\n');
    expect(subtitles(c, l, 'vtt')).toMatch(/^WEBVTT\n\n1\n00:00:00\.200/);
  });
});
describe('sound', () => {
  it('finds speech and ignores the background', () => {
    const l = loud(loudness(sound(6, [[1, 2], [4, 5]]), RATE));
    expect(l).toHaveLength(2); expect(l[0].from).toBeCloseTo(0.85, 1); expect(l[1].to).toBeCloseTo(5.15, 1);
  });
  it('treats steady sound as sound and nothing as silence', () => {
    expect(loud(loudness(sound(3, [[0, 3]]), RATE))).toHaveLength(1);
    expect(loud(loudness(new Float32Array(RATE * 3), RATE))).toEqual([]);
  });
  it('removes silences', () => {
    const level = loudness(sound(9, [[1, 2], [2.4, 3], [6, 7]]), RATE), l = withoutSilence(clip(0, 9), level, id);
    expect(l.map(c => [+c.in.toFixed(1), +c.out.toFixed(1)])).toEqual([[0.8, 3.2], [5.8, 7.2]].map(([a, b]) => [expect.closeTo(a, 0), expect.closeTo(b, 0)]));
    const quiet = clip(0, 3); expect(withoutSilence(quiet, loudness(new Float32Array(RATE * 3), RATE), id)).toEqual([quiet]);
  });
  it('cuts long speech into pieces without losing any of it', () => {
    const c = chunks(loudness(sound(40, [[0, 40]]), RATE));
    expect(c.length).toBeGreaterThan(3);
    c.forEach((x, i) => { expect(x.to - x.from).toBeLessThanOrEqual(12.01); if (i) expect(x.from).toBeCloseTo(c[i - 1].to); });
    expect(c[c.length - 1].to).toBeCloseTo(40, 0);
  });
  it('joins nearby phrases and keeps far ones apart', () => { const c = chunks(loudness(sound(20, [[1, 2], [3, 4], [9, 10]]), RATE)); expect(c).toHaveLength(2); expect(c[0].parts).toHaveLength(2); });
  it('changes the speed and keeps the pitch', () => {
    for (const speed of [0.5, 1.5, 3]) {
      const s = new Stretch(speed, 1), out: number[] = [], f = 440;
      for (let k = 0; k < 40; k++) out.push(...s.push([Float32Array.from({ length: 6000 }, (_, i) => Math.sin((k * 6000 + i) / 48000 * f * 2 * Math.PI))])[0]);
      expect(out.length / (240000 / speed)).toBeCloseTo(1, 1);
      let cross = 0; for (let i = 1; i < out.length; i++) if (out[i - 1] < 0 && out[i] >= 0) cross++;
      expect(Math.abs(cross / (out.length / 48000) - f)).toBeLessThan(6);
    }
  });
});
describe('captions and zoom', () => {
  it('splits text by sentences and shares the time', () => {
    const l = captionsOf('Bienvenidos a este tutorial de prueba. Hoy vamos a capturar la pantalla de la computadora y a explicar cada paso con calma para todos.', { from: 2, to: 10, parts: [{ from: 2, to: 4 }, { from: 6, to: 10 }] });
    expect(l.every((x, i) => x.to > x.from && (!i || x.from >= l[i - 1].to))).toBe(true);
    expect(l[0].text).toBe('Bienvenidos a este tutorial de prueba.'); expect(l[0].from).toBe(2); expect(l[l.length - 1].to).toBeCloseTo(10);
    expect(Math.max(...l.map(x => x.text.length))).toBeLessThanOrEqual(82); expect(captionsOf('  ', { from: 0, to: 1, parts: [] })).toEqual([]);
  });
  it('groups clicks and follows them', () => {
    const z = zoomsFrom([{ t: 2, x: .2, y: .2 }, { t: 4, x: .8, y: .6 }, { t: 12, x: .5, y: .5 }], 'x/video.mp4', 13, id), l = [clip(0, 13)];
    expect(z).toHaveLength(2); expect(z[1].to).toBe(13);
    expect(zoomAt(z, l, 0.5)).toBeNull(); expect(zoomAt(z, l, 2.2)).toMatchObject({ k: 1.8, x: .2 }); expect(zoomAt(z, l, 4.5)!.x).toBeCloseTo(.8); expect(zoomAt(z, l, z[0].from + 0.001)!.k).toBeCloseTo(1, 2);
  });
});
