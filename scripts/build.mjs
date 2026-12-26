import { build } from 'esbuild';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { build as vite } from 'vite';

rmSync('dist', { recursive: true, force: true });
const common = { bundle: true, platform: 'node', target: 'node24', sourcemap: false, legalComments: 'none', logLevel: 'warning', external: ['electron', 'koffi'] };
await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts', 'src/main/native/helper.ts'], entryNames: '[name]', outdir: 'dist/main', format: 'esm' }),
  build({ ...common, entryPoints: ['src/main/native/speech.ts'], outfile: 'dist/main/speech.cjs', format: 'cjs' }),
  build({ ...common, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload/preload.cjs', format: 'cjs' }),
  vite({ logLevel: 'warn' }),
]);
// Everything that would otherwise come from the network: text and speech recognition, codes, camera background and PDF fonts.
const put = (from, to) => { mkdirSync(`dist/renderer/${to.slice(0, to.lastIndexOf('/'))}`, { recursive: true }); copyFileSync(`node_modules/${from}`, `dist/renderer/${to}`); };
put('tesseract.js/dist/worker.min.js', 'ocr/worker.min.js');
for (const v of ['simd-lstm', 'relaxedsimd-lstm', 'lstm']) put(`tesseract.js-core/tesseract-core-${v}.wasm.js`, `ocr/tesseract-core-${v}.wasm.js`);
for (const l of ['spa', 'eng']) put(`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `ocr/${l}.traineddata.gz`);
copyFileSync('node_modules/sherpa-onnx/sherpa-onnx-wasm-nodejs.wasm', 'dist/main/sherpa-onnx-wasm-nodejs.wasm');
put('zxing-wasm/dist/reader/zxing_reader.wasm', 'ml/zxing_reader.wasm');
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) put(`@mediapipe/tasks-vision/wasm/${f}`, `ml/${f}`);
