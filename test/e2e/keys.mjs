// Presses Ctrl and K on the system, in its own process: node test/e2e/keys.mjs
import koffi from 'koffi';
const wait = () => new Promise(r => setTimeout(r, 90));
if (process.platform === 'win32') {
  const k = koffi.load('user32.dll').func('void __stdcall keybd_event(uint8 vk, uint8 scan, uint32 flags, uintptr_t extra)');
  k(17, 0, 0, 0); await wait(); k(75, 0, 0, 0); await wait(); k(75, 0, 2, 0); k(17, 0, 2, 0);
} else {
  const X = koffi.load('libX11.so.6'), T = koffi.load('libXtst.so.6'), d = X.func('void *XOpenDisplay(void *n)')(null), f = X.func('int XFlush(void *d)');
  const key = T.func('int XTestFakeKeyEvent(void *d, uint k, int down, ulong t)'), code = s => X.func('uint8 XKeysymToKeycode(void *d, ulong s)')(d, X.func('ulong XStringToKeysym(const char *s)')(s)), c = code('Control_L'), k = code('k');
  key(d, c, 1, 0); f(d); await wait(); key(d, k, 1, 0); f(d); await wait(); key(d, k, 0, 0); key(d, c, 0, 0); f(d);
}
