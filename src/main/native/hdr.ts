// HDR displays on Windows. The usual capture cuts everything above 80 nits, so the desktop comes out washed out.
// Here Windows hands over the picture in floating point, with nothing cut, and it is converted with the white level of the display.
import koffi from 'koffi';
import type { Frame } from '../../shared/stitch';
import { flatten, type Part, type Turns } from '../../shared/tone';
import type { Rect } from '../../shared/types';
import type { ScreenInfo } from './api';

type P = bigint;
type Out = (P | null)[];
const FP16 = 10, BGRA8 = 87, HDR10 = 12, TIMEOUT = 0x887A0027;
const guid = (s: string) => { const b = Buffer.from(s.replace(/-/g, ''), 'hex'); b.subarray(0, 4).reverse(); b.subarray(4, 6).reverse(); b.subarray(6, 8).reverse(); return b; };
const text = (b: Buffer, at: number) => b.toString('utf16le', at, at + 64).split('\0')[0];

export function hdr() {
  const user = koffi.load('user32.dll'), dxgi = koffi.load('dxgi.dll'), d3d = koffi.load('d3d11.dll');
  const CreateFactory = dxgi.func('int32 __stdcall CreateDXGIFactory1(void *iid, _Out_ void **out)');
  const CreateDevice = d3d.func('int32 __stdcall D3D11CreateDevice(void *adapter, int type, void *sw, uint32 flags, void *levels, uint32 n, uint32 sdk, _Out_ void **device, _Out_ uint32 *level, _Out_ void **context)');
  const Sizes = user.func('int32 __stdcall GetDisplayConfigBufferSizes(uint32 flags, _Out_ uint32 *paths, _Out_ uint32 *modes)');
  const Query = user.func('int32 __stdcall QueryDisplayConfig(uint32 flags, _Inout_ uint32 *np, void *paths, _Inout_ uint32 *nm, void *modes, void *topology)');
  const Info = user.func('int32 __stdcall DisplayConfigGetDeviceInfo(void *packet)');
  const Release = koffi.proto('uint32 __stdcall HdrRelease(void *self)');
  const Ask = koffi.proto('int32 __stdcall HdrQueryInterface(void *self, void *iid, _Out_ void **out)');
  const Enum = koffi.proto('int32 __stdcall HdrEnum(void *self, uint32 i, _Out_ void **out)');
  const Yes = koffi.proto('int32 __stdcall HdrIsCurrent(void *self)');
  const Desc = koffi.proto('int32 __stdcall HdrGetDesc(void *self, void *desc)');
  const Describe = koffi.proto('void __stdcall HdrDescribe(void *self, void *desc)');
  const Duplicate = koffi.proto('int32 __stdcall HdrDuplicateOutput1(void *self, void *device, uint32 flags, uint32 n, void *formats, _Out_ void **out)');
  const Acquire = koffi.proto('int32 __stdcall HdrAcquireNextFrame(void *self, uint32 ms, void *info, _Out_ void **res)');
  const Done = koffi.proto('int32 __stdcall HdrReleaseFrame(void *self)');
  const Texture = koffi.proto('int32 __stdcall HdrCreateTexture2D(void *self, void *desc, void *data, _Out_ void **out)');
  const Copy = koffi.proto('void __stdcall HdrCopyResource(void *self, void *to, void *from)');
  const Map_ = koffi.proto('int32 __stdcall HdrMap(void *self, void *res, uint32 sub, uint32 type, uint32 flags, void *mapped)');
  const Unmap = koffi.proto('void __stdcall HdrUnmap(void *self, void *res, uint32 sub)');
  const slot = (o: P, i: number) => koffi.decode(koffi.decode(o, 'void *') as P, i * 8, 'void *') as P;
  const free = (o: P | null | undefined) => { if (o) koffi.call(slot(o, 2), Release, o); };
  const ok = (hr: number, what: string) => { if (hr < 0) throw new Error(`${what} ${(hr >>> 0).toString(16)}`); };
  const as = (o: P, iid: string) => { const out: Out = [null]; return koffi.call(slot(o, 0), Ask, o, guid(iid), out) === 0 ? out[0] : null; };

  /** Brightness of the white of normal programs on each display, in units of 80 nits. */
  const whites = () => {
    const found = new Map<string, number>(), np = [0], nm = [0];
    if (Sizes(2, np, nm) !== 0 || !np[0]) return found;
    const paths = Buffer.alloc(np[0] * 72), modes = Buffer.alloc(Math.max(1, nm[0]) * 64);
    if (Query(2, np, paths, nm, modes, null) !== 0) return found;
    const ask = (type: number, size: number, from: Buffer) => { const b = Buffer.alloc(size); b.writeUInt32LE(type, 0); b.writeUInt32LE(size, 4); from.copy(b, 8); return Info(b) === 0 ? b : null; };
    for (let i = 0; i < np[0]; i++) {
      const p = paths.subarray(i * 72, i * 72 + 72), name = ask(1, 84, p.subarray(0, 12)), level = ask(11, 24, p.subarray(20, 32));
      if (name && level) found.set(text(name, 20), level.readUInt32LE(20) / 1000);
    }
    return found;
  };

  interface Output { name: string; rect: Rect; hdr: boolean; turns: Turns; adapter: P; output: P }
  let factory: P | null = null, outputs: Output[] = [];
  const forget = () => { for (const o of outputs) { free(o.output); free(o.adapter); } outputs = []; free(factory); factory = null; };
  const scan = () => {
    if (factory && koffi.call(slot(factory, 13), Yes, factory)) return outputs;
    close(); forget();
    const out: Out = [null];
    ok(CreateFactory(guid('770aae78-f26f-4dba-a829-253c83d1b387'), out) as number, 'CreateDXGIFactory1');
    factory = out[0]!;
    for (let a = 0; a < 16; a++) {
      const ad: Out = [null];
      if (koffi.call(slot(factory, 12), Enum, factory, a, ad) !== 0) break;
      for (let i = 0; i < 16; i++) {
        const raw: Out = [null];
        if (koffi.call(slot(ad[0]!, 7), Enum, ad[0], i, raw) !== 0) break;
        // Windows 10 1703 or later.
        const six = as(raw[0]!, '068346e8-aaec-4b84-add7-137f513f77a1'), d = Buffer.alloc(160);
        free(raw[0]);
        if (!six) continue;
        if (koffi.call(slot(six, 27), Desc, six, d) !== 0 || !d.readInt32LE(80)) { free(six); continue; }
        const x = d.readInt32LE(64), y = d.readInt32LE(68);
        koffi.call(slot(ad[0]!, 1), Release, ad[0]); // AddRef has the same shape.
        outputs.push({ name: text(d, 0), rect: { x, y, w: d.readInt32LE(72) - x, h: d.readInt32LE(76) - y }, hdr: d.readUInt32LE(100) === HDR10, turns: Math.max(0, d.readInt32LE(84) - 1) % 4 as Turns, adapter: ad[0]!, output: six });
      }
      free(ad[0]);
    }
    return outputs;
  };
  const find = (r: Rect) => { const x = r.x + r.w / 2, y = r.y + r.h / 2; return scan().find(o => x >= o.rect.x && y >= o.rect.y && x < o.rect.x + o.rect.w && y < o.rect.y + o.rect.h); };

  interface Open { name: string; device: P; context: P; dup: P; staging: P | null; w: number; h: number; white: number; whiteAt: number }
  const opened = new Map<string, Open>();
  const shut = (s: Open) => { opened.delete(s.name); free(s.staging); free(s.dup); free(s.context); free(s.device); };
  const close = () => { for (const s of [...opened.values()]) shut(s); };
  let idle: NodeJS.Timeout | null = null;
  const open = (o: Output): Open => {
    const had = opened.get(o.name);
    if (had) return had;
    const device: Out = [null], context: Out = [null], dup: Out = [null];
    ok(CreateDevice(o.adapter, 0, null, 0x20, null, 0, 7, device, [0], context) as number, 'D3D11CreateDevice');
    // Only floating point is asked for: Windows converts whatever the desktop uses.
    const formats = Buffer.alloc(4); formats.writeUInt32LE(FP16);
    const hr = koffi.call(slot(o.output, 26), Duplicate, o.output, device[0], 0, 1, formats, dup) as number;
    if (hr < 0) { free(context[0]); free(device[0]); ok(hr, 'DuplicateOutput1'); }
    const s: Open = { name: o.name, device: device[0]!, context: context[0]!, dup: dup[0]!, staging: null, w: 0, h: 0, white: 1, whiteAt: 0 };
    opened.set(o.name, s);
    return s;
  };
  /** Brings the newest picture to memory that can be read. Returns false when nothing changed since the last one. */
  const refresh = (s: Open): boolean => {
    const until = Date.now() + 1000;
    for (;;) {
      const info = Buffer.alloc(48), res: Out = [null], hr = koffi.call(slot(s.dup, 8), Acquire, s.dup, s.staging ? 0 : 200, info, res) as number;
      if (hr >>> 0 === TIMEOUT) { if (s.staging) return false; if (Date.now() < until) continue; }
      ok(hr, 'AcquireNextFrame');
      let tex: P | null = null;
      try {
        // Without a time of presentation only the pointer moved, and the first picture may still be black.
        if (info.readBigInt64LE(0) === 0n) { if (s.staging) return false; if (Date.now() < until) continue; }
        tex = as(res[0]!, '6f15aaf2-d208-4e89-9ab4-489535d34f9c');
        if (!tex) throw new Error('no texture');
        if (!s.staging) {
          const d = Buffer.alloc(44);
          koffi.call(slot(tex, 10), Describe, tex, d);
          if (d.readUInt32LE(16) !== FP16) throw new Error(`format ${d.readUInt32LE(16) === BGRA8 ? 'bgra8' : d.readUInt32LE(16)}`);
          s.w = d.readUInt32LE(0); s.h = d.readUInt32LE(4);
          [s.w, s.h, 1, 1, FP16, 1, 0, 3, 0, 0x20000, 0].forEach((v, i) => d.writeUInt32LE(v, i * 4));
          const made: Out = [null];
          ok(koffi.call(slot(s.device, 5), Texture, s.device, d, null, made) as number, 'CreateTexture2D');
          s.staging = made[0];
        }
        koffi.call(slot(s.context, 47), Copy, s.context, s.staging, tex);
        return true;
      } finally { free(tex); free(res[0]); koffi.call(slot(s.dup, 14), Done, s.dup); }
    }
  };
  const read = (o: Output, part: Part | undefined, rgba: boolean, onlyNew: boolean): Frame | null => {
    const s = open(o), fresh = refresh(s);
    if (onlyNew && !fresh) return { w: 0, h: 0, data: new Uint8Array() };
    if (Date.now() - s.whiteAt > 1000) { s.whiteAt = Date.now(); s.white = o.hdr ? whites().get(o.name) || 2.5 : 1; } // 200 nits when Windows does not say it.
    const m = Buffer.alloc(16);
    ok(koffi.call(slot(s.context, 14), Map_, s.context, s.staging, 0, 1, 0, m) as number, 'Map');
    try {
      const pitch = m.readUInt32LE(8), n = (pitch * (s.h - 1) + s.w * 8) / 2;
      // Electron forbids views over foreign memory, so the pixels are copied.
      const data = koffi.decode(m.readBigUInt64LE(0), koffi.array('uint16_t', n, 'Typed')) as Uint16Array;
      return flatten({ data, stride: pitch / 2, w: s.w, h: s.h }, s.white, o.turns, rgba, part);
    } finally { koffi.call(slot(s.context, 15), Unmap, s.context, s.staging, 0); }
  };
  return {
    screens: (): ScreenInfo[] => { const w = whites(); return scan().map(o => ({ rect: o.rect, hdr: o.hdr, nits: Math.round((w.get(o.name) ?? 0) * 80) })); },
    /** The display at `r`, or null when it is not HDR. `force` is for the tests, which run on normal displays. */
    screen: (r: Rect, part: Part | undefined, rgba: boolean, onlyNew: boolean, force: boolean): Frame | null => {
      const o = find(r);
      if (!o || !(o.hdr || force)) return null;
      if (idle) clearTimeout(idle);
      // Held between the pictures of a scroll or a recording, and let go soon after.
      idle = setTimeout(close, 5000);
      try { return read(o, part, rgba, onlyNew); }
      catch { close(); forget(); }
      // A change of resolution, of colour mode or the lock screen ends the link: one more try with a new one.
      const again = find(r);
      try { return again && (again.hdr || force) ? read(again, part, rgba, false) : null; }
      catch (e) { close(); throw e; }
    },
  };
}
