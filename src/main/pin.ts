import { screen, type BrowserWindow } from 'electron';
import type { Rect } from '../shared/types';
import { floating, open } from './windows';

/** Captures that stay on top of every window. */
interface Pin { win: BrowserWindow; png: Uint8Array; id: string; w: number; h: number; zoom: number; at: { x: number; y: number } }
const pins = new Map<number, Pin>();
let changed = () => {};
export const onChange = (f: () => void) => { changed = f; };
export const count = () => pins.size;
export const get = (wc: number) => { const p = pins.get(wc); return p ? { png: p.png, id: p.id } : null; };
const place = (p: Pin) => p.win.setBounds({ x: Math.round(p.at.x), y: Math.round(p.at.y), width: Math.max(24, Math.round(p.w * p.zoom)), height: Math.max(24, Math.round(p.h * p.zoom)) });
/** `where` is the place on the screen it was captured from, so that it appears over the original. */
export function add(png: Uint8Array, w: number, h: number, id: string, where?: Rect | null) {
  const d = where ? screen.getDisplayMatching({ x: Math.round(where.x), y: Math.round(where.y), width: Math.round(where.w), height: Math.round(where.h) }) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), a = d.workArea;
  const same = where && Math.abs(where.w * d.scaleFactor - w) < 3 && Math.abs(where.h * d.scaleFactor - h) < 3, dw = w / d.scaleFactor, dh = h / d.scaleFactor;
  const zoom = same ? 1 : Math.min(1, a.width * 0.6 / dw, a.height * 0.6 / dh), n = pins.size % 8 * 26;
  const at = same ? { x: where.x, y: where.y } : { x: a.x + (a.width - dw * zoom) / 2 + n, y: a.y + (a.height - dh * zoom) / 2 + n };
  const win = open('pin.html', { ...floating, width: 100, height: 100, backgroundColor: '#ffffff', hasShadow: true, title: 'WaterMirror Capture' });
  const p: Pin = { win, png, id, w: dw, h: dh, zoom, at }, key = win.webContents.id;
  pins.set(key, p); place(p);
  win.setAlwaysOnTop(true, 'floating');
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.once('ready-to-show', () => { place(p); win.showInactive(); });
  win.on('closed', () => { pins.delete(key); changed(); });
  changed();
}
export function move(wc: number, dx: number, dy: number) { const p = pins.get(wc); if (p) { p.at.x += dx; p.at.y += dy; place(p); } }
/** Zooms around the pointer, whose place inside the window goes from 0 to 1. */
export function zoom(wc: number, by: number, x: number, y: number) {
  const p = pins.get(wc);
  if (!p) return 1;
  const next = by ? Math.min(6, 9000 / Math.max(p.w, p.h), Math.max(0.1, 40 / Math.min(p.w, p.h), p.zoom * by)) : 1;
  p.at.x -= p.w * (next - p.zoom) * x; p.at.y -= p.h * (next - p.zoom) * y; p.zoom = next;
  place(p);
  return next;
}
export const fade = (wc: number, v: number) => pins.get(wc)?.win.setOpacity(Math.min(1, Math.max(0.2, v)));
export const close = (wc: number) => pins.get(wc)?.win.destroy();
export const closeAll = () => { for (const p of [...pins.values()]) p.win.destroy(); };
