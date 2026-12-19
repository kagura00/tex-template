const path = require('node:path');
const fs = require('node:fs/promises');
const model = require('./model.cjs');
const exchange = require('./exchange.cjs');

async function run(action, { vscode, session, readLimited, snapshot, open }) {
  const { window } = vscode;
  const pick = async (title, ext, many = false) => window.showOpenDialog({
    title, canSelectMany: many, canSelectFolders: false, filters: { [ext]: [ext] }
  });
  const save = async (uri, suffix, ext, data) => {
    const target = await window.showSaveDialog({
      title: '新しいファイルとして保存', filters: { [ext]: [ext] },
      defaultUri: uri.with({ path: uri.path.replace(/\.(pdf|pdfreview)$/i, '') + '-' + suffix + '.' + ext })
    });
    if (!target) return;
    if (!['file', 'vscode-remote'].includes(target.scheme) || !target.path.toLowerCase().endsWith('.' + ext)) {
      throw new Error('保存先のファイルシステムまたは拡張子が不正です。');
    }
    if (session && (session.document.isClosed || version !== session.document.version)) {
      throw new Error('操作中にレビューが変更されました。最新の内容を確認してください。');
    }
    try { await fs.writeFile(target.fsPath, data, { flag: 'wx' }); }
    catch (error) {
      if (error.code === 'EEXIST') throw new Error('同名ファイルがあります。新しい名前を指定してください。');
      throw error;
    }
    if (ext === 'pdfreview') await open(target);
    else window.showInformationMessage('注釈付きPDFを保存しました。');
  };
  function saveReview(uri, suffix, review) {
    const data = JSON.stringify(review, null, 2) + '\n';
    if (Buffer.byteLength(data) > model.MAX_REVIEW) throw new Error('レビューの合計が64 MiBを超えています。');
    return save(uri, suffix, 'pdfreview', data);
  }

  let version;
  if (action === 'importAnnotations') {
    session = undefined;
    const file = (await pick('注釈を取り込むPDF', 'pdf'))?.[0];
    if (!file) return;
    const { review, skipped } = await require('./annotations.cjs').importPdf(await readLimited(file, model.MAX_PDF), path.posix.basename(file.path));
    if (skipped) window.showWarningMessage('本文のない注釈または未対応の注釈 ' + skipped + ' 件はコメントに変換していません。');
    return saveReview(file, 'imported', review);
  }
  if (!session) throw new Error('対象のレビューを開いてから実行してください。');
  await session.queue;
  const { document } = session;
  version = document.version;
  const base = model.parse(document.getText());
  if (action === 'exportAnnotations') {
    const data = await require('./annotations.cjs').exportPdf(base);
    return save(document.uri, 'annotated', 'pdf', data);
  }
  if (action === 'merge') {
    const files = await pick('同じPDFから作成したレビューを選択（複数可）', 'pdfreview', true);
    if (!files?.length) return;
    const incoming = [];
    let size = 0;
    for (const f of files) {
      const bytes = await readLimited(f, model.MAX_REVIEW);
      const { pdf, threads } = model.parse(bytes.toString('utf8'));
      size += Buffer.byteLength(JSON.stringify(threads));
      if (size > model.MAX_REVIEW) throw new Error('コメントが多すぎます。ファイルを分けて統合してください。');
      incoming.push({ pdf: { sha256: pdf.sha256 }, threads });
    }
    const { review, reopened } = exchange.merge(base, incoming);
    if (reopened) window.showWarningMessage('解決状態が異なるコメントは未対応として統合します。');
    return saveReview(document.uri, 'merged', review);
  }
  if (action === 'transfer') {
    const file = (await pick('コメントを引き継ぐ新しいPDF', 'pdf'))?.[0];
    if (!file) return;
    const bytes = await readLimited(file, model.MAX_PDF);
    const target = model.create(bytes, path.posix.basename(file.path), await snapshot(file));
    let pages = [];
    if (target.pdf.sha256 !== base.pdf.sha256) {
      try { pages = await exchange.extractPages(bytes); }
      catch { window.showWarningMessage('pdftotextによる照合ができないため手動配置で引き継ぎます。'); }
    }
    const { review, pending } = exchange.transfer(base, target, pages);
    window.showInformationMessage('引き継ぎ結果　配置済み ' + (review.threads.length - pending) + ' 件、要配置 ' + pending + ' 件。配置した位置も確認してください。');
    return saveReview(file, 'revised', review);
  }
}

module.exports = { run };
