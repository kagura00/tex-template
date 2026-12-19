const { PDFDocument, PDFName, PDFString, PDFHexString, PDFArray, PDFDict, PDFRef, PDFStream } = require('../media/pdfjs/pdf-lib.cjs');
const { randomUUID } = require('node:crypto');
const model = require('./model.cjs');

const key = PDFName.of;
const str = PDFHexString.fromText;
function read(dict, name) {
  const value = dict.lookup(key(name));
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : '';
}
function numbers(dict, name) {
  const value = dict.lookup(key(name));
  if (!(value instanceof PDFArray)) return [];
  return value.asArray().map(n => dict.context.lookup(n)?.asNumber?.());
}
function rectangles(dict) {
  const quads = numbers(dict, 'QuadPoints'), rects = [];
  if (quads.length && quads.length % 8 === 0) {
    for (let j = 0; j < quads.length; j += 8) {
      const x = [0, 2, 4, 6].map(k => quads[j + k]);
      const y = [1, 3, 5, 7].map(k => quads[j + k]);
      rects.push([Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]);
    }
  } else rects.push(numbers(dict, 'Rect'));
  return rects;
}
function readDate(dict) {
  for (const field of ['CreationDate', 'M']) {
    try {
      const value = dict.lookup(key(field))?.decodeDate?.();
      if (value) return value.toISOString();
    } catch { /* 一部のPDFでは日付が省略・独自形式 */ }
  }
  return new Date().toISOString();
}

const markup = ['Highlight', 'Underline', 'StrikeOut', 'Squiggly'];
const supported = [...markup, 'Square', 'Text', 'FreeText'];

// pdf-lib は参照を外した間接オブジェクトも保存する。古い本文・外観を
// 表示用コピーに残さないよう、トレーラーから辿れるオブジェクトだけを残す。
function discardUnreferenced(context) {
  const stack = Object.values(context.trailerInfo), seen = new Set();
  while (stack.length) {
    const object = stack.pop();
    if (!object || seen.has(object)) continue;
    seen.add(object);
    if (object instanceof PDFRef) stack.push(context.lookup(object));
    else if (object instanceof PDFStream) stack.push(object.dict);
    else if (object instanceof PDFDict) {
      for (const [, value] of object.entries()) stack.push(value);
    } else if (object instanceof PDFArray) {
      for (const value of object.asArray()) stack.push(value);
    }
  }
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!seen.has(ref)) context.delete(ref);
  }
}

async function importPdf(bytes, name) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const rows = new Map(), threads = [];
  let skipped = 0;
  for (const [i, page] of pdf.getPages().entries()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    const { x, y, height } = page.getCropBox();
    const unit = page.node.lookup(key('UserUnit'))?.asNumber() ?? 1;
    for (let j = 0; j < annots.size(); j++) {
      const dict = annots.lookup(j);
      if (!(dict instanceof PDFDict)) continue;
      const type = dict.get(key('Subtype'))?.toString();
      if (['/Link', '/Popup', '/Widget'].includes(type)) continue;
      const body = read(dict, 'Contents').trim();
      if (!body || !supported.includes(type?.slice(1))) {
        skipped++; continue;
      }
      const rects = rectangles(dict), [l, b, r, t] = rects[0];
      const anchor = { page: i + 1, rects, quote: read(dict, 'TexQuote'), annotationType: type.slice(1),
        point: { x: ((l + r) / 2 - x) * unit, y: (y + height - (b + t) / 2) * unit } };
      const message = { id: read(dict, 'TexMessage') || randomUUID(), author: read(dict, 'T').trim() || 'PDF', body, createdAt: readDate(dict) };
      rows.set(dict, { anchor, message, parent: dict.lookup(key('IRT')), dict });
    }
  }
  // /IRT はページ内の並びに依存しない。深い返信も親スレッドへまとめる。
  for (const row of rows.values()) {
    if (rows.has(row.parent)) continue;
    model.validateAnchor(row.anchor);
    const thread = { id: read(row.dict, 'TexThread') || randomUUID(), status: read(row.dict, 'TexStatus') === 'resolved' ? 'resolved' : 'open',
      anchor: row.anchor, messages: [row.message] };
    row.thread = thread;
    threads.push(thread);
  }
  for (const row of rows.values()) {
    if (row.thread) continue;
    let p = row;
    const trail = new Set();
    while (!p.thread) {
      if (trail.has(p)) throw new Error('PDF注釈の返信先が循環しています。');
      trail.add(p);
      p = rows.get(p.parent);
    }
    p.thread.messages.push(row.message);
  }
  if (!threads.length) throw new Error('取り込める本文付きのPDF注釈がありません。');
  // 取り込んだ注釈だけを表示用コピーから外す。元ファイル、リンクや他の注釈は変更しない。
  for (const page of pdf.getPages()) {
    const annots = page.node.Annots();
    for (let i = (annots?.size() || 0) - 1; i >= 0; i--) {
      const dict = annots.lookup(i);
      if (rows.has(dict) || (dict instanceof PDFDict && dict.get(key('Subtype'))?.toString() === '/Popup' && rows.has(dict.lookup(key('Parent'))))) annots.remove(i);
    }
  }
  for (const dict of rows.keys()) {
    for (const field of ['Contents', 'RC', 'AP', 'T', 'Subj', 'TexQuote', 'Popup']) dict.delete(key(field));
  }
  discardUnreferenced(pdf.context);
  const review = model.create(Buffer.from(await pdf.save()), name);
  review.threads = threads;
  return { review: model.validate(review), skipped };
}

async function exportPdf(review) {
  if (review.threads.some(t => t.anchor.pending)) throw new Error('要配置のコメントに範囲を指定してから書き出してください。');
  const pdf = await PDFDocument.load(Buffer.from(review.pdf.data, 'base64'), { updateMetadata: false });
  for (const thread of review.threads) {
    const { page: number, rects, quote } = thread.anchor;
    const page = pdf.getPage(number - 1);
    const type = supported.includes(thread.anchor.annotationType) && thread.anchor.annotationType !== 'FreeText'
      ? thread.anchor.annotationType : quote || rects.length > 1 ? 'Highlight' : 'Square';
    const xs = rects.flatMap(r => [r[0], r[2]]), ys = rects.flatMap(r => [r[1], r[3]]);
    const bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    let parent;
    for (const message of thread.messages) {
      const reply = Boolean(parent);
      const modified = typeof message.updatedAt === 'string' && Number.isFinite(Date.parse(message.updatedAt)) ? message.updatedAt : message.createdAt;
      const annot = pdf.context.obj({
        Type: 'Annot', P: page.ref, F: 4,
        Subtype: reply ? 'Text' : type,
        Rect: reply ? [bounds[0], bounds[3] - 18, bounds[0] + 18, bounds[3]] : bounds,
        T: str(message.author), Contents: str(message.body), NM: str(message.id),
        TexThread: str(thread.id), TexMessage: str(message.id), TexStatus: str(thread.status),
        CreationDate: PDFString.fromDate(new Date(message.createdAt)), M: PDFString.fromDate(new Date(modified)),
        C: thread.status === 'resolved' ? [0.3, 0.8, 0.5] : [1, 0.78, 0.05]
      });
      if (reply) {
        annot.set(key('IRT'), parent);
        annot.set(key('RT'), key('R'));
      } else if (markup.includes(type)) {
        annot.set(key('TexQuote'), str(quote));
        annot.set(key('QuadPoints'), pdf.context.obj(rects.flatMap(([l, b, r, t]) => [l, t, r, t, l, b, r, b])));
        annot.set(key('CA'), pdf.context.obj(0.4));
      }
      const ref = pdf.context.register(annot);
      page.node.addAnnot(ref);
      parent ||= ref;
    }
  }
  return Buffer.from(await pdf.save());
}

module.exports = { importPdf, exportPdf };
