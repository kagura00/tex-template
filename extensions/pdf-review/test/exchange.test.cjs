const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { PDFDocument, PDFHexString, PDFDict, PDFName } = require('../media/pdfjs/pdf-lib.cjs');
const { importPdf, exportPdf } = require('../src/annotations.cjs');
const { merge, transfer, pagesFromBbox, extractPages } = require('../src/exchange.cjs');
const model = require('../src/model.cjs');
const sample = fs.readFileSync(path.resolve(__dirname, '../../../docs/sample.pdf'));
const anchor = { page: 1, rects: [[240, 473, 355, 500]], quote: '文書タイトル', point: { x: 298, y: 355 } };
const add = (r, a, body) => model.applyOperation(r, { type: 'addThread', anchor: a, body }, '確認者');
const create = () => add(model.create(sample, 'sample.pdf'), anchor, '見直してください');
const reply = (r, body) => model.applyOperation(r, { type: 'reply', threadId: r.threads[0].id, body }, '執筆者');

test('merge branches once, preserve both replies and reopen disputed resolution; refuse conflicting edits and PDF', () => {
  const a = create();
  const left = reply(a, '左');
  const right = model.applyOperation(reply(a, '右'), { type: 'resolve', threadId: a.threads[0].id }, '確認者');
  const { review, reopened } = merge(left, [right, right, create()]);
  assert.equal(review.threads.length, 2);
  assert.notEqual(review.id, a.id);
  assert.equal(review.threads[0].status, 'open');
  assert.ok(reopened);
  assert.equal(review.threads[0].messages.length, 3);
  assert.equal(left.threads[0].messages.length, 2);
  right.threads[0].messages[0].body = '別の編集';
  assert.throws(() => merge(left, [right]), /異なる編集/);
  assert.throws(() => merge(left, [model.create(Buffer.from('%PDF-1.5'), 'other.pdf')]), /異なる版/);
});

test('PDF annotations preserve Japanese, replies, multiple regions, status and links through re-export', async () => {
  const r = add(reply(create(), '返信しました。'), { ...anchor, quote: '' }, '図の指摘');
  r.threads[0].status = 'resolved';
  r.threads[0].anchor = { ...anchor, rects: [...anchor.rects, [260,450,309,457]] };
  const annotated = await exportPdf(r);
  const { review, skipped } = await importPdf(annotated, 'new.pdf');
  assert.equal(skipped, 0);
  assert.equal(review.threads.length, 2);
  assert.equal(review.threads[0].messages[1].body, '返信しました。');
  assert.equal(review.threads[0].messages[0].author, '確認者');
  assert.equal(review.threads[0].status, 'resolved');
  assert.equal(review.threads[1].messages[0].id, r.threads[1].messages[0].id);
  assert.deepEqual(review.threads[0].anchor.rects, r.threads[0].anchor.rects);
  const again = await exportPdf(review);
  const count = async bytes => (await PDFDocument.load(bytes)).getPages().reduce((s, p) => s + (p.node.Annots()?.size() || 0), 0);
  assert.equal(await count(again), await count(sample) + 3);
  if (process.env.REVIEW_OUTPUT_PDF) fs.writeFileSync(process.env.REVIEW_OUTPUT_PDF, annotated);
});

test('import independent sticky note and count unsupported annotation', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([200,400]);
  for (const type of ['Text','Stamp']) p.node.addAnnot(doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: type, Rect: [20, 50, 40, 80], Contents: PDFHexString.fromText('付箋') })));
  const { review, skipped } = await importPdf(Buffer.from(await doc.save()), 'sticky.pdf');
  assert.equal(skipped, 1);
  assert.equal(review.threads[0].messages[0].body, '付箋');
  assert.equal(review.threads[0].anchor.point.y, 335);
});

test('external markup keeps its type without a quote and removes orphaned text from the working PDF', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([200,400]);
  const textRef = doc.context.register(PDFHexString.fromText('取り込み前の本文'));
  p.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Highlight',
    Rect: [20, 50, 40, 80], QuadPoints: [20,80,40,80,20,50,40,50], Contents: textRef })));
  const { review } = await importPdf(Buffer.from(await doc.save()), 'external.pdf');
  assert.equal(review.threads[0].messages[0].body, '取り込み前の本文');
  const clean = await PDFDocument.load(Buffer.from(review.pdf.data, 'base64'));
  for (const [, object] of clean.context.enumerateIndirectObjects()) {
    if (object instanceof PDFHexString) assert.notEqual(object.decodeText(), '取り込み前の本文');
    if (object instanceof PDFDict) assert.notEqual(object.get(PDFName.of('Subtype'))?.toString(), '/Highlight');
  }
  review.threads[0].messages[0].body = '編集後';
  const after = await PDFDocument.load(await exportPdf(review));
  assert.equal(after.getPage(0).node.Annots().lookup(0).get(PDFName.of('Subtype')).toString(), '/Highlight');
});

test('revision transfer only places unique text, leaves ambiguous and region threads for manual attachment', async () => {
  const a = add(add(reply(create(), '確認'), { ...anchor, quote: '繰り返し' }, '重複'), { ...anchor, quote: '' }, '図表');
  const page = text => '<page width="595" height="842"><word xMin="30" yMin="40" xMax="120" yMax="60">' + text + '</word></page>';
  const pages = pagesFromBbox(page('繰り返し') + page('文書 タイトル繰り返し'));
  const target = model.create(Buffer.from('%PDF-2.0'), 'changed.pdf');
  const { review, pending } = transfer(a, target, pages);
  assert.equal(review.version, 2);
  assert.equal(review.threads[0].anchor.page, 2);
  assert.equal(review.threads[0].anchor.point.y, 50);
  assert.equal(review.threads[0].messages[1].body, '確認');
  assert.equal(pending, 2);
  await assert.rejects(exportPdf(review), /要配置/);
  const next = review.threads.slice(1).reduce((r, t) => model.applyOperation(r, { type: 'attach', threadId: t.id, anchor }, 'A'), review);
  assert.equal(next.version, 1);
  assert.equal(next.threads.length, 3);
  assert.throws(() => model.applyOperation(next, { type: 'attach', threadId: next.threads[0].id, anchor }, 'A'), /配置済み/);
  assert.equal(transfer(a, model.create(sample,'copy.pdf'), []).pending, 0);
});

test('real Japanese TeX PDF and Poppler coordinates', { skip: process.env.REVIEW_POPPLER !== '1' }, async () => {
  const pages = await extractPages(sample);
  const r = create();
  const { review, pending } = transfer(r, model.create(Buffer.concat([sample,Buffer.from('\n')]),'rev.pdf'), pages);
  assert.equal(pending, 0);
  assert.ok(Math.abs(review.threads[0].anchor.point.y - 355) < 3);
});

test('commands save copies, never overwrite an existing file or export from a stale editor', async t => {
  const { run } = require('../src/commands.cjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-exchange-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const uri = name => ({ path: name, scheme: 'file', fsPath: path.join(tmp, name), with: o => uri(o.path) });
  const base = create();
  const document = { version: 1, getText: () => JSON.stringify(base), uri: uri('doc.pdfreview') };
  const other = reply(base,'追加');
  let opened;
  const options = { session: { document }, vscode: { window: { showOpenDialog: async () => [uri('other.pdfreview')],
    showSaveDialog: async o => o.defaultUri, showInformationMessage() {} } },
    readLimited: async () => Buffer.from(JSON.stringify(other)), open: u => { opened = u; } };
  await run('merge', options);
  assert.equal(model.parse(fs.readFileSync(opened.fsPath, 'utf8')).threads[0].messages.length, 2);
  await assert.rejects(run('merge', options), /同名/);
  options.vscode.window.showSaveDialog = async o => { document.version++; return o.defaultUri; };
  await assert.rejects(run('exportAnnotations', options), /操作中/);
  assert.equal(fs.readdirSync(tmp).length, 1);
});
