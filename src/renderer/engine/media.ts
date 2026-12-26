import { ALL_FORMATS, AudioBufferSink, AudioSample, AudioSampleSource, BlobSource, canEncodeAudio, canEncodeVideo, Conversion, Input, Mp4OutputFormat, Output, QUALITY_HIGH, QUALITY_LOW, QUALITY_MEDIUM, StreamTarget, UrlSource, VideoSample, VideoSampleSink, VideoSampleSource, type StreamTargetChunk } from 'mediabunny';
import { Stretch } from '../../shared/stretch';
import { lengthOf, place, total, zoomAt } from '../../shared/timeline';
import type { Caption, Clip, Zoom } from '../../shared/types';
import { call, libUrl } from '../bridge';
import { canvas, context, decode } from './assets';

export const RATE = 48000;
export const QUALITY = { high: QUALITY_HIGH, medium: QUALITY_MEDIUM, low: QUALITY_LOW };
export type Quality = keyof typeof QUALITY;
/** Writes a file on disk as it is produced, so length does not depend on memory. */
export const fileTarget = (handle: number) => new StreamTarget(new WritableStream<StreamTargetChunk>({ write: c => call('out:write', handle, c.position, c.data) }), { chunked: true, chunkSize: 1 << 20 });
export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
/** Keeps the size inside what every encoder and player accepts. */
export function fitSize(w: number, h: number, max = 3840) { const k = Math.min(1, max / Math.max(w, h)); return { w: even(w * k), h: even(h * k) }; }
export async function codecs(width: number, height: number) {
  const o = { width, height, quality: QUALITY_HIGH };
  const video = await canEncodeVideo('avc', o) ? 'avc' as const : await canEncodeVideo('vp9', o) ? 'vp9' as const : null;
  if (!video) throw new Error('This computer cannot encode video of that size');
  return { video, audio: await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: RATE, quality: QUALITY_HIGH }) ? 'aac' as const : 'opus' as const };
}
const input = (url: string) => new Input({ formats: ALL_FORMATS, source: new UrlSource(url) });
export async function probe(url: string) {
  const i = input(url);
  try {
    const v = await i.getPrimaryVideoTrack();
    if (!v) throw new Error('No video track');
    return { w: await v.getDisplayWidth(), h: await v.getDisplayHeight(), duration: await i.computeDuration(), audio: !!await i.getPrimaryAudioTrack() };
  } finally { i.dispose(); }
}
/** Copies a recording into a regular file, without encoding again. */
export async function remux(id: string, from: string, to: string) {
  const i = input(libUrl(id, from)), out = await call<number>('out:library', id, to);
  try {
    const c = await Conversion.init({ input: i, output: new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: fileTarget(out) }), showWarnings: false });
    await c.execute();
    await call('out:close', out, true);
  } catch (e) { await call('out:close', out, false); throw e; } finally { i.dispose(); }
}

export const srcUrl = (c: Clip) => { const [id, file] = c.src.split('/'); return libUrl(id, file); };
/** Everything that is seen in the final video. `burn` writes the captions on the picture. */
export interface Cut { clips: Clip[]; zooms: Zoom[]; captions: Caption[]; burn: boolean }
type View = { k: number; x: number; y: number } | null;
type Draw = (c: CanvasRenderingContext2D, w: number, h: number, view: View) => void;
function contain(c: CanvasRenderingContext2D, w: number, h: number, view: View, sw: number, sh: number, put: (x: number, y: number, w: number, h: number) => void) {
  const k = Math.min(w / sw, h / sh), dw = sw * k, dh = sh * k;
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h); c.imageSmoothingQuality = 'high'; const x = (w - dw) / 2, y = (h - dh) / 2;
  if (!view) { put(x, y, dw, dh); return; }
  c.save(); c.beginPath(); c.rect(x, y, dw, dh); c.clip();
  put(x - dw * view.x * (view.k - 1), y - dh * view.y * (view.k - 1), dw * view.k, dh * view.k); c.restore();
}
/** Captions at the bottom, in up to three lines that fit the width. */
function subtitle(c: CanvasRenderingContext2D, w: number, h: number, text: string) {
  const size = Math.max(13, Math.min(w * 0.036, h * 0.055)), lines: string[] = [];
  c.save(); c.font = `600 ${size}px "Hanken Grotesk Variable", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const word of text.trim().split(/\s+/)) { const l = lines[lines.length - 1]; if (l !== undefined && c.measureText(`${l} ${word}`).width < w * 0.84) lines[lines.length - 1] = `${l} ${word}`; else lines.push(word); }
  const a = Math.max(...lines.map(l => c.measureText(l).width)) + size * 1.1, b = lines.length * size * 1.3 + size * 0.5, y = h - b - h * 0.05;
  c.fillStyle = 'rgba(12,16,19,.8)'; c.beginPath(); c.roundRect((w - a) / 2, y, a, b, size * 0.3); c.fill();
  c.fillStyle = '#fff'; lines.forEach((l, i) => c.fillText(l, w / 2, y + size * (0.9 + i * 1.3), w * 0.94)); c.restore();
}
function painter(cut: Cut) {
  const l = cut.burn ? place(cut.captions, cut.clips).filter(x => x.mark.text.trim()) : [];
  return (f: { time: number; draw: Draw }, c: CanvasRenderingContext2D, w: number, h: number) => { f.draw(c, w, h, zoomAt(cut.zooms, cut.clips, f.time)); const s = l.find(x => f.time >= x.from && f.time < x.to); if (s) subtitle(c, w, h, s.mark.text); };
}
/** Every frame of the timeline at a steady rate, in order. */
async function* frames(clips: Clip[], fps: number): AsyncGenerator<{ time: number; draw: Draw }> {
  let start = 0, n = 0;
  for (const clip of clips) {
    const end = start + lengthOf(clip), times: number[] = [];
    for (; n / fps < end - 1e-6; n++) times.push(n / fps);
    if (clip.kind === 'image') {
      const img = await decode(await (await fetch(srcUrl(clip))).blob());
      for (const time of times) yield { time, draw: (c, w, h, v) => contain(c, w, h, v, img.width, img.height, (x, y, a, b) => c.drawImage(img, x, y, a, b)) };
      img.close();
    } else {
      const i = input(srcUrl(clip)), track = await i.getPrimaryVideoTrack();
      try {
        if (!track) throw new Error('No video track');
        const first = await track.getFirstTimestamp(), sink = new VideoSampleSink(track);
        let k = 0, last: VideoSample | null = null;
        for await (const s of sink.samplesAtTimestamps(times.map(x => Math.max(first, (x - start) * (clip.speed ?? 1) + clip.in)))) {
          if (s) { last?.close(); last = s; }
          const cur: VideoSample | null = last;
          yield { time: times[k++], draw: (c, w, h, v) => { if (cur) contain(c, w, h, v, cur.displayWidth, cur.displayHeight, (x, y, a, b) => cur.draw(c, x, y, a, b)); } };
        }
        last?.close();
      } finally { i.dispose(); }
    }
    start = end;
  }
}
/** Adds a sound to the mix, converting its rate and channels. */
type Sound = Pick<AudioBuffer, 'sampleRate' | 'duration' | 'numberOfChannels' | 'getChannelData'>;
function blend(mix: Float32Array[], from: number, b: Sound, at: number, lo: number, hi: number, gain: number) {
  const k = b.sampleRate / RATE, first = Math.max(from, Math.ceil(Math.max(at, lo) * RATE)), end = Math.min(from + mix[0].length, Math.floor(Math.min(at + b.duration, hi) * RATE));
  for (let ch = 0; ch < 2; ch++) {
    const src = b.getChannelData(Math.min(ch, b.numberOfChannels - 1)), out = mix[ch];
    for (let i = first; i < end; i++) { const p = (i / RATE - at) * RATE * k, q = Math.floor(p), f = p - q; if (q >= 0 && q < src.length) out[i - from] += ((src[q] ?? 0) * (1 - f) + (src[q + 1] ?? src[q]) * f) * gain; }
  }
}
/** The sound of a clip at another speed, with its original pitch. Times count from the start of the clip. */
async function* stretched(it: AsyncIterable<{ buffer: Sound; timestamp: number }>, from: number, to: number, speed: number) {
  const st = new Stretch(speed), size = RATE / 2;
  let keep: { buffer: Sound; timestamp: number }[] = [], pos = 0, out = 0;
  const flush = (until: number) => {
    const parts: { buffer: Sound; timestamp: number }[] = [];
    while (pos + size <= until * RATE) {
      const mix = [new Float32Array(size), new Float32Array(size)];
      for (const k of keep) blend(mix, pos, k.buffer, k.timestamp - from, 0, to - from, 1);
      pos += size; keep = keep.filter(k => (k.timestamp - from + k.buffer.duration) * RATE > pos);
      const ch = st.push(mix), n = ch[0].length;
      if (n) { parts.push({ buffer: { sampleRate: RATE, duration: n / RATE, numberOfChannels: 2, getChannelData: c => ch[c] as Float32Array<ArrayBuffer> }, timestamp: out / RATE }); out += n; }
    }
    return parts;
  };
  for await (const b of it) { yield* flush(b.timestamp - from); keep.push(b); }
  // Two blocks of silence push out what the changer still holds.
  yield* flush(to - from + 1.5);
}
async function* sounds(clips: Clip[], narration: Blob | null) {
  let start = 0;
  const all: { at: number; lo: number; hi: number; it: AsyncIterator<{ buffer: Sound; timestamp: number }>; next: { buffer: Sound; timestamp: number } | null; in: Input }[] = [];
  const open = async (i: Input, at: number, lo: number, hi: number, a: number, b?: number, speed = 1) => {
    const t = await i.getPrimaryAudioTrack();
    if (!t || !await t.canDecode()) { i.dispose(); return; }
    const src = new AudioBufferSink(t).buffers(a, b), it: AsyncIterator<{ buffer: Sound; timestamp: number }> = speed === 1 ? src : stretched(src, a, b!, speed), f = await it.next();
    all.push({ at, lo, hi, it, next: f.done ? null : f.value, in: i });
  };
  for (const c of clips) { const end = start + lengthOf(c); if (c.kind === 'video' && !c.mute) { const v = c.speed ?? 1; await open(input(srcUrl(c)), v === 1 ? start - c.in : start, start, end, c.in, c.out, v); } start = end; }
  if (narration) await open(new Input({ formats: ALL_FORMATS, source: new BlobSource(narration) }), 0, 0, start, 0);
  if (!all.length) return;
  const size = RATE / 2, count = Math.ceil(start * RATE);
  let keep: { b: Sound; at: number; lo: number; hi: number }[] = [];
  try {
    for (let from = 0; from < count; from += size) {
      const n = Math.min(size, count - from), mix = [new Float32Array(n), new Float32Array(n)], until = (from + n) / RATE;
      for (const s of all) while (s.next && s.at + s.next.timestamp < until) {
        keep.push({ b: s.next.buffer, at: s.at + s.next.timestamp, lo: s.lo, hi: s.hi });
        const r = await s.it.next(); s.next = r.done ? null : r.value;
      }
      for (const k of keep) blend(mix, from, k.b, k.at, k.lo, k.hi, 1);
      keep = keep.filter(k => k.at + k.b.duration > until);
      const data = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { data[i] = Math.max(-1, Math.min(1, mix[0][i])); data[n + i] = Math.max(-1, Math.min(1, mix[1][i])); }
      yield new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: from / RATE });
    }
  } finally { for (const s of all) { await s.it.return?.(); s.in.dispose(); } }
}
/** The whole sound of a file in one channel at 16 kHz, for the recognizer and the search of silences. */
export async function speechOf(src: string | Blob, signal?: AbortSignal) {
  const i = typeof src === 'string' ? input(src) : new Input({ formats: ALL_FORMATS, source: new BlobSource(src) }), R = 16000;
  try {
    const track = await i.getPrimaryAudioTrack();
    if (!track || !await track.canDecode()) return null;
    let out = new Float32Array(R * 60), end = 0;
    for await (const { buffer: b, timestamp } of new AudioBufferSink(track).buffers()) {
      signal?.throwIfAborted();
      const k = b.sampleRate / R, from = Math.max(0, Math.ceil(timestamp * R)), to = Math.floor((timestamp + b.duration) * R), ch = Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
      if (to > out.length) { const more = new Float32Array(Math.max(to, out.length * 2)); more.set(out); out = more; }
      for (let n = from; n < to; n++) {
        const a = Math.max(0, Math.floor((n / R - timestamp) * b.sampleRate)), z = Math.min(b.length, Math.max(a + 1, Math.floor(a + k)));
        let v = 0; for (const c of ch) for (let q = a; q < z; q++) v += c[q];
        out[n] = z > a ? v / (z - a) / ch.length : 0;
      }
      end = Math.max(end, to);
    }
    return out.slice(0, end);
  } finally { i.dispose(); }
}
export interface RenderOptions { w: number; h: number; fps: number; quality: Quality; progress: (v: number) => void; signal: AbortSignal; narration: Blob | null }
/** Produces one video from the whole timeline. */
export async function renderVideo(cut: Cut, handle: number, o: RenderOptions) {
  const clips = cut.clips, paint = painter(cut), c = canvas(o.w, o.h), q = context(c), codec = await codecs(o.w, o.h), length = total(clips);
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: fileTarget(handle) });
  const video = new VideoSampleSource({ codec: codec.video, quality: QUALITY[o.quality], keyFrameInterval: 2 });
  output.addVideoTrack(video, { frameRate: o.fps });
  const track = sounds(clips, o.narration), first = await track.next();
  const audio = first.done ? null : new AudioSampleSource({ codec: codec.audio, quality: QUALITY_HIGH });
  if (audio) output.addAudioTrack(audio);
  await output.start();
  try {
    let sound = first.done ? null : first.value;
    // Both tracks advance together, so that neither waits in memory for the other.
    const feed = async (until: number) => { while (audio && sound && sound.timestamp < until) { await audio.add(sound); sound.close(); const n = await track.next(); sound = n.done ? null : n.value; } };
    for await (const f of frames(clips, o.fps)) {
      o.signal.throwIfAborted();
      paint(f, q, o.w, o.h);
      const s = new VideoSample(c, { timestamp: f.time, duration: 1 / o.fps });
      await video.add(s); s.close();
      await feed(f.time + 1);
      o.progress(f.time / length);
    }
    await feed(Infinity);
    await output.finalize();
  } catch (e) { await output.cancel(); throw e; } finally { await track.return(undefined); }
}
export async function renderGif(cut: Cut, o: Omit<RenderOptions, 'quality' | 'narration'>): Promise<Uint8Array> {
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc') as { GIFEncoder: () => { writeFrame: (i: Uint8Array, w: number, h: number, x: object) => void; finish: () => void; bytes: () => Uint8Array }; quantize: (d: Uint8ClampedArray, n: number, x?: object) => number[][]; applyPalette: (d: Uint8ClampedArray, p: number[][], f?: string) => Uint8Array };
  const clips = cut.clips, paint = painter(cut), gif = GIFEncoder(), c = canvas(o.w, o.h), q = context(c, true), length = total(clips);
  let prev: Uint8ClampedArray | null = null, held: { i: Uint8Array; p: number[][]; clear?: number; from: number } | null = null, end = 0;
  const flush = (until: number) => { if (held) gif.writeFrame(held.i, o.w, o.h, { palette: held.p, delay: Math.round((until - held.from) * 100) * 10, transparent: held.clear !== undefined, transparentIndex: held.clear ?? 0, dispose: 1 }); };
  for await (const f of frames(clips, o.fps)) {
    o.signal.throwIfAborted();
    paint(f, q, o.w, o.h);
    const d = q.getImageData(0, 0, o.w, o.h).data;
    end = f.time + 1 / o.fps;
    let changed = !prev;
    const same = new Uint8Array(o.w * o.h);
    if (prev) for (let i = 0, k = 0; i < d.length; i += 4, k++) { if (Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]) < 9) same[k] = 1; else changed = true; }
    // Still moments become one long frame, and equal pixels are left out: screen recordings shrink a lot.
    if (changed) {
      flush(f.time);
      const p = quantize(d, 255, { format: 'rgb444' }), i = applyPalette(d, p, 'rgb444');
      if (prev) { p.push([0, 0, 0]); for (let k = 0; k < same.length; k++) if (same[k]) i[k] = p.length - 1; }
      held = { i, p, clear: prev ? p.length - 1 : undefined, from: f.time };
      if (prev) { for (let k = 0; k < same.length; k++) if (!same[k]) prev.set(d.subarray(k * 4, k * 4 + 4), k * 4); } else prev = d;
    }
    o.progress(f.time / length);
  }
  flush(end); gif.finish();
  return gif.bytes();
}
