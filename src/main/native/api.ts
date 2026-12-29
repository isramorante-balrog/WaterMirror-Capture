import type { Frame } from '../../shared/stitch';
import type { NativeWindow, Point, Rect } from '../../shared/types';
/** `nits` is the brightness of the white of normal programs, or 0 when it is not known. */
export interface ScreenInfo { rect: Rect; hdr: boolean; nits: number }
export interface CursorImage { w: number; h: number; hx: number; hy: number; rgba: Uint8Array }
export interface ElementInfo { name: string; type: string; x: number; y: number; w: number; h: number }
/** Every coordinate is in the units of the system: physical pixels on Windows and Linux, points on macOS. */
/** Keys that say nothing about what is being written, and the only ones shown without Ctrl, Alt, Win or Cmd. */
export const SPECIAL = ['Enter', 'Esc', 'Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Left', 'Up', 'Right', 'Down', ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)];
export const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'];
/** `mods` that only write other characters, such as Shift or AltGr, do not count as a shortcut. */
export function shortcut(mods: { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; altgr?: boolean }, down: (name: string) => boolean, mac = false): string[] {
  if (mods.altgr) return [];
  const strong = mods.ctrl || mods.meta || (mods.alt && !mac), key = SPECIAL.find(down) ?? (strong ? [...LETTERS, 'Space'].find(down) : undefined);
  if (!key) return [];
  return [mods.ctrl && 'Ctrl', mods.meta && (mac ? 'Cmd' : 'Win'), mods.alt && (mac ? 'Option' : 'Alt'), mods.shift && 'Shift', key].filter((x): x is string => !!x);
}
export interface NativeApi {
  /** Top window first. */
  windows(): NativeWindow[];
  cursor(): CursorImage | null;
  /** Positive ticks move the content towards its end. */
  scroll(x: number, y: number, ticks: number, axis: 'x' | 'y'): boolean;
  /** Bit 1 is the left button, bit 2 the right one. */
  buttons(): number;
  position(): Point | null;
  /** The shortcut or special key that is down, such as ['Ctrl', 'C']. Plain typing gives an empty list. */
  keys(): string[];
  element(x: number, y: number): ElementInfo | null;
  screens?(): ScreenInfo[];
  /** The picture of an HDR display with its colours corrected, or null when the usual capture is right. With `onlyNew`, one that did not change comes empty. */
  screen?(at: Rect, part: Rect | undefined, rgba: boolean, onlyNew: boolean, force: boolean): Frame | null;
}
