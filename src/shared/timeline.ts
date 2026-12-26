import type { Caption, Click, Clip, Mark, Zoom } from './types';

export const lengthOf = (c: Clip) => Math.max(0, c.out - c.in) / (c.speed ?? 1);
export const total = (clips: Clip[]) => clips.reduce((a, c) => a + lengthOf(c), 0);
/** Finds the clip at a moment of the timeline. `at` is the moment of its source. */
export function locate(clips: Clip[], time: number) {
  let start = 0;
  for (let index = 0; index < clips.length; index++) {
    const c = clips[index], d = lengthOf(c);
    if (time < start + d || index === clips.length - 1) { const offset = Math.min(d, Math.max(0, time - start)); return { index, start, offset, at: c.in + offset * (c.speed ?? 1) }; }
    start += d;
  }
  return null;
}
/** Where the pieces of a source are heard or seen after cutting, moving and changing the speed. */
export function place<T extends Mark>(marks: T[], clips: Clip[]) {
  const out: { mark: T; from: number; to: number }[] = [], end = total(clips);
  for (const mark of marks) if (!mark.src && mark.from < end) out.push({ mark, from: mark.from, to: Math.min(end, mark.to) });
  let start = 0;
  for (const c of clips) {
    const v = c.speed ?? 1;
    for (const mark of marks) if (mark.src === c.src) { const a = Math.max(c.in, mark.from), b = Math.min(c.out, mark.to); if (b - a > 0.04) out.push({ mark, from: start + (a - c.in) / v, to: start + (b - c.in) / v }); }
    start += lengthOf(c);
  }
  return out.sort((a, b) => a.from - b.from);
}

const smooth = (v: number) => { const x = Math.min(1, Math.max(0, v)); return x * x * (3 - 2 * x); };
/** Zoom level and centre at a moment of the timeline. The centre is the point that stays still while the picture grows. */
export function zoomAt(zooms: Zoom[], clips: Clip[], time: number) {
  const h = locate(clips, time), c = h && clips[h.index], z = c && zooms.find(q => q.src === c.src && h.at >= q.from && h.at < q.to);
  if (!z || !z.pts.length) return null;
  const ramp = Math.min(0.6, (z.to - z.from) / 2), k = 1 + (z.k - 1) * smooth(Math.min(h.at - z.from, z.to - h.at) / ramp);
  let { x, y } = z.pts[0];
  for (const p of z.pts.slice(1)) { const f = smooth((h.at - p.at + 0.5) / 0.5); x += (p.x - x) * f; y += (p.y - y) * f; }
  return { k, x, y };
}
/** One zoom for every group of clicks that are close in time. */
export function zoomsFrom(clicks: Click[], src: string, length: number, id: () => string, k = 1.8): Zoom[] {
  const groups: Click[][] = [];
  for (const c of clicks) { const g = groups[groups.length - 1], last = g?.[g.length - 1]; if (last && c.t - last.t < 3.5) g.push(c); else groups.push([c]); }
  return groups.map(g => ({ id: id(), src, from: Math.max(0, g[0].t - 0.9), to: Math.min(length, g[g.length - 1].t + 1.9), k, pts: g.map(c => ({ at: c.t, x: Math.min(1, Math.max(0, c.x)), y: Math.min(1, Math.max(0, c.y)) })) })).filter(z => z.to - z.from > 0.6);
}

export interface Span { from: number; to: number }
/** Seconds covered by each value of `loudness`. */
export const STEP = 0.02;
export function loudness(pcm: Float32Array, rate: number) {
  const n = Math.round(rate * STEP), out = new Float32Array(Math.floor(pcm.length / n));
  for (let i = 0; i < out.length; i++) { let s = 0; for (let k = i * n; k < (i + 1) * n; k++) s += pcm[k] * pcm[k]; out[i] = Math.sqrt(s / n); }
  return out;
}
/** The moments with sound above the background noise of that same recording. */
export function loud(level: Float32Array, pad = 0.15, join = 0.35): Span[] {
  const s = Float32Array.from(level).sort(), peak = s[Math.floor(s.length * 0.97)] ?? 0, floor = s[Math.floor(s.length * 0.1)] ?? 0;
  if (peak < 0.002) return [];
  const limit = Math.min(peak * 0.25, Math.max(0.003, floor * 2.5)), out: Span[] = [];
  for (let i = 0; i < level.length; i++) {
    if (level[i] < limit) continue;
    const last = out[out.length - 1];
    if (last && i * STEP - last.to < join) last.to = (i + 1) * STEP; else out.push({ from: i * STEP, to: (i + 1) * STEP });
  }
  const end = level.length * STEP, wide: Span[] = [];
  for (const x of out) {
    if (x.to - x.from < 0.1) continue;
    const a = Math.max(0, x.from - pad), b = Math.min(end, x.to + pad), last = wide[wide.length - 1];
    if (last && a <= last.to) last.to = b; else wide.push({ from: a, to: b });
  }
  return wide;
}
/** `parts` are the moments with voice inside the piece. */
export interface Piece extends Span { parts: Span[] }
/** Pieces short enough for the recognizer, cut at the quietest moment. Nearby phrases go together: with more context it makes fewer mistakes. */
export function chunks(level: Float32Array, longest = 12): Piece[] {
  const out: Span[] = [];
  for (const { from, to } of loud(level)) {
    let a = from;
    while (to - a > longest) {
      let best = a + longest, low = Infinity;
      for (let i = Math.floor((a + longest / 2) / STEP); i < (a + longest) / STEP && i < level.length; i++) { const v = (level[i - 1] ?? 0) + level[i] + (level[i + 1] ?? 0); if (v < low) { low = v; best = i * STEP; } }
      out.push({ from: a, to: best }); a = best;
    }
    out.push({ from: a, to });
  }
  const all: Piece[] = [];
  for (const s of out) { const p = all[all.length - 1]; if (p && s.from - p.to < 1.5 && s.to - p.from <= longest) { p.to = s.to; p.parts.push(s); } else all.push({ ...s, parts: [s] }); }
  return all;
}
/** Leaves out the silences of a clip that last longer than `least` seconds. */
export function withoutSilence(c: Clip, level: Float32Array, id: () => string, least = 0.7): Clip[] {
  const keep: Span[] = [];
  for (const s of loud(level)) {
    const a = Math.max(c.in, s.from), b = Math.min(c.out, s.to), last = keep[keep.length - 1];
    if (b - a < 0.1) continue;
    if (last && a - last.to < least) last.to = b; else keep.push({ from: a, to: b });
  }
  if (!keep.length) return [c];
  if (keep[0].from - c.in < least) keep[0].from = c.in;
  if (c.out - keep[keep.length - 1].to < least) keep[keep.length - 1].to = c.out;
  if (keep.length === 1 && keep[0].from === c.in && keep[0].to === c.out) return [c];
  return keep.map(s => ({ ...c, id: id(), in: s.from, out: s.to }));
}

/** Splits what was said into captions that can be read at a glance, sharing the time with voice by length. */
export function captionsOf(text: string, piece: Piece, longest = 74): (Span & { text: string })[] {
  const lines: string[] = [];
  let line = '';
  for (const w of text.trim().split(/\s+/).filter(Boolean)) {
    if (line && line.length + w.length + 1 > longest) { lines.push(line); line = ''; }
    line += (line ? ' ' : '') + w;
    if (/[.!?…]$/.test(w) && line.length > 24) { lines.push(line); line = ''; }
  }
  if (line) { if (lines.length && line.length < 10 && lines[lines.length - 1].length + line.length < longest + 8) lines[lines.length - 1] += ` ${line}`; else lines.push(line); }
  const all = lines.reduce((a, l) => a + l.length, 0) || 1;
  const { parts } = piece, voiced = parts.reduce((a, p) => a + p.to - p.from, 0);
  const at = (share: number, end: boolean) => { let left = share * voiced; for (const p of parts) { const d = p.to - p.from; if (left < d - 0.01 || (end && left <= d + 0.01)) return p.from + Math.min(d, left); left -= d; } return piece.to; };
  let said = 0;
  return lines.map(l => { const from = at(said / all, false); said += l.length; return { from, to: at(said / all, true), text: l }; });
}
const stamp = (s: number, dot: string) => { const ms = Math.round(s * 1000), p = (v: number, n = 2) => String(v).padStart(n, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${dot}${p(ms % 1000, 3)}`; };
export function subtitles(captions: Caption[], clips: Clip[], kind: 'srt' | 'vtt') {
  const dot = kind === 'srt' ? ',' : '.', l = place(captions, clips).filter(x => x.mark.text.trim());
  return (kind === 'vtt' ? 'WEBVTT\n\n' : '') + l.map((x, i) => `${i + 1}\n${stamp(x.from, dot)} --> ${stamp(x.to, dot)}\n${x.mark.text.trim()}\n`).join('\n');
}
