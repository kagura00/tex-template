# Dockerイメージの取得元

2026-12-20確認。定義の正本は [.devcontainer/Dockerfile](../.devcontainer/Dockerfile)。

このリポジトリは完成済みの独自イメージをレジストリから取得するのではなく、2つの公開イメージと公式配布物から利用者のPCで最終イメージを構築する。Dev Containersが作成する `vsc-tex-template-...` は、そのローカルイメージの名前である。CIでも同じDockerfileから `tex-template-ci` を構築する。

## OSの土台

- レジストリ: Docker Hub、`docker.io/library/debian`
- タグ: `trixie-slim`（Debian 13）
- 固定digest: `sha256:353279db7fe205451ab3aaf24621c31ce51c344b72fc8a1e9e8003dc03833747`
- 区分: Docker Official Image。Debian Developersがメンテナンス。
- 公開情報: [Docker Hub](https://hub.docker.com/_/debian)、[イメージ生成元](https://github.com/debuerreotype/docker-debian-artifacts)

このdigestのamd64マニフェストは `sha256:110eb7328fd5fe79e6ffe98b9049db1d444f645f6978f5b3575aefdf998d4dea`。構築後の amd64 で Debian 13.8 を確認。

構築時にはDebianのHTTPS APTリポジトリからstable/securityの更新と補助パッケージを適用する。そのため、FROMのdigest固定はOSの初期イメージを固定するものであり、APTを含む最終環境の完全なバイト一致を保証するものではない。

## TeX Liveの取得元

- レジストリ: Docker Hub、`docker.io/texlive/texlive`
- タグ: `latest`。ただし実際の取得内容は下記digestに固定。
- 固定digest: `sha256:4817e449593b3a0ae547200910a337721633926d5dbcd3116ec718e3be1f988d`
- 区分: Island of TeXによるTeX Live向けのコミュニティイメージ。DebianのDocker Official Imageとは区分が異なる。
- 公開情報: [Docker Hub](https://hub.docker.com/r/texlive/texlive/)、[提供者の説明](https://islandoftex.gitlab.io/community/projects/docker/)、[Dockerfile・構築元](https://gitlab.com/islandoftex/images/texlive)
- 提供者の別レジストリ: `registry.gitlab.com/islandoftex/images/texlive`。このリポジトリのDockerfileが実際に参照しているのはDocker Hub側。

このdigestのamd64マニフェストは `sha256:eb82a407cb4a8bb92ac4fcb3b60fd965f2f35f81bb26f6a2a0d0b866fe5685dc`、arm64は `sha256:7ba3cc5269503d71fcb1e859c99239b2b66f6fd13fd9a1bf16eea60413778a9c`。

TeX Live 2026の `/usr/local/texlive/2026` とCA証明書を取得し、Debianの最終ステージへコピーする。TeX Liveのマクロ・フォントはfull schemeをもとにし、documentation/sourceとJava用JARは含めない。元のTeXイメージのOS全体を最終環境として使う構成ではない。通常起動時に `tlmgr update` は実行しない。

## arm64 の Asymptote

TeX Live に `asy` がない arm64 環境では、[Debian trixie の asymptote](https://packages.debian.org/trixie/asymptote) から実行ファイル、付属データ、ライセンスを取得する。Debian 版の TeX Live を重ねて導入しないため、APT が検証した deb から必要なファイルを展開する。ライブラリは APT で導入する。標準の PDF 作図をサポートし、画像変換を必要とする追加機能は検証対象外。

この場合、asy 本体は dpkg のインストール一覧や、それに依存する OS 監査には含まれない。実際の版は `asy --version`、配布パッケージの版は `/usr/share/doc/asymptote/package-version` で確認し、Debian stable/security の更新をキャッシュなしで再構築して取り込む。amd64 は TeX Live 付属版を使用する。

## 追加の取得元

- Node.js 24.24.0: `https://nodejs.org/dist/v24.24.0/` の公式Linuxバイナリ。amd64/arm64別のSHA-256をDockerfile内で照合する。
- npm 12.2.3およびtextlint関連: npmレジストリ。textlint関連の推移依存とintegrityは `.devcontainer/package-lock.json` で固定。
- PDFレビュー拡張: コンテナ接続時にリポジトリ内のソースから構築する。依存は `extensions/pdf-review/package-lock.json` で固定し、作成したVSIXをコンテナ側のVS Code Serverへ導入する。
- その他のVS Code拡張: `.devcontainer/devcontainer.json` に列挙したMarketplaceの拡張を接続時に導入する。これらはDockerイメージのFROMやnpm lockfileの固定対象とは別である。

digestは取得するイメージの同一性を固定するもので、脆弱性がないことや提供者の署名を検証したことを意味しない。更新後の受入れは、公式修正の適用方針とCIの機能・セキュリティ検査で確認する。
