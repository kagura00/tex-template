# ZIP からの導入・更新と復旧

[Releases](https://github.com/kagura00/tex-template/releases) から同じ版のテンプレート ZIP と SHA256SUMS を取得します。VSIX はコンテナなしでレビューする人向けです。PowerShell で `Get-FileHash .\tex-template-1.0.0.zip -Algorithm SHA256` を実行し、対応する行と照合できます。配布版はルートの `VERSION`、拡張の版は VS Code の拡張一覧で確認します。

## 初めて使う場合

ZIP を新しいフォルダーへ展開し、隠しフォルダーの `.devcontainer` がある階層を VS Code で開きます。Docker と Dev Containers を準備し、内容を確認してから **Dev Containers: Reopen in Container** を実行します。初回のイメージ構築と拡張導入にはインターネット接続と十分な空き容量が必要です。[起動手順](../README.md#クイックスタート)

## 原稿を保持して更新する場合

1. 旧環境で未投稿の下書きを控えるか投稿し、全ファイルを保存します。原稿フォルダーを丸ごとバックアップします。Git を使う場合も未追跡の `.pdfreview`、PDF、図、個人設定を含めてください。Windows で旧 `aux` のコピーに失敗する場合はコンテナ側から作業し、生成物だけを除きます。
2. 新しい ZIP は別フォルダーに展開します。新規側のサンプルを自分の `.tex`、`.bib`、図、独自のスタイル・クラス・フォント等で置き換え、必要なレビューをコピーします。元の相対パスを維持してください。旧 `out/` にある提出用 PDF と SyncTeX は別に保存します。初回ビルドで同名出力が上書きされます。
3. 独自設定を比較して必要な差分だけを取り込みます。同じ場所で更新する場合は、バックアップを確認し、`.devcontainer/`、`.vscode/`、`extensions/pdf-review/`、`.latexmkrc`、`.textlintrc.js`、`.textlintignore`、`.gitignore`、`.gitattributes`、`.editorconfig` をセットで見直します。GitHub を使う場合は `.github/` も更新します。版情報・文書は `VERSION`、`CHANGELOG.md`、`docs/`、`README.md` です。原稿に新 ZIP を丸ごと上書きしないでください。
4. 古い `aux/` は再利用しません。旧生成物の削除は不要です。独自のビルド設定があれば補助出力を `build/` に変更します。既に同名の作業フォルダーを使っている場合は、先に退避してください。
5. 同じ場所での更新では **Dev Containers: Rebuild Container Without Cache** を実行します。新しいフォルダーでは通常の初回起動を使います。原稿の保存後、`out/main.pdf`、`out/main.synctex.gz`、`build/main.log`、参考文献・図表の参照、レビューの表示・原稿への移動を確認します。旧レビューはコピーを使って確認します。
6. 問題がある場合は旧フォルダーと旧イメージへ戻し、比較中の変更だけを移します。未配置コメントを含むレビューは 0.2.0 以降で開きます。戻す前に元ファイルも残してください。

## VS Code の状態

新しい名前は `tex-template-${devcontainerId}-vscode-server-data` と `tex-template-${devcontainerId}-vscode-server-extensions` です。通常は同じフォルダーでの再構築後も同じ領域を使います。別の場所に展開すると新しい領域になる場合があります。

旧版の `tex-template-vscode-server-data` と `tex-template-vscode-server-extensions` は複数のコンテナで共有されている可能性があります。個別設定・認証・下書きは自動移行しません。旧環境でリモート設定を確認し、必要な項目だけを新環境へ反映し、個別拡張は再導入します。textlint のパスは `/opt/textlint/node_modules` です。旧領域は他の原稿の利用状況を確認するまで残してください。利用先は `docker inspect <コンテナ名>` の Mounts で確認できます。

## 検証済みイメージを手元に保管する

イメージの取得元は [Docker イメージの説明](container-image-sources.md) を参照してください。APT による後日の更新差分を避けたい場合、検証したコンテナのイメージ ID を使い、リポジトリの外で保存します。以下は Windows PowerShell の例です。保存先は新しいファイル名を指定してください。

```powershell
$id = docker inspect --format '{{.Image}}' <コンテナ名>
docker image tag $id tex-template-local:1.0.0-amd64
docker image save -o tex-template-local-1.0.0-amd64.tar tex-template-local:1.0.0-amd64
Get-FileHash tex-template-local-1.0.0-amd64.tar -Algorithm SHA256
docker image inspect tex-template-local:1.0.0-amd64 --format '{{.Id}} {{.Architecture}}'
```

テンプレート ZIP、CPU 種別、イメージ ID、ハッシュを一緒に保管します。復元時はハッシュと CPU を確認してから次を実行します。

```powershell
docker image load -i tex-template-local-1.0.0-amd64.tar
docker image inspect tex-template-local:1.0.0-amd64 --format '{{.Id}} {{.Architecture}}'
docker run --rm --network none tex-template-local:1.0.0-amd64 lualatex --version
```

読み込みだけでは Dev Containers のビルド先は変わりません。復旧用コピーの `.devcontainer/devcontainer.json` で `"build"` オブジェクトを `"image": "tex-template-local:1.0.0-amd64"` に置き換えて開きます。イメージに原稿・ボリューム・接続後のインストール内容は入りません。拡張の版・設定・レビュー・原稿は別途保管します。古い環境での再現確認が終わったら通常の更新手順に戻します。

## 保守時の確認

- バージョンごとにテンプレート ZIP、VSIX、SHA256SUMS と変更点をひとつの Release にまとめます。VSIX 作成時はクリーンな展開先で `npm ci --ignore-scripts`、`npm run package` を実行します。
- Actions で週次検査の直近の実行日と両 CPU の結果を確認します。実行が止まっていれば設定を確認し、手動実行してください。新しい npm が出た場合は同梱 tar の実物と検出結果を再確認し、不要になった例外を削除します。
- TeX Live の年次更新では Dockerfile の `TEXLIVE_YEAR` と digest を同時に変え、サンプル、既存原稿、SyncTeX、両 CPU を再検証します。Node.js のメジャー変更では lockfile、公式 SHA-256、CI、VSIX 作成まで確認します。
