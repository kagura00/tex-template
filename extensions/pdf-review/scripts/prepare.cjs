const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'node_modules/pdfjs-dist');
const dest = path.join(root, 'media/pdfjs');
fs.mkdirSync(dest, { recursive: true });
for (const file of ['build/pdf.mjs', 'build/pdf.worker.mjs', 'web/pdf_viewer.css', 'LICENSE']) {
  const target = path.join(dest, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(source, file), target);
}
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'web/images']) {
  fs.cpSync(path.join(source, dir), path.join(dest, dir), { recursive: true });
}
// 同梱するUMD版はNodeの拡張ホストから読み込める。
fs.copyFileSync(path.join(root, 'node_modules/pdf-lib/dist/pdf-lib.min.js'), path.join(dest, 'pdf-lib.cjs'));
fs.copyFileSync(path.join(root, 'node_modules/pdf-lib/LICENSE.md'), path.join(dest, 'LICENSE-pdf-lib.md'));
for (const name of ['@pdf-lib/standard-fonts', '@pdf-lib/upng', 'pako', 'pdf-lib/node_modules/tslib']) {
  const dir = path.join(root, 'node_modules', name);
  for (const license of fs.readdirSync(dir).filter(s => /^(license|copyright|notice)/i.test(s))) {
    fs.copyFileSync(path.join(dir, license), path.join(dest, name.split('/').pop() + '-' + license));
  }
}
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
console.log('Bundled PDF.js assets prepared (no CDN).');
