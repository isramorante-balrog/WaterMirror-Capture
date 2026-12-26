import { app, net, utilityProcess, type UtilityProcess } from 'electron';
import { createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import type { SpeechLang, SpeechState } from '../shared/types';

/** Canary 180M Flash by NVIDIA (CC BY 4.0), converted by the sherpa-onnx project. It is downloaded once, when the person asks for it. */
const MODEL = { size: 153692328, sum: '7a38ed8b13f014ad632b09ff8d22e0c6f1359dd046af9235d281dfae841b9ab9', files: { 'encoder.int8.onnx': 'encoder.onnx', 'decoder.int8.onnx': 'decoder.onnx', 'tokens.txt': 'tokens.txt' } };
const URL_ = (!app.isPackaged && process.env.ZARPA_SPEECH_URL) || 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8.tar.bz2';
const dir = () => path.join(app.getPath('userData'), 'speech', 'canary-180m');
const ready = () => Object.values(MODEL.files).every(f => existsSync(path.join(dir(), f)));

class Worker {
  private child: UtilityProcess;
  private waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
  private seq = 0;
  constructor(progress?: (v: number) => void) {
    this.child = utilityProcess.fork(path.join(import.meta.dirname, 'speech.cjs'), [], { serviceName: 'WaterMirror Capture speech' });
    this.child.on('message', (m: { id?: number; result?: unknown; error?: string; event?: string; progress?: number }) => {
      if (m.event) { progress?.(m.progress!); return; }
      const w = this.waiting.get(m.id!); this.waiting.delete(m.id!);
      if (m.error) w?.fail(new Error(m.error)); else w?.ok(m.result);
    });
    this.child.on('exit', () => { for (const w of this.waiting.values()) w.fail(new Error('speech stopped')); this.waiting.clear(); });
  }
  get load() { return this.waiting.size; }
  call<T>(op: string, ...args: unknown[]) { return new Promise<T>((ok, fail) => { const id = ++this.seq; this.waiting.set(id, { ok: ok as (v: unknown) => void, fail }); this.child.postMessage({ id, op, args }); }); }
  stop() { this.child.kill(); }
}
let state: Pick<SpeechState, 'stage' | 'progress' | 'error'> = {}, stopDownload: AbortController | null = null, workers: Worker[] = [];
export const status = (): SpeechState => ({ ready: ready(), size: MODEL.size, ...state });
export async function download(changed: (s: SpeechState) => void) {
  if (stopDownload || ready()) return;
  const ctl = stopDownload = new AbortController(), file = path.join(app.getPath('userData'), 'speech', 'model.part');
  const tell = (s: typeof state) => { state = s; changed(status()); };
  let unpacker: Worker | null = null;
  try {
    tell({ stage: 'download', progress: 0 });
    mkdirSync(path.dirname(file), { recursive: true });
    const r = await net.fetch(URL_, { signal: ctl.signal });
    if (!r.ok || !r.body) throw new Error(`GitHub ${r.status}`);
    const out = createWriteStream(file);
    let broken: Error | null = null, done = 0, told = 0;
    out.on('error', e => { broken = e; ctl.abort(); });
    for await (const d of r.body as unknown as AsyncIterable<Uint8Array>) {
      if (broken) throw broken;
      done += d.length;
      if (done > MODEL.size) throw new Error('the downloaded file is damaged');
      if (!out.write(d)) await once(out, 'drain');
      if (done - told > MODEL.size / 200) { told = done; tell({ stage: 'download', progress: done / MODEL.size }); }
    }
    await new Promise<void>((ok, no) => { out.on('error', no); out.end(() => ok()); });
    tell({ stage: 'unpack', progress: 0 });
    unpacker = new Worker(progress => tell({ stage: 'unpack', progress }));
    ctl.signal.addEventListener('abort', () => unpacker?.stop());
    await unpacker.call('unpack', file, MODEL.sum, MODEL.size, MODEL.files, dir());
    tell({});
  } catch (e) { tell(ctl.signal.aborted ? {} : { error: String((e as Error).message) }); }
  finally { unpacker?.stop(); stopDownload = null; rmSync(file, { force: true }); }
}
export const cancel = () => stopDownload?.abort();
export function forget() { close(); rmSync(dir(), { recursive: true, force: true }); return status(); }

/** Starts as many recognizers as this computer can take, and answers how many. */
export async function open(from: SpeechLang, to: SpeechLang) {
  close();
  const gb = os.totalmem() / 2 ** 30, cpus = os.availableParallelism(), n = gb > 15 && cpus >= 8 ? 3 : gb > 7 && cpus >= 4 ? 2 : 1;
  const mine = workers = Array.from({ length: n }, () => new Worker());
  try { await Promise.all(mine.map(w => w.call('load', dir(), from, to))); } catch (e) { mine.forEach(w => w.stop()); throw e; }
  return n;
}
export function text(pcm: Float32Array) {
  const w = workers.reduce<Worker | null>((a, b) => !a || b.load < a.load ? b : a, null);
  if (!w) throw new Error('speech stopped');
  return w.call<string>('text', pcm);
}
export function close() { workers.forEach(w => w.stop()); workers = []; }
