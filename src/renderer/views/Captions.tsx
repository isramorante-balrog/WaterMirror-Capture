import { Captions as Icon, Download, FileText, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { t } from '../../shared/i18n';
import { captionsOf, chunks, loudness, place, subtitles, type Piece } from '../../shared/timeline';
import type { Caption, Clip, SpeechLang, SpeechState } from '../../shared/types';
import { call, on } from '../bridge';
import { speechOf, srcUrl } from '../engine/media';
import { uid } from '../editor/doc';
import { saved } from '../editor/share';
import { Btn, failed, Field, Menu, run, toast } from '../ui/kit';

const names = (): Record<SpeechLang, string> => ({ es: t('Español', 'Spanish'), en: t('Inglés', 'English'), fr: t('Francés', 'French'), de: t('Alemán', 'German') });
/** The model translates to and from English only. */
const targets = (from: SpeechLang): SpeechLang[] => from === 'en' ? ['en', 'es', 'fr', 'de'] : [from, 'en'];

/** The recognizer loses words that touch the edges, so every piece gets a second of silence on each side. */
const padded = (p: Float32Array) => { const o = new Float32Array(p.length + 32000); o.set(p, 16000); return o; };
/** Listens to every sound of the timeline and answers its captions, tied to the source so that they follow later cuts. */
async function transcribe(clips: Clip[], narration: string | null, from: SpeechLang, to: SpeechLang, progress: (v: number) => void, signal: AbortSignal) {
  const sources: { src: string; get: string | Blob }[] = [...new Map(clips.filter(c => c.kind === 'video' && !c.mute).map(c => [c.src, { src: c.src, get: srcUrl(c) }])).values()];
  if (narration) sources.push({ src: '', get: await (await fetch(narration)).blob() });
  const jobs: (Piece & { src: string; pcm: Float32Array })[] = [];
  for (const s of sources) {
    const pcm = await speechOf(s.get, signal);
    if (!pcm) continue;
    for (const c of chunks(loudness(pcm, 16000))) {
      if (!s.src || clips.some(q => q.src === s.src && !q.mute && q.in < c.to && q.out > c.from)) jobs.push({ src: s.src, ...c, pcm: padded(pcm.subarray(Math.floor(c.from * 16000), Math.ceil(c.to * 16000))) });
    }
  }
  const out: Caption[][] = jobs.map(() => []);
  if (!jobs.length) return [];
  const count = await call<number>('speech:open', from, to);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: count }, async () => {
    while (next < jobs.length) {
      signal.throwIfAborted();
      const i = next++, j = jobs[i], said = await call<string>('speech:text', j.pcm);
      out[i] = captionsOf(said, j).map(c => ({ id: uid(), src: j.src, ...c }));
      progress(++done / jobs.length);
    }
  }));
  signal.throwIfAborted();
  return out.flat();
}
export function CaptionPanel({ clips, voice, captions, set, name, time, seek, close }: { clips: Clip[]; voice: string | null; captions: Caption[]; set: (c: Caption[]) => void; name: string; time: number; seek: (t: number) => void; close: () => void }) {
  const [state, setState] = useState<SpeechState | null>(null), [from, setFrom] = useState<SpeechLang>(() => localStorage.getItem('spoken') as SpeechLang | null ?? t('es', 'en') as SpeechLang), [to, setTo] = useState<SpeechLang>(from), [progress, setProgress] = useState<number | null>(null);
  const ctl = useRef<AbortController>(null), names_ = names(), list = place(captions, clips);
  useEffect(() => { void call<SpeechState>('speech:status').then(setState); const off = on('speech', (s: SpeechState) => setState(s)); return () => { off(); if (ctl.current) { ctl.current.abort(); void call('speech:close'); } }; }, []);
  const make = () => run((async () => {
    const c = ctl.current = new AbortController();
    setProgress(0);
    try { const l = await transcribe(clips, voice, from, to, setProgress, c.signal); set(l); if (!l.length) toast(t('No se escuchó ninguna voz en el video', 'No speech was heard in the video')); }
    catch (e) { if (!c.signal.aborted) failed(e); }
    finally { ctl.current = null; setProgress(null); await call('speech:close'); }
  })());
  const stop = () => { ctl.current?.abort(); void call('speech:close'); };
  const save = (kind: 'srt' | 'vtt' | 'txt') => run((async () => { const p = await call<string | null>('save', name, [kind], kind === 'txt' ? list.map(x => x.mark.text.trim()).filter(Boolean).join('\n') : subtitles(captions, clips, kind), 'ask'); if (p) saved(p); })());
  const mb = Math.round((state?.size ?? 0) / 1e6), add = () => {
    // By hand, on the clip under the playhead.
    let start = 0; for (const c of clips) { const v = c.speed ?? 1, d = (c.out - c.in) / v; if (time < start + d) { const at = c.in + (time - start) * v; set([...captions, { id: uid(), src: c.src, from: at, to: Math.min(c.out, at + 3 * v), text: '' }]); return; } start += d; }
  };
  return <aside className="captions" aria-label={t('Subtítulos', 'Captions')}>
    <header><Icon size={18} /><b>{t('Subtítulos', 'Captions')}</b><Btn icon={X} kind="ghost" title={t('Cerrar', 'Close')} onClick={close} /></header>
    {!state ? null : progress !== null ? <div className="progress"><b>{Math.round(progress * 100)}%</b><progress max={1} value={progress} /><span className="note">{t('Escuchando el video en este equipo…', 'Listening to the video on this computer…')}</span><Btn onClick={stop}>{t('Cancelar', 'Cancel')}</Btn></div>
      : state.stage ? <div className="progress"><b>{Math.round((state.progress ?? 0) * 100)}%</b><progress max={1} value={state.progress ?? 0} /><span className="note">{state.stage === 'download' ? t('Descargando el reconocimiento de voz…', 'Downloading speech recognition…') : t('Preparándolo…', 'Getting it ready…')}</span><Btn onClick={() => void call('speech:cancel')}>{t('Cancelar', 'Cancel')}</Btn></div>
      : !state.ready ? <div className="get"><p>{t(`Para escribir los subtítulos hace falta el reconocimiento de voz. Se descarga una sola vez (${mb} MB) desde GitHub y después funciona sin internet: tu voz no sale de este equipo.`, `Captions need speech recognition. It is downloaded once (${mb} MB) from GitHub and then works offline: your voice never leaves this computer.`)}</p>{state.error && <p className="err" role="alert">{t('No se pudo descargar: ', 'It could not be downloaded: ')}{state.error}</p>}<Btn icon={Download} kind="primary" onClick={() => { setState({ ...state, stage: 'download', progress: 0 }); void call('speech:get'); }}>{t('Descargar', 'Download')}</Btn></div>
      : <div className="get"><div className="line"><Field label={t('Idioma hablado', 'Spoken language')}><select value={from} onChange={e => { const v = e.target.value as SpeechLang; setFrom(v); setTo(v); localStorage.setItem('spoken', v); }}>{Object.entries(names_).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label={t('Subtítulos en', 'Captions in')}><select value={to} onChange={e => setTo(e.target.value as SpeechLang)}>{targets(from).map(k => <option key={k} value={k}>{names_[k]}</option>)}</select></Field></div>
        <Btn icon={Icon} kind={list.length ? '' : 'primary'} onClick={make}>{list.length ? t('Volver a generarlos', 'Generate again') : t('Generar subtítulos', 'Generate captions')}</Btn></div>}
    <ol>{list.map((x, i) => <li key={`${x.mark.id}${i}${x.mark.text}`} className={time >= x.from && time < x.to ? 'on' : ''}><button type="button" className="when" title={t('Ir a este momento', 'Go to this moment')} onClick={() => seek(x.from + 0.01)}>{Math.floor(x.from / 60)}:{String(Math.floor(x.from % 60)).padStart(2, '0')}</button><textarea rows={2} aria-label={t(`Subtítulo ${i + 1}`, `Caption ${i + 1}`)} defaultValue={x.mark.text} onBlur={e => { const text = e.target.value.replace(/\s+/g, ' '); if (text !== x.mark.text) set(captions.map(c => c.id === x.mark.id ? { ...c, text } : c)); }} /><Btn icon={Trash2} kind="ghost" title={t('Quitar', 'Remove')} onClick={() => set(captions.filter(c => c.id !== x.mark.id))} /></li>)}</ol>
    <footer><Btn icon={Plus} kind="ghost" onClick={add}>{t('Añadir', 'Add')}</Btn><span className="grow" />{list.length > 0 && <Menu up right icon={FileText} items={() => [{ label: 'SRT', run: () => save('srt') }, { label: 'WebVTT', run: () => save('vtt') }, { label: t('Texto', 'Text'), run: () => save('txt') }, '-', { label: t('Quitar todos', 'Remove all'), icon: Trash2, danger: true, run: () => set([]) }]}>{t('Guardar', 'Save')}</Menu>}
      {state?.ready && !list.length && progress === null && <Btn kind="ghost" title={t('Libera 207 MB. Se puede volver a descargar', 'Frees 207 MB. It can be downloaded again')} onClick={() => run(call<SpeechState>('speech:forget').then(setState))}>{t('Borrar el reconocimiento', 'Delete recognition')}</Btn>}</footer>
  </aside>;
}
