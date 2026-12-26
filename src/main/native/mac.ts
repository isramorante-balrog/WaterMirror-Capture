import koffi from 'koffi';
import { execFileSync } from 'node:child_process';
import type { NativeWindow, Point } from '../../shared/types';
import { shortcut, type NativeApi } from './api';

// Positions of the keys on Apple keyboards.
const KEYS: Record<string, number> = { A: 0, S: 1, D: 2, F: 3, H: 4, G: 5, Z: 6, X: 7, C: 8, V: 9, B: 11, Q: 12, W: 13, E: 14, R: 15, Y: 16, T: 17, O: 31, U: 32, I: 34, P: 35, L: 37, J: 38, K: 40, N: 45, M: 46, 1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, 9: 25, 7: 26, 8: 28, 0: 29, Enter: 36, Tab: 48, Space: 49, Backspace: 51, Esc: 53, F5: 96, F6: 97, F7: 98, F3: 99, F8: 100, F9: 101, F11: 103, F10: 109, F12: 111, Insert: 114, Home: 115, PageUp: 116, Delete: 117, F4: 118, End: 119, F2: 120, PageDown: 121, F1: 122, Left: 123, Right: 124, Down: 125, Up: 126 };
const LIST = `ObjC.import('CoreGraphics');ObjC.import('Foundation');
JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17,0))).filter(w=>w.kCGWindowLayer===0&&w.kCGWindowAlpha>0).map(w=>({id:String(w.kCGWindowNumber),title:w.kCGWindowName||'',app:w.kCGWindowOwnerName||'',x:w.kCGWindowBounds.X,y:w.kCGWindowBounds.Y,w:w.kCGWindowBounds.Width,h:w.kCGWindowBounds.Height})))`;
export function mac(): NativeApi {
  const cg = koffi.load('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices');
  const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
  koffi.struct('CGPoint', { x: 'double', y: 'double' });
  const CFRelease = cf.func('void CFRelease(void *o)');
  const down = cg.func('bool CGEventSourceButtonState(int32 state, uint32 button)');
  const key = cg.func('bool CGEventSourceKeyState(int32 state, uint16 key)'), flags = cg.func('uint64 CGEventSourceFlagsState(int32 state)');
  const create = cg.func('void *CGEventCreate(void *src)');
  const location = cg.func('CGPoint CGEventGetLocation(void *e)');
  const warp = cg.func('int32 CGWarpMouseCursorPosition(CGPoint p)');
  const wheel = cg.func('void *CGEventCreateScrollWheelEvent2(void *src, uint32 units, uint32 count, int32 a, int32 b, int32 c)');
  const post = cg.func('void CGEventPost(uint32 tap, void *e)');
  return {
    windows: () => JSON.parse(execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', LIST], { encoding: 'utf8', timeout: 4000 })) as NativeWindow[],
    cursor: () => null,
    scroll: (x, y, ticks, axis) => {
      warp({ x, y });
      const e = wheel(null, 0, 2, axis === 'y' ? -ticks * 80 : 0, axis === 'x' ? -ticks * 80 : 0, 0) as bigint | null;
      if (!e) return false;
      post(0, e); CFRelease(e);
      return true;
    },
    buttons: () => (down(0, 0) ? 1 : 0) | (down(0, 1) ? 2 : 0),
    position: (): Point | null => { const e = create(null) as bigint | null; if (!e) return null; const p = location(e) as Point; CFRelease(e); return p; },
    keys: () => { const f = Number(flags(0)), on = (bit: number) => (f & 1 << bit) !== 0; return shortcut({ shift: on(17), ctrl: on(18), alt: on(19), meta: on(20) }, n => key(0, KEYS[n]) as boolean, true); },
    element: () => null,
  };
}
