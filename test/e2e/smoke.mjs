// Drives the real app: takes captures, edits, records and exports, and looks at the results.
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { call, failed, launch, onFail, sleep, step, until, windowOf } from './driver.mjs';

const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
// Stands in for GitHub: first a release whose installers are still being built, then the finished one.
let ready = false, asked = 0;
const feed = createServer((q, a) => { if (q.url === '/speech') { createReadStream(process.env.SPEECH_FILE).pipe(a); return; } asked++; a.setHeader('content-type', 'application/json'); a.end(JSON.stringify({ tag_name: 'v99.1.0', html_url: 'https://example.com/zarpa', assets: ready ? ['a.exe', 'a.dmg', 'a.deb'].map(name => ({ name })) : [] })); });
await new Promise(ok => feed.listen(0, '127.0.0.1', ok));
process.env.ZARPA_UPDATE_URL = `http://127.0.0.1:${feed.address().port}/`;
// A copy of the speech model on this disk, to repeat the tests without downloading it.
if (process.env.SPEECH_FILE) process.env.ZARPA_SPEECH_URL = `${process.env.ZARPA_UPDATE_URL}speech`;
const { app, page, errors, dir } = await launch();
const snap = async (name, w = page) => { if (shots) await w.screenshot({ path: path.join(shots, `${name}.png`) }); };
const list = () => call(page, 'lib:list');
const X = label => page.locator(`[aria-label="${label}"]`).first();
const nav = name => page.locator('.rail button', { hasText: name }).click();
const back = async () => { await sleep(100); const b = X('Volver'); if (await b.count()) await b.click(); };
onFail(async () => { await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => /overlay|frame|recorder/.test(w.webContents.getURL())).forEach(w => w.destroy())); await sleep(500); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('app.html')).show()); if (await page.locator('dialog').count()) await page.keyboard.press('Escape'); });
const native = await call(page, 'native:status');
console.log(`system ${process.platform}, native: ${native || 'ok'}`);

/** A window with known content: text, a button and a long page. */
await app.evaluate(async ({ BrowserWindow, screen }) => {
  const a = screen.getPrimaryDisplay().workArea, w = new BrowserWindow({ x: a.x + 40, y: a.y + 40, width: 760, height: 560, title: 'Prueba', autoHideMenuBar: true });
  globalThis.probe = w;
  let rows = ''; for (let i = 1; i <= 90; i++) rows += `<p style="margin:0;padding:9px 18px;border-bottom:1px solid #ccd;background:${i % 2 ? '#fff' : '#eef3f6'}">Renglón ${i} con valor ${(i * 7919) % 1000} y clave ${(i * 104729) % 99991}</p>`;
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<title>Prueba</title><body style="margin:0;font:18px Arial;color:#111"><header style="position:sticky;top:0;background:#134e6f;color:#fff;padding:14px 18px">Correo ana.lopez@example.com <button onclick="this.textContent='Listo'">Guardar cambios</button></header>${rows}`));
});
await sleep(800);
const area = await app.evaluate(({ screen }) => { const b = globalThis.probe.getContentBounds(), d = screen.getPrimaryDisplay(); return { x: b.x - d.bounds.x, y: b.y - d.bounds.y, w: b.width, h: b.height, sf: d.scaleFactor, dw: d.bounds.width, dh: d.bounds.height }; });
// The window must be painted before the program hides itself, as it is when a person has been using it.
const raise = async () => { await app.evaluate(async () => { globalThis.probe.show(); globalThis.probe.moveTop(); }); await sleep(700); };
/** A coarse look at the real screen, for the log of a machine without a monitor. */
const look = () => app.evaluate(async ({ desktopCapturer, BrowserWindow }) => {
  const [s] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1440, height: 900 } }), z = s.thumbnail.getSize(), b = s.thumbnail.toBitmap();
  const rows = []; for (let y = 50; y < z.height; y += 100) { let r = ''; for (let x = 20; x < z.width; x += 40) { const i = (y * z.width + x) * 4; r += ' .:-=+*#%@'[Math.min(9, (b[i] + b[i + 1] + b[i + 2]) / 77 | 0)]; } rows.push(r); }
  return `${z.width}x${z.height}\n${rows.join('\n')}\n${JSON.stringify(BrowserWindow.getAllWindows().map(w => [w.getTitle(), w.isVisible(), w.getBounds()]))}`;
});
/** Starts a capture and selects a rectangle in the overlay. */
async function grab(req, sel, more) {
  const before = (await list()).length;
  void call(page, 'capture', req).catch(e => errors.push(String(e)));
  const o = await windowOf(app, 'overlay.html');
  await until('overlay visible', () => o.evaluate(() => !!document.querySelector('.tip')));
  await sleep(400);
  if (sel) { await o.mouse.move(sel.x, sel.y); await o.mouse.down(); await o.mouse.move(sel.x + sel.w / 2, sel.y + sel.h / 2); await o.mouse.move(sel.x + sel.w, sel.y + sel.h); await snap(`overlay-${req.mode}`, o); await o.mouse.up().catch(() => {}); }
  await more?.(o);
  return { before, o };
}
const fresh = n => until('new item', async () => { const l = await list(); return l.length > n && l[0]; });
const inner = { x: area.x + 10, y: area.y + 10, w: 500, h: 240 };

await step('settings are saved', async () => { await nav('Ajustes'); await page.getByLabel('Sonido al capturar').check(); await until('saved', async () => JSON.parse(readFileSync(path.join(dir, 'profile/settings.json'), 'utf8')).sound === true); await page.getByLabel('Sonido al capturar').uncheck(); await snap('settings'); });
await step('home', async () => { await nav('Capturar'); await snap('home'); });
await step('looks for updates on its own', async () => {
  await until('the first look', async () => asked > 0); await sleep(300); if (await page.locator('.rail .new').count()) throw new Error('announced before its installers exist');
  if (await call(page, 'app:update')) throw new Error('offered before its installers exist');
  ready = true; await call(page, 'app:update'); await page.waitForSelector('.rail .new'); await snap('update');
  await nav('Ajustes'); const box = page.getByLabel('Buscar versiones nuevas cada día'); if (!await box.isChecked()) throw new Error('off by default'); await box.uncheck(); await until('saved', async () => (await call(page, 'settings:get')).updates === false); await box.check(); await nav('Capturar');
});
await step('region capture opens the editor', async () => {
  await raise();
  const { before } = await grab({ mode: 'region' }, inner);
  const i = await fresh(before);
  if (Math.abs(i.w - 500 * area.sf) > 2 || Math.abs(i.h - 240 * area.sf) > 2) throw new Error(`size ${i.w}x${i.h}`);
  await page.waitForSelector('.stage canvas'); await until('preview', async () => existsSync(path.join(dir, 'WaterMirror Capture/Biblioteca', i.id, 'preview.png')));
  const c = await page.evaluate(async id => { const b = await createImageBitmap(await (await fetch(`zarpa://lib/${id}/base.png`)).blob()), k = document.createElement('canvas'); k.width = b.width; k.height = b.height; const q = k.getContext('2d'); q.drawImage(b, 0, 0); return [...q.getImageData(b.width - 30, 6, 1, 1).data]; }, i.id);
  if (Math.abs(c[0] - 0x13) + Math.abs(c[1] - 0x4e) + Math.abs(c[2] - 0x6f) > 24) throw new Error(`unexpected colour ${c}; screen now: ${await look()}`);
});
await step('clipboard has the image', async () => { const i = await until('clipboard', () => call(page, 'clip:read')); if (!i.type.startsWith('image/')) throw new Error(i.type); });
await step('annotate, undo and redo', async () => {
  await page.waitForSelector('.stage canvas');
  const b = await page.locator('.stage').boundingBox(), at = (x, y) => [b.x + b.width * x, b.y + b.height * y];
  const drag = async (key, a, z) => { await page.keyboard.press(key); await page.mouse.move(...at(...a)); await page.mouse.down(); await page.mouse.move(...at((a[0] + z[0]) / 2, (a[1] + z[1]) / 2)); await page.mouse.move(...at(...z)); await page.mouse.up(); };
  await drag('a', [.1, .8], [.35, .5]); await drag('r', [.5, .5], [.7, .7]); await drag('o', [.75, .3], [.9, .45]); await drag('p', [.1, .3], [.3, .35]); await drag('h', [.4, .3], [.6, .33]); await drag('b', [.1, .55], [.3, .65]); await drag('m', [.72, .6], [.9, .95]); await drag('l', [.05, .05], [.95, .95]);
  await page.keyboard.press('n'); await page.mouse.click(...at(.45, .85)); await page.mouse.click(...at(.55, .85)); await page.keyboard.press('s'); await page.mouse.click(...at(.64, .85));
  await drag('c', [.35, .1], [.6, .3]); await page.locator('.textbox').fill('Este botón guarda'); await page.keyboard.press('Escape');
  await drag('t', [.05, .7], [.3, .8]); await page.locator('.textbox').fill('Ojo aquí'); await page.keyboard.press('Escape');
  const id = (await list())[0].id, doc = () => call(page, 'lib:json', id, 'doc.json');
  const d = await until('saved', async () => { const x = await doc(); return x.objects.filter(o => !o.cursor).length === 13 && x; });
  const steps = d.objects.filter(o => o.type === 'step').map(o => o.n); if (steps.join() !== '1,2') throw new Error(`steps ${steps}`);
  await snap('editor');
  await page.keyboard.press('Control+z'); await until('undo', async () => (await doc()).objects.filter(o => !o.cursor).length === 12); await page.keyboard.press('Control+y'); await until('redo', async () => (await doc()).objects.filter(o => !o.cursor).length === 13);
});
await step('crop, cut out and finish', async () => {
  const id = (await list())[0].id, doc = () => call(page, 'lib:json', id, 'doc.json'), d0 = await doc();
  await page.keyboard.press('k'); let b = await page.locator('.stage').boundingBox();
  await page.mouse.move(b.x + 40, b.y + b.height * .4); await page.mouse.down(); await page.mouse.move(b.x + 60, b.y + b.height * .5); await page.mouse.move(b.x + 60, b.y + b.height * .6); await page.mouse.up();
  const d1 = await until('cut', async () => { const x = await doc(); return x.h < d0.h && x; });
  await page.keyboard.press('x'); b = await page.locator('.stage').boundingBox();
  await page.mouse.move(b.x + b.width, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width * .9, b.y + b.height / 2); await page.mouse.move(b.x + b.width * .8, b.y + b.height / 2); await page.mouse.up(); await page.keyboard.press('Enter');
  await until('crop', async () => Math.abs((await doc()).w - d1.w * .8) < 6);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.locator('.looks button').nth(4).click();
  await until('finish', async () => { const i = (await list()).find(x => x.id === id), x = await doc(); return x.fx.padding === 48 && i.w > x.w + 90; });
  await snap('finish');
});
await step('export png, jpg, webp and pdf', async () => {
  const out = path.join(dir, 'WaterMirror Capture'), n = readdirSync(out).length;
  await page.keyboard.press('Control+s'); await until('file', async () => readdirSync(out).length > n);
  const f = readdirSync(out).find(x => x.endsWith('.png')); if (readFileSync(path.join(out, f)).readUInt32BE(0) !== 0x89504e47) throw new Error('not a png');
  const magic = { JPG: 'ffd8ff', WEBP: '52494646', PDF: '25504446' };
  for (const [kind, head] of Object.entries(magic)) {
    const f = path.join(dir, `salida.${kind.toLowerCase()}`); await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, f);
    await page.locator('.bar button', { hasText: 'Compartir' }).click(); await page.locator('.menu button', { hasText: kind }).first().click(); await until(kind, async () => existsSync(f) && readFileSync(f).length > 500);
    if (!readFileSync(f).toString('hex').startsWith(head)) throw new Error(`${kind}: ${readFileSync(f).subarray(0, 8).toString('hex')}`);
  }
});
await step('recognize text and hide the email', async () => {
  await back(); await raise();
  const { before } = await grab({ mode: 'region' }, { x: area.x, y: area.y, w: 740, h: 300 });
  await fresh(before); await page.waitForSelector('.stage canvas');
  await page.locator('.bar button', { hasText: 'Texto' }).click(); await page.locator('.menu button', { hasText: 'Ocultar datos' }).click();
  await page.locator('dialog button', { hasText: 'Ocultar 1' }).click({ timeout: 60000 });
  const id = (await list())[0].id;
  await until('blur', async () => (await call(page, 'lib:json', id, 'doc.json')).objects.some(o => o.type === 'blur' && o.mode === 'solid' && o.w > 150));
  const ocr = await until('ocr', async () => (await list())[0].ocr); if (!/Rengl[oó]n 3/.test(ocr)) throw new Error(ocr.slice(0, 200));
  await snap('redact');
  await page.keyboard.press('w'); await page.waitForSelector('.word'); await snap('words'); const w = await page.locator('.word').nth(3).boundingBox(); await page.mouse.click(w.x + w.width / 2, w.y + w.height / 2); await page.locator('.textbox').fill('Texto cambiado'); await page.keyboard.press('Escape');
  await page.locator('.bar button', { hasText: 'Texto' }).click(); await page.locator('.menu button', { hasText: 'Simplificar' }).click();
  await until('simplify', async () => (await call(page, 'lib:json', id, 'doc.json')).objects.filter(o => o.type === 'rect').length > 3, 60000); await snap('simplify');
});
await step('window capture', async () => {
  await back(); if (native) return; await raise();
  const { before } = await grab({ mode: 'window' }, null, async o => { const p = await o.evaluate(() => window.zarpa.call('overlay:init').then(i => i.windows.map(w => ({ t: w.title, x: w.x, y: w.y, w: w.w, h: w.h })))); if (!p.some(w => w.t === 'Prueba')) throw new Error(`windows: ${JSON.stringify(p)}`); await o.mouse.move(area.x + 200, area.y + 200); await sleep(150); await snap('overlay-window', o); await o.mouse.click(area.x + 200, area.y + 200).catch(() => {}); });
  const i = await fresh(before); if (i.source !== 'Prueba' || i.w < area.w * area.sf - 4) throw new Error(JSON.stringify(i));
});
await step('scrolling capture', async () => {
  await back(); if (native) return; await raise();
  const { before } = await grab({ mode: 'scroll' }, { x: area.x, y: area.y, w: area.w - 2, h: area.h - 2 }, async o => { await snap('overlay-scroll-ready', o); await o.locator('.bar .go').click().catch(() => {}); });
  const i = await until('scroll done', async () => { const l = await list(); return l.length > before && l[0]; }, 90000);
  const full = await app.evaluate(() => globalThis.probe.webContents.executeJavaScript('document.documentElement.scrollHeight'));
  if (Math.abs(i.h - full * area.sf) > 6) throw new Error(`height ${i.h}, expected ${full * area.sf}`);
  await page.waitForSelector('.stage canvas'); await snap('scroll');
});
await step('several regions, freehand, full screen, repeat and colour', async () => {
  await back(); await raise();
  let g = await grab({ mode: 'multi', after: 'library' }, { x: area.x, y: area.y, w: 100, h: 60 }, async o => { await o.mouse.move(area.x + 200, area.y + 100); await o.mouse.down(); await o.mouse.move(area.x + 260, area.y + 150); await o.mouse.move(area.x + 300, area.y + 180); await o.mouse.up(); await sleep(100); await o.locator('.bar .go').click().catch(() => {}); });
  let i = await fresh(g.before); if (Math.abs(i.w - 300 * area.sf) > 2) throw new Error(`multi ${i.w}`);
  g = await grab({ mode: 'freehand', after: 'library' }, null, async o => { await o.mouse.move(area.x + 20, area.y + 20); await o.mouse.down(); for (const [x, y] of [[220, 30], [200, 160], [30, 140]]) await o.mouse.move(area.x + x, area.y + y, { steps: 4 }); await o.mouse.up(); });
  i = await fresh(g.before); if (i.w < 180 * area.sf) throw new Error(`freehand ${i.w}`);
  let n = (await list()).length; await call(page, 'capture', { mode: 'full', after: 'library' }); i = await fresh(n); if (Math.abs(i.w - area.dw * area.sf) > 2) throw new Error(`full ${i.w}`);
  n = (await list()).length; await call(page, 'capture', { mode: 'last', after: 'library' }); await fresh(n);
  await grab({ mode: 'color' }, null, async o => { await o.mouse.move(area.x + area.w - 30, area.y + 12); await sleep(100); await o.mouse.click(area.x + area.w - 30, area.y + 12).catch(() => {}); }); await sleep(300);
});
await step('escape cancels', async () => { const { before, o } = await grab({ mode: 'region' }); await o.keyboard.press('Escape').catch(() => {}); await until('closed', async () => o.isClosed()); if ((await list()).length !== before) throw new Error('an item was created'); await until('back', async () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(w => w.webContents.getURL().includes('app.html') && w.isVisible()))); });
await step('grab text', async () => { await raise(); await grab({ mode: 'text' }, { x: area.x, y: area.y + 60, w: 700, h: 200 }); const v = await until('text', async () => page.locator('dialog textarea').inputValue({ timeout: 500 }), 60000); if (!/valor \d+/.test(v)) throw new Error(v); await snap('text'); await page.locator('dialog footer .primary').click(); });
await step('read a QR code', async () => {
  // Made by hand for this test: it says https://example.com/watermirror
  const { prepareZXingModule, writeBarcode } = await import('zxing-wasm/full'); prepareZXingModule({ overrides: { wasmBinary: readFileSync('node_modules/zxing-wasm/dist/full/zxing_full.wasm').buffer } });
  const { svg } = await writeBarcode('https://example.com/watermirror', { format: 'QRCode', scale: 5 });
  await app.evaluate((_e, s) => globalThis.probe.webContents.executeJavaScript(`{ const d = document.createElement('div'); d.id = 'qr'; d.style = 'position:fixed;left:20px;top:80px;background:#fff;padding:20px;line-height:0'; d.innerHTML = ${JSON.stringify(s)}; document.body.append(d); }`), svg);
  await raise(); await grab({ mode: 'code' }, { x: area.x, y: area.y + 60, w: 400, h: 380 });
  await until('code', async () => (await page.locator('dialog .code p').textContent({ timeout: 500 })) === 'https://example.com/watermirror', 30000); await snap('code'); await page.locator('dialog footer .primary').click();
  await app.evaluate(() => globalThis.probe.webContents.executeJavaScript("document.getElementById('qr').remove()"));
});
await step('pin a capture', async () => {
  await raise(); const { before } = await grab({ mode: 'region', after: 'pin' }, inner); await fresh(before);
  const p = await windowOf(app, 'pin.html'); await p.waitForSelector('img');
  const box = () => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find(x => x.webContents.getURL().includes('pin.html')); return w && { ...w.getBounds(), top: w.isAlwaysOnTop(), seen: w.isVisible() }; });
  const a = await until('pinned', async () => { const b = await box(); return b?.seen && b; }); if (!a.top || Math.abs(a.width - inner.w) > 2 || Math.abs(a.height - inner.h) > 2) throw new Error(JSON.stringify(a));
  await p.mouse.move(100, 100); await snap('pin', p); await p.mouse.wheel(0, -100); await until('bigger', async () => (await box()).width > a.width + 20);
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('Escape').catch(() => {}); await until('gone', async () => !await box());
});
await step('time-lapse', async () => { await raise(); const { before } = await grab({ mode: 'timelapse', every: 1, count: 3, after: 'library' }, inner, o => o.locator('.bar .go').click()); await until('three', async () => (await list()).length >= before + 3); await until('bar closed', async () => !app.windows().some(w => !w.isClosed() && w.url().includes('#bar'))); });
await step('step guide', async () => {
  if (native || process.platform === 'darwin') return; await raise();
  const n = (await list()).length; void call(page, 'capture', { mode: 'steps' });
  await sleep(700); const bar = await windowOf(app, 'frame.html#bar'); await sleep(600);
  // A real click of the system, so that the native part is tested too.
  for (const [x, y] of [[area.x + 330, area.y + 25], [area.x + 200, area.y + 200]]) { await systemClick(x, y); await sleep(700); }
  await snap('hud', bar); await bar.locator('button').click().catch(() => {});
  const i = await fresh(n); if (i.type !== 'guide') throw new Error(i.type);
  const g = await call(page, 'lib:json', i.id, 'guide.json'); if (g.steps.length !== 2) throw new Error(`${g.steps.length} steps`); console.log('     titles:', g.steps.map(s => s.title).join(' | '));
  await page.waitForSelector('.guide section'); await sleep(500); await snap('guide');
  await page.locator('.bar button', { hasText: 'Exportar' }).click(); await page.locator('.menu button', { hasText: 'una sola imagen' }).click(); await until('poster', async () => (await list())[0].mode === 'guide'); await page.waitForSelector('.stage canvas'); await snap('poster');
});
async function systemClick(x, y) { await promisify(execFile)(process.execPath, ['test/e2e/click.mjs', Math.round(x * area.sf), Math.round(y * area.sf)].map(String)); }
await step('record the screen', async () => {
  await back(); await raise();
  await call(page, 'settings:set', { recorder: { ...(await call(page, 'settings:get')).recorder, keys: true, mic: process.platform !== 'darwin', cam: process.platform !== 'darwin', camBlur: false, countdown: 0, fps: 30 } });
  const { before } = await grab({ mode: 'video' }, inner, async o => { await snap('overlay-video-ready', o); await o.locator('.bar .go').click().catch(() => {}); });
  const r = await windowOf(app, 'recorder.html'); await until('ready', () => r.evaluate(() => !document.querySelector('.setup footer .primary').disabled)); await sleep(700); await snap('recorder', r);
  await r.locator('footer .primary').click(); await r.waitForSelector('.strip .time'); const began = Date.now(); await sleep(2500); await snap('recorder-on', r);
  if (!native && process.platform !== 'darwin') { await r.evaluate(() => { window.pressed = []; window.zarpa.on('keys', k => window.pressed.push(k.join(' '))); }); await promisify(execFile)(process.execPath, ['test/e2e/keys.mjs']); await until('shortcut', async () => (await r.evaluate(() => window.pressed)).includes('Ctrl K')); await systemClick(area.x + 200, area.y + 200); }
  await r.locator('[aria-label="Pausa"]').click(); const held = Date.now(); await sleep(1500); await r.locator('[aria-label="Seguir"]').click(); const pause = Date.now() - held; await sleep(1500);
  await r.locator('.strip .primary').click(); const expected = (Date.now() - began - pause) / 1000;
  const i = await until('video', async () => { const l = await list(); return l.length > before && l[0].type === 'video' && l[0]; }, 40000);
  if (Math.abs(i.duration - expected) > 1) throw new Error(`duration ${i.duration}, expected ${expected}`);
  await page.waitForSelector('.clip'); await until('frame', () => page.evaluate(() => document.querySelector('.screen video').readyState >= 2)); await sleep(500); await snap('video');
  const meta = await page.evaluate(() => { const v = document.querySelector('.screen video'); return { d: v.duration, w: v.videoWidth, h: v.videoHeight }; }); if (Math.abs(meta.d - i.duration) > 0.6 || meta.w !== i.w) throw new Error(JSON.stringify([meta, i]));
});
await step('zoom that follows the clicks', async () => {
  if (native || process.platform === 'darwin') return;
  const id = (await list()).find(i => i.type === 'video').id, clicks = await call(page, 'lib:json', id, 'clicks.json'); if (clicks.length !== 1 || Math.abs(clicks[0].x - 190 / 500) > .02 || Math.abs(clicks[0].y - 190 / 240) > .02) throw new Error(JSON.stringify(clicks));
  await page.locator('.controls button', { hasText: 'Mejorar' }).click(); await page.locator('.menu button', { hasText: 'automático' }).click(); await page.waitForSelector('.lane button'); await page.locator('.lane button').click(); await sleep(400);
  if (!/scale\(1\.8\)/.test(await page.locator('.screen video').getAttribute('style'))) throw new Error(await page.locator('.screen video').getAttribute('style')); await snap('zoom');
  await page.keyboard.press('Delete'); await until('removed', async () => !await page.locator('.lane').count());
});
await step('split, trim and export the video', async () => {
  const n = (await list()).length, t = await page.locator('.track').boundingBox();
  await page.mouse.click(t.x + t.width * .5, t.y + 30); await page.keyboard.press('s'); await until('two clips', async () => await page.locator('.clip').count() === 2); await page.locator('.clip').first().click(); await page.keyboard.press('Delete'); await until('one clip', async () => await page.locator('.clip').count() === 1);
  await page.locator('.bar .primary').click(); await snap('export'); await page.locator('dialog button', { hasText: 'en la biblioteca' }).click();
  const i = await until('export', async () => { const l = await list(); return l.length > n && !await page.locator('dialog').count() && l[0]; }, 60000);
  const v = await page.evaluate(async id => { const e = document.createElement('video'); e.src = `zarpa://lib/${id}/video.mp4`; await new Promise((ok, no) => { e.onloadedmetadata = ok; e.onerror = () => no(new Error('unreadable')); }); return e.duration; }, i.id); if (Math.abs(v - i.duration) > 0.4 || v < 1) throw new Error(`${v} against ${i.duration}`);
});
await step('gif', async () => {
  const f = path.join(dir, 'salida.gif'); await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, f);
  await page.locator('.bar .primary').click(); await page.locator('dialog [role=radio]', { hasText: 'GIF' }).click(); await page.locator('dialog .primary').click(); await until('gif', async () => existsSync(f), 60000); if (readFileSync(f).subarray(0, 3).toString() !== 'GIF') throw new Error('not a gif');
});
await step('captions, silences and speed', async () => {
  await back(); await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.resolve('test/e2e/voice.mp4'));
  await nav('Capturar'); await page.locator('button', { hasText: 'Abrir archivo' }).click(); await page.waitForSelector('.clip'); await page.locator('.bar button', { hasText: 'Subtítulos' }).click(); await sleep(300); await snap('captions-get');
  await page.locator('.captions button', { hasText: 'Descargar' }).click(); const go = page.locator('.captions button', { hasText: 'Generar' });
  await until('model', async () => { const e = await page.locator('.captions .err').count(); if (e) throw new Error(await page.locator('.captions .err').textContent()); return go.count(); }, 100000);
});
await step('write the captions', async () => {
  const lines = async () => (await page.locator('.captions textarea').evaluateAll(l => l.map(x => x.value))).join(' ');
  await page.locator('.captions button', { hasText: 'Generar' }).click(); await page.waitForSelector('.captions textarea', { timeout: 90000 }); const es = await lines(); console.log('     es:', es); if (!/tutorial/.test(es) || !/programa/.test(es)) throw new Error(es);
  await page.locator('.when').first().click(); await sleep(400); await snap('captions');
  await page.locator('.captions select').nth(1).selectOption('en'); await page.locator('.captions button', { hasText: 'Volver a generarlos' }).click(); await until('english', async () => /screen/i.test(await lines()), 90000); console.log('     en:', await lines());
  const srt = path.join(dir, 'salida.srt'); await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, srt);
  await page.locator('.captions footer button', { hasText: 'Guardar' }).click(); await page.locator('.menu button', { hasText: 'SRT' }).click(); await until('srt', async () => /-->/.test(readFileSync(srt, 'utf8')));
});
await step('silences, speed and export with captions', async () => {
  await page.locator('.controls button', { hasText: 'Mejorar' }).click(); await page.locator('.menu button', { hasText: 'silencios' }).click(); await until('cut', async () => await page.locator('.clip').count() === 2, 30000);
  await page.locator('.clip').first().click(); await page.locator('.speed').selectOption('2'); const id = (await list())[0].id, p = await until('speed', async () => { const v = await call(page, 'lib:json', id, 'video.json'); return v.clips[0].speed === 2 && v; });
  // Playing goes on from the fast clip to the next one.
  await page.keyboard.press('Home'); await page.locator('.controls .primary').click(); const clock = async () => { const [, m, s] = /(\d+):([\d.]+)/.exec(await page.locator('.time').textContent()); return m * 60 + +s; }; await sleep(1200); await snap('playing'); const half = await clock(); if (half < .4) throw new Error(`the clock is at ${half}`); await until('second clip', async () => await clock() > (p.clips[0].out - p.clips[0].in) / 2 + .5); await page.locator('.controls .primary').click();
  const want = p.clips.reduce((a, c) => a + (c.out - c.in) / (c.speed ?? 1), 0), n = (await list()).length; if (want > 9) throw new Error(`length ${want}`);
  await page.locator('.bar .primary').click(); await snap('export-captions'); await page.locator('dialog button', { hasText: 'en la biblioteca' }).click(); const i = await until('export', async () => { const l = await list(); return l.length > n && !await page.locator('dialog').count() && l[0]; }, 90000);
  await sleep(500); await snap('exported');
  const got = await page.evaluate(async id => {
    const v = document.createElement('video'); v.crossOrigin = 'anonymous'; v.src = `zarpa://lib/${id}/video.mp4`; await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('unreadable')); });
    const a = await new OfflineAudioContext(1, 48000, 48000).decodeAudioData(await (await fetch(v.src)).arrayBuffer()), d = a.getChannelData(0), loud = Math.sqrt(d.reduce((s, x) => s + x * x, 0) / d.length);
    v.currentTime = 1; await new Promise(ok => { v.onseeked = ok; }); const c = document.createElement('canvas'), q = c.getContext('2d'); c.width = v.videoWidth; c.height = v.videoHeight; q.drawImage(v, 0, 0);
    // The plate of the caption, at the bottom of the picture.
    const px = q.getImageData(0, Math.round(c.height * .9), c.width, 1).data; let dark = 0; for (let k = 0; k < px.length; k += 4) if (px[k] + px[k + 1] + px[k + 2] < 220) dark++;
    return { d: v.duration, sound: a.duration, loud, dark: dark / c.width };
  }, i.id);
  console.log('    ', JSON.stringify({ want, ...got })); if (Math.abs(got.d - want) > .4 || Math.abs(got.sound - want) > .4 || got.loud < .01 || got.dark < .1) throw new Error('unexpected video');
});
await step('library search, tags and view', async () => {
  await back(); await nav('Biblioteca'); await page.waitForSelector('.card'); await sleep(500); await snap('library');
  await page.locator('.search input').fill('renglon valor'); await until('found', async () => { const n = await page.locator('.card').count(); return n > 0 && n < (await list()).length; }); await page.locator('.search input').fill('');
});
await step('templates', async () => { await nav('Plantillas'); await page.locator('.plus').click(); for (let i = 0; i < 3; i++) await page.locator('dialog .card').nth(i).click(); await page.locator('dialog .primary').click(); await page.locator('.compose input').first().fill('Cómo guardar'); await snap('templates'); await page.locator('.foot .primary').click(); await page.waitForSelector('.stage canvas'); await sleep(700); await snap('template-result'); });
await step('batch', async () => {
  await back(); await nav('Lotes'); await page.locator('.plus').click(); for (let i = 0; i < 3; i++) await page.locator('dialog .card').nth(i).click(); await page.locator('dialog .primary').click(); await snap('batch');
  const d = path.join(dir, 'lote'); mkdirSync(d); await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, d);
  await page.locator('.foot .primary').click(); await until('three files', async () => readdirSync(d).length === 3, 60000);
});
await step('open a project, a PDF and a video', async () => {
  const n = (await list()).length, l = await list(), vid = path.join(dir, 'WaterMirror Capture/Biblioteca', l.find(i => i.type === 'video').id, 'video.mp4'), pdf = path.join(dir, 'x.pdf'), { writeFileSync } = await import('node:fs');
  writeFileSync(pdf, Buffer.from(await page.evaluate(async () => Array.from(await window.zarpa.call('paper', '<h1>Hola PDF</h1>', false)))));
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: p }); }, [vid, pdf]);
  await nav('Capturar'); await page.locator('button', { hasText: 'Abrir archivo' }).click(); await until('both', async () => (await list()).length === n + 2, 30000);
});
await step('english and dark theme', async () => { await call(page, 'settings:set', { lang: 'en', theme: 'dark' }); await page.locator('.rail button', { hasText: 'Capture' }).click(); await sleep(300); await snap('home-dark'); await call(page, 'settings:set', { lang: 'es', theme: 'light' }); });
const real = errors.filter(e => !/Autofill|dbus|ResizeObserver|Error in (box|pix)/.test(e));
if (real.length) { console.log('ERRORS\n' + real.join('\n')); process.exitCode = 1; }
await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
await Promise.race([app.waitForEvent('close').catch(() => {}), sleep(8000)]);
console.log(failed() ? `${failed()} steps failed` : 'all steps passed');
process.exit();
