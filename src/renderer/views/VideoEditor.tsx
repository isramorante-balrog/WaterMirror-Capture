import { ArrowLeft, Camera, Captions, FileVideo, Film, ImagePlus, Mic, Pause, Play, Scissors, Share2, Square, Trash2, Undo2, VolumeX, Wand2, ZoomIn } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../shared/i18n';
import { clock } from '../../shared/names';
import { lengthOf, locate, loudness, place, total, withoutSilence, zoomAt, zoomsFrom } from '../../shared/timeline';
import type { Caption, Click, Clip, Item, Settings, VideoProject, Zoom } from '../../shared/types';
import { call, libUrl } from '../bridge';
import { bytes, canvas, context, pngOf } from '../engine/assets';
import { fitSize, probe, renderGif, renderVideo, speechOf, srcUrl, type Cut, type Quality } from '../engine/media';
import { thumbOf, uid } from '../editor/doc';
import { nameOf, saved } from '../editor/share';
import { Btn, Dialog, failed, Field, Menu, run, Seg, Switch, toast } from '../ui/kit';
import { CaptionPanel } from './Captions';
import { titleOf, useItems } from './data';
import { Strip, Thumb } from './Strip';

const fine = (s: number) => `${clock(s)}.${Math.floor((s % 1) * 10)}`;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 4, 8];
type Parts = { clips: Clip[]; zooms: Zoom[]; captions: Caption[] };
/** Puts the caption over the picture, with the size it will have in the exported video. */
function under(v: HTMLVideoElement | null, image: boolean): React.CSSProperties {
  const el = image ? v?.parentElement?.querySelector('img') : v, box = el?.offsetParent;
  if (!el || !box || !el.offsetHeight) return {};
  return { bottom: box.clientHeight - el.offsetTop - el.offsetHeight * 0.95, fontSize: Math.max(13, Math.min(el.offsetWidth * 0.036, el.offsetHeight * 0.055)), left: el.offsetLeft + el.offsetWidth * 0.06, width: el.offsetWidth * 0.88, right: 'auto' };
}
export function VideoEditor({ item, settings, back, open, created }: { item: Item; settings: Settings; back: () => void; open: (id: string) => void; created: (i: Item) => void }) {
  const [clips, setClips] = useState<Clip[] | null>(null), [sel, setSel] = useState<string | null>(null), [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [dialog, setDialog] = useState<'export' | 'add' | null>(null), [voice, setVoice] = useState<string | null>(null), [recording, setRecording] = useState(false), [title, setTitle] = useState(item.title), [past, setPast] = useState<Parts[]>([]), [zooms, setZooms] = useState<Zoom[]>([]), [captions, setCaptions] = useState<Caption[]>([]), [zoomSel, setZoomSel] = useState<string | null>(null), [panel, setPanel] = useState(false), [busy, setBusy] = useState(false), [size, setSize] = useState({ w: item.w || 1280, h: item.h || 720 });
  const video = useRef<HTMLVideoElement>(null), sound = useRef<HTMLAudioElement>(null), track = useRef<HTMLDivElement>(null), clockRef = useRef({ time: 0, last: 0 }), mic = useRef<{ r: MediaRecorder; s: MediaStream } | null>(null), pending = useRef(-1);
  const length = clips ? total(clips) : 0, here = clips ? locate(clips, time) : null, clip = here && clips![here.index];

  useEffect(() => {
    let live = true;
    void (async () => {
      const saved_ = await call<VideoProject>('lib:json', item.id, 'video.json').catch(() => null);
      if (saved_?.v === 1 && saved_.clips.length) { if (live) { setClips(saved_.clips); setZooms(saved_.zooms ?? []); setCaptions(saved_.captions ?? []); setPanel(!!saved_.captions?.length); setVoice(saved_.narration ?? null); } return; }
      const p = await probe(libUrl(item.id, item.file ?? 'video.mp4'));
      if (!live) return;
      setSize({ w: p.w, h: p.h }); setClips([{ id: uid(), src: `${item.id}/${item.file ?? 'video.mp4'}`, kind: 'video', in: 0, out: p.duration }]);
      if (!item.duration || !item.w) void call('lib:patch', item.id, { duration: p.duration, w: p.w, h: p.h });
    })().catch(failed);
    return () => { live = false; mic.current?.s.getTracks().forEach(x => x.stop()); };
  }, [item.id, item.file, item.duration, item.w]);
  const store = (p: Partial<Parts> = {}, v = voice) => run(call('lib:write', item.id, 'video.json', JSON.stringify({ v: 1, clips: clips!, zooms, captions, narration: v, ...p } satisfies VideoProject)));
  const show = (p: Partial<Parts>) => { if (p.clips) { const c = p.clips; setClips(c); setTime(x => { const n = Math.min(x, total(c)); clockRef.current.time = n; return n; }); } if (p.zooms) setZooms(p.zooms); if (p.captions) setCaptions(p.captions); };
  const change = (p: Partial<Parts>) => { setPast(l => [...l.slice(-50), { clips: clips!, zooms, captions }]); show(p); store(p); };
  /** Shows a moment: loads the right clip and moves its video there. */
  const seek = useCallback((at: number, list = clips) => {
    if (!list) return;
    const v = Math.max(0, Math.min(total(list), at)), h = locate(list, v), c = h && list[h.index], el = video.current;
    clockRef.current.time = v; setTime(v);
    if (sound.current && voice) sound.current.currentTime = v;
    if (!c || c.kind !== 'video' || !el) return;
    const src = srcUrl(c), to = h.at;
    if (el.dataset.src !== src) { el.dataset.src = src; el.src = src; pending.current = to; } else el.currentTime = to;
  }, [clips, voice]);
  useEffect(() => { if (clips) seek(clockRef.current.time);   }, [clips]);
  useEffect(() => {
    if (!playing || !clips) return;
    let raf = 0, index = -1;
    clockRef.current.last = performance.now();
    if (voice && sound.current && !recording) { sound.current.currentTime = clockRef.current.time; void sound.current.play().catch(() => {}); }
    const step = (now: number) => {
      const r = clockRef.current, h = locate(clips, r.time), c = h && clips[h.index], el = video.current!;
      if (!h || !c) return;
      if (h.index !== index) { index = h.index; if (c.kind === 'video') { const to = h.at, src = srcUrl(c); if (el.dataset.src !== src) { el.dataset.src = src; el.src = src; pending.current = to; } else if (Math.abs(el.currentTime - to) > 0.12) el.currentTime = to; el.muted = !!c.mute || recording; el.defaultPlaybackRate = el.playbackRate = c.speed ?? 1; void el.play().catch(() => {}); } else el.pause(); }
      // Videos lead the clock, so picture and sound stay together; still images use real time.
      if (c.kind === 'video') { if (!el.seeking && el.readyState > 2 && pending.current < 0) r.time = Math.max(r.time, h.start + Math.max(0, el.currentTime - c.in) / (c.speed ?? 1)); if (el.ended || el.currentTime >= c.out - 0.01) r.time = h.start + lengthOf(c) + 0.0001; } else r.time += (now - r.last) / 1000;
      r.last = now;
      if (r.time >= total(clips)) { r.time = total(clips); setTime(r.time); setPlaying(false); return; }
      setTime(r.time); raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    const el = video.current, a = sound.current;
    return () => { cancelAnimationFrame(raf); el?.pause(); a?.pause(); };
  }, [playing, clips, voice, recording]);
  const toggle = () => { if (!playing && time >= length - 0.05) seek(0); setPlaying(!playing); };
  const split = () => { if (!clips || !here || !clip || here.offset < 0.1 || lengthOf(clip) - here.offset < 0.1) return; const a = { ...clip, out: here.at }, b = { ...clip, id: uid(), in: here.at }; change({ clips: [...clips.slice(0, here.index), a, b, ...clips.slice(here.index + 1)] }); setSel(b.id); };
  const remove = () => { if (zoomSel) { change({ zooms: zooms.filter(z => z.id !== zoomSel) }); setZoomSel(null); return; } if (!clips || !sel) return; if (clips.length === 1) { toast(t('El video necesita al menos un clip', 'The video needs at least one clip')); return; } change({ clips: clips.filter(c => c.id !== sel) }); setSel(null); };
  const frame = async () => {
    if (!clip) return;
    let c: HTMLCanvasElement;
    if (clip.kind === 'image') { const b = await createImageBitmap(await (await fetch(srcUrl(clip))).blob()); c = canvas(b.width, b.height); context(c).drawImage(b, 0, 0); }
    else { const v = video.current!; c = canvas(v.videoWidth, v.videoHeight); context(c).drawImage(v, 0, 0); }
    const i = await call<Item>('lib:image', await pngOf(c), c.width, c.height, { title: `${title || titleOf(item)} ${fine(time).replace(':', '.')}`, mode: 'frame' });
    created(i);
  };
  const narrate = async () => {
    if (recording) { mic.current?.r.stop(); return; }
    const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: settings.recorder.micId ? { ideal: settings.recorder.micId } : undefined, noiseSuppression: true, echoCancellation: true } }), r = new MediaRecorder(s, { mimeType: 'audio/webm;codecs=opus' }), parts: Blob[] = [];
    r.ondataavailable = e => parts.push(e.data);
    r.onstop = () => { s.getTracks().forEach(x => x.stop()); setRecording(false); setPlaying(false); run((async () => { const name = `voice${Date.now()}.webm`; await call('lib:write', item.id, name, await bytes(new Blob(parts))); setVoice(name); store({}, name); toast(t('Narración guardada', 'Narration saved')); })()); };
    mic.current = { r, s }; seek(0); r.start(500); setRecording(true); setPlaying(true);
  };
  const wasPlaying = useRef(false);
  useEffect(() => { if (wasPlaying.current && !playing && recording) mic.current?.r.stop(); wasPlaying.current = playing; }, [playing, recording]);
  const scrub = (e: React.PointerEvent) => { const b = track.current!.getBoundingClientRect(); seek((e.clientX - b.left) / b.width * length); };
  const trim = (e: React.PointerEvent, c: Clip, side: 'in' | 'out') => {
    e.stopPropagation(); e.preventDefault(); setSel(c.id); setPlaying(false);
    const b = track.current!.getBoundingClientRect(), k = length / b.width * (c.speed ?? 1), x0 = e.clientX, el = e.currentTarget, orig = clips!;
    let next = orig;
    el.setPointerCapture(e.pointerId);
    const max = c.kind === 'image' ? 600 : (video.current?.dataset.src === srcUrl(c) && video.current.duration) || Math.max(c.out, 0);
    const mv = (m: PointerEvent) => { const d = (m.clientX - x0) * k; next = orig.map(q => q.id !== c.id ? q : side === 'in' && c.kind === 'video' ? { ...q, in: Math.max(0, Math.min(c.out - 0.1, c.in + d)) } : { ...q, out: Math.min(max, Math.max(c.in + 0.1, side === 'in' ? c.out - d : c.out + d)) }); setClips(next); };
    const end = () => { el.removeEventListener('pointermove', mv as EventListener); if (next !== orig) { setPast(p => [...p.slice(-50), { clips: orig, zooms, captions }]); store({ clips: next }); } };
    el.addEventListener('pointermove', mv as EventListener); el.addEventListener('pointerup', end, { once: true });
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.target as HTMLElement).matches('input, select, textarea') || document.querySelector('dialog[open], .menu')) return; const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); toggle(); } else if (k === 's' && !e.ctrlKey) split(); else if (k === 'delete') remove(); else if (k === 'arrowleft') seek(time - (e.shiftKey ? 1 : 1 / 30)); else if (k === 'arrowright') seek(time + (e.shiftKey ? 1 : 1 / 30)); else if (k === 'home') seek(0); else if (k === 'end') seek(length); else if (k === 'z' && (e.ctrlKey || e.metaKey) && past.length) undo(); };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  });
  const undo = () => { const p = past[past.length - 1]; setPast(past.slice(0, -1)); setZoomSel(null); show(p); store(p); };
  const addZoom = () => {
    if (!clip || !here) return;
    const v = clip.speed ?? 1, from = Math.max(clip.in, Math.min(here.at, clip.out - 1.5 * v)), z: Zoom = { id: uid(), src: clip.src, from, to: Math.min(clip.out, from + 3 * v), k: 2, pts: [{ at: from, x: .5, y: .5 }] };
    change({ zooms: [...zooms.filter(q => q.src !== z.src || q.to <= z.from || q.from >= z.to), z] }); setZoomSel(z.id); setSel(null); seek(time + 0.7);
  };
  const autoZoom = async () => {
    const all: Zoom[] = [];
    for (const src of new Set(clips!.filter(c => c.kind === 'video').map(c => c.src))) { const [id, file] = src.split('/'), l = await call<Click[]>('lib:json', id, 'clicks.json').catch(() => []); if (l.length) all.push(...zoomsFrom(l, src, (await probe(libUrl(id, file))).duration, uid)); }
    if (!all.length) { toast(t('Este video no guarda clics. Usa «Añadir zoom aquí».', 'This video has no recorded clicks. Use “Add zoom here”.')); return; }
    change({ zooms: all }); toast(all.length === 1 ? t('Se añadió un acercamiento', 'One zoom added') : t(`Se añadieron ${all.length} acercamientos`, `${all.length} zooms added`));
  };
  const cutSilence = async () => {
    setBusy(true);
    try {
      const levels = new Map<string, Float32Array | null>(), next: Clip[] = [];
      for (const c of clips!) {
        if (c.kind !== 'video' || c.mute) { next.push(c); continue; }
        if (!levels.has(c.src)) { const pcm = await speechOf(srcUrl(c)); levels.set(c.src, pcm && loudness(pcm, 16000)); }
        const l = levels.get(c.src); next.push(...l ? withoutSilence(c, l, uid) : [c]);
      }
      const less = length - total(next);
      if (less < 0.1) toast(t('No hay silencios largos que quitar', 'There are no long silences to remove')); else { change({ clips: next }); setSel(null); toast(t(`Se quitaron ${fine(less)} de silencio`, `${fine(less)} of silence removed`)); }
    } finally { setBusy(false); }
  };
  /** Moves the ends of a zoom, in the time of its source. */
  const trimZoom = (e: React.PointerEvent, z: Zoom, side: 'from' | 'to') => {
    e.stopPropagation(); e.preventDefault(); setZoomSel(z.id); setPlaying(false);
    const k = length / track.current!.getBoundingClientRect().width * (clips!.find(c => c.src === z.src && c.in < z.to && c.out > z.from)?.speed ?? 1), x0 = e.clientX, el = e.currentTarget, others = zooms.filter(q => q.id !== z.id && q.src === z.src), before = { clips: clips!, zooms, captions };
    const low = Math.max(0, ...others.filter(q => q.to <= z.from).map(q => q.to)), high = Math.min(Math.max(...clips!.filter(c => c.src === z.src).map(c => c.out)), ...others.filter(q => q.from >= z.to).map(q => q.from));
    let next = zooms;
    el.setPointerCapture(e.pointerId);
    const mv = (m: PointerEvent) => { const d = (m.clientX - x0) * k; next = zooms.map(q => q.id !== z.id ? q : side === 'from' ? { ...q, from: Math.max(low, Math.min(z.to - 0.6, z.from + d)) } : { ...q, to: Math.min(high, Math.max(z.from + 0.6, z.to + d)) }); setZooms(next); };
    el.addEventListener('pointermove', mv as EventListener);
    el.addEventListener('pointerup', () => { el.removeEventListener('pointermove', mv as EventListener); if (next !== zooms) { setPast(p => [...p.slice(-50), before]); store({ zooms: next }); } }, { once: true });
  };
  const aim = (e: React.MouseEvent<HTMLElement>) => {
    const z = zooms.find(q => q.id === zoomSel);
    if (!z) { toggle(); return; }
    // The click falls on the enlarged picture: this finds the same point of the whole one.
    const el = e.currentTarget, b = el.getBoundingClientRect(), x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
    change({ zooms: zooms.map(q => q.id === z.id ? { ...q, pts: [{ at: q.from, x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }] } : q) });
  };
  const chosen = clips?.find(c => c.id === sel), picked = zooms.find(z => z.id === zoomSel), lane = clips ? place(zooms, clips) : [], look = clips && zoomAt(zooms, clips, time), said = clips && place(captions, clips).find(x => time >= x.from && time < x.to)?.mark.text;
  const shown: React.CSSProperties = look ? { transformOrigin: `${look.x * 100}% ${look.y * 100}%`, transform: `scale(${look.k})`, clipPath: `inset(${[look.y, 1 - look.x, 1 - look.y, look.x].map(v => `${v * (1 - 1 / look.k) * 100}%`).join(' ')})` } : {};
  return <div className={`editor video${panel ? ' talk' : ''}`}>
    <header className="bar"><Btn icon={ArrowLeft} kind="ghost" title={t('Volver', 'Back')} onClick={back} /><input className="title" aria-label={t('Título', 'Title')} placeholder={titleOf(item)} value={title} onChange={e => setTitle(e.target.value)} onBlur={() => { if (title !== item.title) void call('lib:patch', item.id, { title }); }} /><span className="grow" />
      <Btn icon={Undo2} kind="ghost" title={t('Deshacer', 'Undo')} disabled={!past.length} onClick={undo} /><Btn icon={Captions} on={panel} onClick={() => setPanel(!panel)}>{t('Subtítulos', 'Captions')}</Btn><Btn icon={Camera} onClick={() => run(frame())}>{t('Guardar fotograma', 'Save frame')}</Btn><Btn icon={Share2} kind="primary" disabled={!clips} onClick={() => { setPlaying(false); setDialog('export'); }}>{t('Exportar', 'Export')}</Btn></header>
    <div className="screen"><video ref={video} crossOrigin="anonymous" playsInline style={{ ...shown, display: clip?.kind === 'video' ? undefined : 'none' }} onClick={aim} onLoadedMetadata={e => { if (pending.current >= 0) { e.currentTarget.currentTime = pending.current; pending.current = -1; if (playing) void e.currentTarget.play().catch(() => {}); } }} onError={() => { if (video.current?.src) toast(t('No se puede leer este video', 'This video cannot be read'), undefined, true); }} />{clip?.kind === 'image' && <img src={srcUrl(clip)} alt="" style={shown} onClick={aim} />}{said && <p className="said" style={under(video.current, clip?.kind === 'image')}><span>{said}</span></p>}{voice && <audio ref={sound} src={libUrl(item.id, voice)} />}{recording && <b className="live">{t('Grabando narración', 'Recording narration')}</b>}</div>
    <div className="timeline">
      <div className="controls"><Btn icon={playing ? Pause : Play} kind="primary" title={playing ? t('Pausa (Espacio)', 'Pause (Space)') : t('Reproducir (Espacio)', 'Play (Space)')} disabled={!clips} onClick={toggle} /><b className="time">{fine(time)}<em> / {fine(length)}</em></b><span className="sep" />
        <Btn icon={Scissors} kind="ghost" onClick={split}>{t('Dividir', 'Split')}</Btn><Btn icon={Trash2} kind="ghost" disabled={!sel && !zoomSel} onClick={remove}>{t('Quitar parte', 'Remove part')}</Btn>
        {chosen?.kind === 'video' && <select className="speed" aria-label={t('Velocidad', 'Speed')} title={t('Velocidad', 'Speed')} value={chosen.speed ?? 1} onChange={e => change({ clips: clips!.map(c => c.id === sel ? { ...c, speed: +e.target.value } : c) })}>{SPEEDS.map(v => <option key={v} value={v}>{v}×</option>)}</select>}
        {chosen?.kind === 'video' && <Btn icon={VolumeX} kind="ghost" on={!!chosen.mute} onClick={() => change({ clips: clips!.map(c => c.id === sel ? { ...c, mute: !c.mute } : c) })}>{t('Silenciar', 'Mute')}</Btn>}
        {chosen && clips!.length > 1 && <><Btn kind="ghost" title={t('Mover antes', 'Move earlier')} onClick={() => { const i = clips!.indexOf(chosen); if (i) { const l = [...clips!]; l.splice(i, 1); l.splice(i - 1, 0, chosen); change({ clips: l }); } }}>←</Btn><Btn kind="ghost" title={t('Mover después', 'Move later')} onClick={() => { const i = clips!.indexOf(chosen); if (i < clips!.length - 1) { const l = [...clips!]; l.splice(i, 1); l.splice(i + 1, 0, chosen); change({ clips: l }); } }}>→</Btn></>}
        {picked && <><select className="speed" aria-label={t('Acercamiento', 'Zoom level')} value={picked.k} onChange={e => change({ zooms: zooms.map(z => z.id === picked.id ? { ...z, k: +e.target.value } : z) })}>{[1.25, 1.5, 1.8, 2, 2.5, 3, 4].map(v => <option key={v} value={v}>{v}×</option>)}</select><span className="note">{t('Haz clic en el video para elegir el centro', 'Click the video to choose the centre')}</span></>}
        <span className="grow" /><Menu up right icon={Wand2} kind="ghost" items={() => [{ label: t('Zoom automático en los clics', 'Automatic zoom on clicks'), icon: ZoomIn, run: () => run(autoZoom()) }, { label: t('Añadir zoom aquí', 'Add zoom here'), icon: ZoomIn, run: addZoom }, { label: t('Quitar silencios', 'Remove silences'), icon: Scissors, run: () => run(cutSilence()) }]}>{busy ? t('Escuchando…', 'Listening…') : t('Mejorar', 'Enhance')}</Menu><Btn icon={recording ? Square : Mic} kind="ghost" on={recording} onClick={() => run(narrate())}>{recording ? t('Terminar', 'Finish') : voice ? t('Grabar otra narración', 'Record another narration') : t('Narrar', 'Narrate')}</Btn>{voice && !recording && <Btn kind="ghost" onClick={() => { setVoice(null); store({}, null); }}>{t('Quitar narración', 'Remove narration')}</Btn>}<Btn icon={ImagePlus} kind="ghost" onClick={() => setDialog('add')}>{t('Añadir clips', 'Add clips')}</Btn></div>
      <div className="track" ref={track} role="slider" tabIndex={0} aria-label={t('Posición', 'Position')} aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(time)} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setPlaying(false); scrub(e); }} onPointerMove={e => { if (e.buttons & 1 && e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e); }}>
        {clips?.map(c => <div key={c.id} className={`clip ${c.kind}${sel === c.id ? ' on' : ''}`} style={{ width: `${lengthOf(c) / length * 100}%` }} onPointerDown={() => { setSel(c.id); setZoomSel(null); }}><i className="edge l" onPointerDown={e => trim(e, c, 'in')} />{c.kind === 'image' ? <img src={srcUrl(c)} alt="" draggable={false} /> : <Film size={16} />}<span>{fine(lengthOf(c))}{(c.speed ?? 1) !== 1 ? ` · ${c.speed}×` : ''}{c.mute ? ' · ' + t('sin sonido', 'muted') : ''}</span><i className="edge r" onPointerDown={e => trim(e, c, 'out')} /></div>)}
        <i className="head" style={{ left: `${length ? time / length * 100 : 0}%` }} /></div>
      {lane.length > 0 && <div className="lane">{lane.map((x, i) => <button type="button" key={`${x.mark.id}${i}`} aria-pressed={x.mark.id === zoomSel} aria-label={t(`Zoom en ${fine(x.from)}`, `Zoom at ${fine(x.from)}`)} style={{ left: `${x.from / length * 100}%`, width: `${(x.to - x.from) / length * 100}%` }} onClick={() => { setZoomSel(x.mark.id); setSel(null); setPlaying(false); if (time < x.from || time > x.to) seek((x.from + x.to) / 2); }}><i className="edge l" onPointerDown={e => trimZoom(e, x.mark, 'from')} /><ZoomIn size={13} /><span>{x.mark.k}×</span><i className="edge r" onPointerDown={e => trimZoom(e, x.mark, 'to')} /></button>)}</div>}
    </div>
    {panel && clips && <CaptionPanel clips={clips} voice={voice && libUrl(item.id, voice)} captions={captions} set={c => change({ captions: c })} name={nameOf({ ...item, title }, settings)} time={time} seek={x => { setPlaying(false); seek(x); }} close={() => setPanel(false)} />}
    <Strip current={item.id} open={open} />
    {dialog === 'export' && clips && <Export item={{ ...item, title }} settings={settings} cut={{ clips, zooms, captions }} voice={voice} size={size} close={() => setDialog(null)} created={created} />}
    {dialog === 'add' && <Add not={item.id} close={() => setDialog(null)} add={l => { run((async () => { const out: Clip[] = []; for (const i of l) { if (i.type === 'image') out.push({ id: uid(), src: `${i.id}/preview.png`, kind: 'image', in: 0, out: 4 }); else { const p = await probe(libUrl(i.id, i.file!)); out.push({ id: uid(), src: `${i.id}/${i.file}`, kind: 'video', in: 0, out: p.duration }); } } change({ clips: [...clips!, ...out] }); })()); setDialog(null); }} />}
  </div>;
}
export function Add({ add, close, not, only }: { add: (l: Item[]) => void; close: () => void; not?: string; only?: 'image' }) {
  const items = useItems().filter(i => i.id !== not && (only ? i.type === only : i.type !== 'guide')), [sel, setSel] = useState<string[]>([]);
  return <Dialog wide title={t('Elegir de la biblioteca', 'Choose from the library')} close={close} actions={<><Btn onClick={close}>{t('Cancelar', 'Cancel')}</Btn><Btn kind="primary" disabled={!sel.length} onClick={() => add(sel.map(id => items.find(i => i.id === id)!))}>{t(`Añadir ${sel.length || ''}`, `Add ${sel.length || ''}`)}</Btn></>}>
    <div className="cards small">{items.slice(0, 120).map(i => <button type="button" className="card" key={i.id} aria-pressed={sel.includes(i.id)} aria-label={titleOf(i)} onClick={() => setSel(s => s.includes(i.id) ? s.filter(x => x !== i.id) : [...s, i.id])}><span className="pic"><Thumb item={i} />{sel.includes(i.id) && <b className="order">{sel.indexOf(i.id) + 1}</b>}</span><b>{titleOf(i)}</b></button>)}</div>{!items.length && <p>{t('Todavía no hay nada que añadir.', 'There is nothing to add yet.')}</p>}</Dialog>;
}
function Export({ item, settings, cut, voice, size, close, created }: { item: Item; settings: Settings; cut: Parts; voice: string | null; size: { w: number; h: number }; close: () => void; created: (i: Item) => void }) {
  const [kind, setKind] = useState<'mp4' | 'gif'>('mp4'), [scale, setScale] = useState(0), [fps, setFps] = useState(30), [quality, setQuality] = useState<Quality>('high'), [progress, setProgress] = useState<number | null>(null), [burn, setBurn] = useState(true), abort = useRef<AbortController>(null);
  const clips = cut.clips, all: Cut = { ...cut, burn }, gif = kind === 'gif', max = scale || (gif ? 800 : 3840), out = fitSize(size.w, size.h, max), rate = gif ? Math.min(fps, 15) : fps, length = total(clips);
  const go = (where: 'file' | 'library') => run((async () => {
    const name = nameOf(item, settings);
    const path = where === 'file' ? await call<string | null>('save:path', name, [kind]) : null;
    if (where === 'file' && !path) return;
    const ctl = abort.current = new AbortController();
    setProgress(0);
    let last = 0;
    const o = { ...out, fps: rate, signal: ctl.signal, progress: (v: number) => { if (performance.now() - last > 120) { last = performance.now(); setProgress(v); } } };
    try {
      if (gif) { await call('save:to', path, await renderGif(all, o)); saved(path!); close(); return; }
      const narration = voice ? await (await fetch(libUrl(item.id, voice))).blob() : null;
      const made = where === 'library' ? await call<Item>('lib:blank', 'video', { title: `${name} (${t('editado', 'edited')})`, ...out, duration: length, file: 'video.mp4' }, {}) : null;
      const h = made ? await call<number>('out:library', made.id, 'video.mp4') : await call<number>('out:path', path);
      try { await renderVideo(all, h, { ...o, quality, narration }); await call('out:close', h, true); } catch (e) { await call('out:close', h, false); if (made) await call('lib:remove', [made.id]); throw e; }
      if (made) { await videoThumb(made); created(made); } else saved(path!);
      close();
    } catch (e) { setProgress(null); if (!ctl.signal.aborted) throw e; }
  })());
  const stop = () => { abort.current?.abort(); setProgress(null); };
  return <Dialog title={t('Exportar', 'Export')} close={() => { stop(); close(); }} actions={progress !== null ? <Btn onClick={stop}>{t('Cancelar', 'Cancel')}</Btn> : <>{!gif && <Btn onClick={() => go('library')}>{t('Guardar en la biblioteca', 'Save to the library')}</Btn>}<Btn icon={FileVideo} kind="primary" onClick={() => go('file')}>{t('Guardar archivo', 'Save file')}</Btn></>}>
    {progress !== null ? <div className="progress"><b>{Math.round(progress * 100)}%</b><progress max={1} value={progress} /></div> : <>
      <Seg label={t('Formato', 'Format')} value={kind} set={setKind} options={[{ v: 'mp4', label: 'MP4' }, { v: 'gif', label: 'GIF' }]} />
      <Field label={t('Tamaño', 'Size')}><select value={scale} onChange={e => setScale(+e.target.value)}><option value={0}>{t('Recomendado', 'Recommended')} ({out.w} × {out.h})</option>{[3840, 1920, 1280, 800, 480].filter(v => v < Math.max(size.w, size.h)).map(v => { const f = fitSize(size.w, size.h, v); return <option key={v} value={v}>{f.w} × {f.h}</option>; })}</select></Field>
      <Seg label="FPS" value={rate} set={setFps} options={(gif ? [5, 10, 15] : [15, 30, 60]).map(v => ({ v, label: `${v} fps` }))} />
      {!gif && <Seg label={t('Calidad', 'Quality')} value={quality} set={setQuality} options={[{ v: 'low', label: t('Ligera', 'Light') }, { v: 'medium', label: t('Media', 'Medium') }, { v: 'high', label: t('Alta', 'High') }]} />}
      {cut.captions.length > 0 && <Switch label={t('Escribir los subtítulos en la imagen', 'Write the captions on the picture')} value={burn} set={setBurn} />}
      {gif && length > 30 && <p className="note">{t('Un GIF de más de 30 segundos pesa mucho. Recorta el video o usa MP4.', 'A GIF longer than 30 seconds is very large. Trim the video or use MP4.')}</p>}</>}
  </Dialog>;
}
/** First useful frame of a video, for the library. */
export async function videoThumb(i: Item) {
  const v = document.createElement('video'); v.crossOrigin = 'anonymous'; v.muted = true; v.preload = 'auto'; v.src = libUrl(i.id, i.file ?? 'video.mp4');
  await new Promise<void>((ok, no) => { v.onloadeddata = () => ok(); v.onerror = () => no(new Error(t('No se puede leer este video', 'This video cannot be read'))); });
  if (v.duration > 1 && Number.isFinite(v.duration)) { v.currentTime = 0.5; await new Promise(r => { v.onseeked = r; }); }
  const c = canvas(v.videoWidth, v.videoHeight); context(c).drawImage(v, 0, 0);
  await call('lib:write', i.id, 'thumb.jpg', await thumbOf(c));
  await call('lib:patch', i.id, { w: c.width, h: c.height, ...(Number.isFinite(v.duration) ? { duration: v.duration } : {}), updated: Date.now() });
  v.removeAttribute('src'); v.load();
}
