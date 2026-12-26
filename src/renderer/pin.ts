import './tokens.css';
import './pin.css';
import { setLang, t } from '../shared/i18n';
import type { Settings } from '../shared/types';
import { call } from './bridge';

const root = document.getElementById('root')!;
void (async () => {
  const [s, pin] = await Promise.all([call<Settings>('settings:get'), call<{ png: Uint8Array; id: string } | null>('pin:get')]);
  if (!pin) return;
  setLang(s.lang); document.documentElement.lang = s.lang;
  const img = document.createElement('img');
  img.alt = t('Captura fijada', 'Pinned capture'); img.src = URL.createObjectURL(new Blob([pin.png as BlobPart], { type: 'image/png' })); root.append(img);
  let hide = 0, opacity = 1;
  const note = document.createElement('div'); note.className = 'say'; note.hidden = true; root.append(note);
  const say = (x: string) => { note.textContent = x; note.hidden = false; clearTimeout(hide); hide = window.setTimeout(() => { note.hidden = true; }, 900); };
  const copy = async () => { await call('clip:image', pin.png); say(t('Copiada', 'Copied')); };
  const edit = () => { if (pin.id) void call('pin:edit', pin.id); };
  const close = () => void call('pin:close');
  const fade = (v: number) => { opacity = Math.min(1, Math.max(0.2, v)); void call('pin:fade', opacity); say(t(`Opacidad ${Math.round(opacity * 100)}%`, `Opacity ${Math.round(opacity * 100)}%`)); };
  const zoom = async (by: number, x = 0.5, y = 0.5) => say(`${Math.round(await call<number>('pin:zoom', by, x, y) * 100)}%`);
  const tools = document.createElement('div'); tools.className = 'tools'; root.append(tools);
  const add = (title: string, path: string, run: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`; b.onclick = run; tools.append(b); };
  add(t('Copiar (Ctrl+C)', 'Copy (Ctrl+C)'), 'M9 9h11v11H9zM5 15H4V4h11v1', () => void copy());
  if (pin.id) add(t('Editar', 'Edit'), 'M4 20l1-5L16 4l4 4L9 19z', edit);
  add(t('Quitar (Esc)', 'Remove (Esc)'), 'M6 6l12 12M18 6L6 18', close);

  let from: { x: number; y: number } | null = null;
  root.addEventListener('pointerdown', e => { if (e.button === 0 && !(e.target as HTMLElement).closest('.tools')) { from = { x: e.screenX, y: e.screenY }; root.setPointerCapture(e.pointerId); } });
  root.addEventListener('pointermove', e => { if (!from) return; const dx = e.screenX - from.x, dy = e.screenY - from.y; if (!dx && !dy) return; from = { x: e.screenX, y: e.screenY }; void call('pin:move', dx, dy); });
  root.addEventListener('pointerup', () => { from = null; });
  root.addEventListener('dblclick', e => { if (!(e.target as HTMLElement).closest('.tools')) close(); });
  root.addEventListener('wheel', e => { e.preventDefault(); if (e.ctrlKey) fade(opacity - Math.sign(e.deltaY) * 0.1); else void zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX / innerWidth, e.clientY / innerHeight); }, { passive: false });
  addEventListener('contextmenu', e => { e.preventDefault(); close(); });
  addEventListener('keydown', e => {
    if (e.key === 'Escape' || e.key === 'Delete') close();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') void copy();
    else if (e.key === '+' || e.key === '=') void zoom(1.1); else if (e.key === '-') void zoom(1 / 1.1); else if (e.key === '0') void zoom(0);
    else if (e.key.startsWith('Arrow')) { const n = e.shiftKey ? 10 : 1; void call('pin:move', e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0, e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0); }
  });
})();
