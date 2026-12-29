// Checks an installed or unpacked build: node test/e2e/packaged.mjs <path to the executable>
// The released app refuses the Node inspector, so it is driven through Chromium's own port instead.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { call, step, until } from './driver.mjs';

const exe = process.argv[2];
const port = await new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const env = { ...process.env, ZARPA_DATA_DIR: mkdtempSync(path.join(os.tmpdir(), 'zarpa-pack-')), ZARPA_STARTUP: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(exe, [`--remote-debugging-port=${port}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { env, stdio: 'inherit' });
child.on('error', e => { console.log('FAIL start:', e.message); process.exit(1); });
let browser;
for (let i = 0; i < 60 && !browser; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch { await new Promise(r => setTimeout(r, 500)); } }
if (!browser) { console.log('FAIL the app did not start'); child.kill(); process.exit(1); }
const page = await until('main window', async () => browser.contexts()[0].pages().find(p => p.url().includes('app.html')));
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.waitForSelector('.rail');
await step('native part', async () => { const why = await call(page, 'native:status'); if (why && process.platform !== 'darwin') throw new Error(why); });
await step('full screen capture', async () => { await call(page, 'capture', { mode: 'full', after: 'library' }); await until('item', async () => (await call(page, 'lib:list')).length === 1); });
if (process.platform !== 'darwin') await step('opens at sign-in, and stops when it is turned off', async () => {
  const entry = () => {
    if (process.platform === 'linux') { const f = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'zarpa.desktop'); return existsSync(f) ? readFileSync(f, 'utf8') : ''; }
    return execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'], { encoding: 'utf8' }).split('\n').find(l => l.includes('--hidden')) ?? '';
  };
  console.log('     ', entry().trim().split('\n').find(l => l.includes('--hidden')));
  if (!entry().includes('--hidden')) throw new Error('it is not registered');
  await call(page, 'settings:set', { startup: false }); if (entry()) throw new Error('it is still registered');
});
await step('text recognition', async () => {
  const text = await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 500; c.height = 80; const q = c.getContext('2d'); q.fillStyle = '#fff'; q.fillRect(0, 0, 500, 80); q.fillStyle = '#111'; q.font = '24px sans-serif'; q.fillText('Captura lista 2026', 20, 50); return (await window.zarpaTest.recognize(c)).map(l => l.text).join(' '); });
  if (!/lista 2026/.test(text)) throw new Error(text);
});
await step('speech recognition', async () => {
  // The words of the test video, as sound for the recognizer.
  const pcm = await page.evaluate(async b64 => { const a = await new OfflineAudioContext(1, 16000, 16000).decodeAudioData(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer); return [...Array(16000).fill(0), ...a.getChannelData(0).slice(0, 16000 * 5.5), ...Array(16000).fill(0)]; }, readFileSync(new URL('voice.mp4', import.meta.url)).toString('base64'));
  await call(page, 'speech:get'); await until('model', async () => { const s = await call(page, 'speech:status'); if (s.error) throw new Error(s.error); return s.ready && !s.stage; }, 110000);
  await call(page, 'speech:open', 'es', 'es'); const said = await page.evaluate(p => window.zarpa.call('speech:text', Float32Array.from(p)), pcm); await call(page, 'speech:close'); console.log('     ', said); if (!/tutorial/.test(said)) throw new Error(said);
});
if (errors.length) { console.log('page errors:', errors); process.exitCode = 1; }
console.log(`version ${await call(page, 'app:info').then(i => i.version)}`);
child.kill();
process.exit();
