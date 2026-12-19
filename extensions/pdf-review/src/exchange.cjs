const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual, promisify } = require('node:util');
const { execFile } = require('node:child_process');
const model = require('./model.cjs');

// 同一の配布原本からの分岐でも、削除の意図や変更順序は推測しない。
function merge(base, incoming) {
  const result = structuredClone(base);
  result.id = randomUUID();
  result.createdAt = new Date().toISOString();
  const index = new Map(result.threads.map(t => [t.id, t]));
  let reopened = 0;
  for (const review of incoming) {
    if (review.pdf.sha256 !== base.pdf.sha256) throw new Error('異なる版のPDFは統合できません。改訂版への引き継ぎを使用してください。');
    for (const source of review.threads) {
      const current = index.get(source.id);
      if (!current) {
        const copy = structuredClone(source);
        result.threads.push(copy);
        index.set(copy.id, copy);
        continue;
      }
      if (!isDeepStrictEqual(current.anchor, source.anchor)) throw new Error('同じスレッドの範囲が異なります。両方のレビューを確認してください。');
      const messages = new Map(current.messages.map(m => [m.id, m]));
      for (const msg of source.messages) {
        const old = messages.get(msg.id);
        if (!old) current.messages.push(structuredClone(msg));
        else if (!isDeepStrictEqual(old, msg)) throw new Error('同じコメントに異なる編集があります。内容を確認してから統合してください。');
      }
      if (current.status !== source.status) {
        current.status = 'open';
        reopened++;
      }
    }
  }
  if (result.threads.some(t => t.anchor.pending)) result.version = 2;
  return { review: model.validate(result), reopened };
}

const normalize = s => s.normalize('NFC').replace(/\s/gu, '');
function pagesFromBbox(xml) {
  // Poppler -bbox の固定形式のみを扱う。外部エンティティは解決しない。
  const pages = [];
  for (const page of xml.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)) {
    const height = Number(page[2]), words = [];
    let text = '';
    for (const w of page[3].matchAll(/<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">([^<]*)<\/word>/g)) {
      const str = normalize(w[5].replace(/&(amp|quot|apos|lt|gt);/g, (_, k) => ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' })[k]));
      if (!str) continue;
      const rect = [Number(w[1]), height - Number(w[4]), Number(w[3]), height - Number(w[2])];
      words.push({ start: text.length, end: text.length + str.length, rect });
      text += str;
    }
    pages.push({ width: Number(page[1]), height, words, text });
  }
  return pages;
}

function uniqueAnchor(quote, pages) {
  const needle = normalize(quote);
  if (Array.from(needle).length < 4) return;
  let found;
  for (let i = 0; i < pages.length; i++) {
    const { text, height, words } = pages[i];
    const at = text.indexOf(needle);
    if (at < 0) continue;
    if (found || text.indexOf(needle, at + 1) >= 0) return;
    const rects = words.filter(w => w.start < at + needle.length && w.end > at).map(w => w.rect);
    if (!rects.length) return;
    const [l, b, r, t] = rects[0];
    found = { page: i + 1, quote, rects, point: { x: (l + r) / 2, y: height - (b + t) / 2 } };
  }
  if (found) {
    try { model.validateAnchor(found); } catch { return; }
    return found;
  }
}

// 既に読み込んだバイト列を渡す。処理中にファイルが差し替わっても座標を混ぜない。
async function extractPages(bytes) {
  const { PDFDocument, PDFName } = require('../media/pdfjs/pdf-lib.cjs');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const task = promisify(execFile)('pdftotext', ['-bbox', '-enc', 'UTF-8', '-', '-'],
    { timeout: 30000, maxBuffer: 24 * 1024 * 1024, windowsHide: true });
  task.child.stdin.on('error', () => {}); // 早期終了時の失敗は execFile で受け取る
  task.child.stdin.end(bytes);
  const { stdout } = await task;
  const pages = pagesFromBbox(stdout);
  const actual = doc.getPages();
  if (!actual.length || pages.length !== actual.length || actual.some((page, i) => {
    const { x, y, width, height } = page.getCropBox();
    return x || y || page.getRotation().angle || (page.node.lookup(PDFName.of('UserUnit'))?.asNumber() ?? 1) !== 1 ||
      Math.abs(width - pages[i].width) > 0.01 || Math.abs(height - pages[i].height) > 0.01 ||
      page.getMediaBox().x || page.getMediaBox().y;
  })) throw new Error('回転・切り抜き・特殊なページ寸法のため自動照合を省略しました。');
  return pages;
}

function transfer(previous, target, pages) {
  const review = structuredClone(target);
  let pending = 0;
  review.threads = structuredClone(previous.threads);
  for (const thread of review.threads) {
    const original = thread.anchor;
    const matched = previous.pdf.sha256 === target.pdf.sha256 && !original.pending ? original : uniqueAnchor(original.quote, pages);
    if (matched) thread.anchor = matched;
    else {
      pending++;
      // 旧拡張が以前のページに表示しないよう、要確認を含む間だけ形式を更新。
      review.version = 2;
      thread.anchor = { pending: true, page: 0, rects: [], quote: original.quote, point: { x: 0, y: 0 } };
    }
  }
  return { review: model.validate(review), pending };
}

module.exports = { merge, transfer, pagesFromBbox, extractPages };
