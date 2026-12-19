# TeX Live 2026 の検証済みスナップショット。OS は Debian stable で別管理する。
ARG TEXLIVE_YEAR=2026
FROM texlive/texlive:latest@sha256:4817e449593b3a0ae547200910a337721633926d5dbcd3116ec718e3be1f988d AS texlive-source
ARG TEXLIVE_YEAR
# Java 補助ツールは対象外。古い bundled ライブラリを最終イメージへ持ち込まない。
RUN find /usr/local/texlive/${TEXLIVE_YEAR} -type f -name '*.jar' -delete

FROM debian:trixie-slim@sha256:353279db7fe205451ab3aaf24621c31ce51c344b72fc8a1e9e8003dc03833747
ARG TEXLIVE_YEAR
ARG NODE_VERSION=24.24.0
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8
COPY --from=texlive-source /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt

# 最初の APT 実行から HTTPS のみ・最大3回再試行。stable/security の更新を適用する。
RUN printf '%s\n' 'Acquire::https::CaInfo "/etc/ssl/certs/ca-certificates.crt";' 'Acquire::Retries "3";' 'APT::Update::Error-Mode "any";' >/etc/apt/apt.conf.d/99secure-bootstrap && \
    sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && \
    apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get upgrade -y && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates curl git poppler-utils ripgrep sudo xz-utils \
      make fontconfig perl ghostscript libsm6 libncurses6 \
      gnuplot-nox tidy zip unzip libglut3.12 libgl1 libglu1-mesa libtirpc3t64 \
      libgetopt-long-descriptive-perl libdigest-perl-md5-perl \
      libunicode-linebreak-perl libfile-homedir-perl libyaml-tiny-perl \
      libpdf-api2-perl python3 python3-pygments python-is-python3 && \
    dpkg --compare-versions "$(dpkg-query -W -f='${Version}' apt)" ge 3.0.4 && \
    rm -rf /var/lib/apt/lists/*

COPY --from=texlive-source /usr/local/texlive/${TEXLIVE_YEAR} /usr/local/texlive/${TEXLIVE_YEAR}
RUN set -eu; \
    case "$(dpkg --print-architecture)" in \
      amd64) tex_arch=x86_64-linux; lib_arch=x86_64-linux-gnu ;; \
      arm64) tex_arch=aarch64-linux; lib_arch=aarch64-linux-gnu ;; \
      *) exit 1 ;; \
    esac; \
    ln -s "/usr/local/texlive/${TEXLIVE_YEAR}/bin/${tex_arch}" /opt/texlive-bin; \
    test -f "/usr/lib/${lib_arch}/libglut.so.3.12"; \
    if [ ! -e "/usr/lib/${lib_arch}/libglut.so.3" ]; then \
      ln -s "/usr/lib/${lib_arch}/libglut.so.3.12" "/usr/lib/${lib_arch}/libglut.so.3"; \
    fi; \
    cp /usr/local/texlive/${TEXLIVE_YEAR}/texmf-var/fonts/conf/texlive-fontconfig.conf /etc/fonts/conf.d/09-texlive-fonts.conf; \
    fc-cache -f; \
    useradd -m -s /bin/bash texlive; \
    mkdir -p /home/texlive/.vscode-server/extensions /home/texlive/.vscode-server/data; \
    chown -R texlive:texlive /home/texlive/.vscode-server
ENV PATH="/opt/texlive-bin:/opt/textlint/node_modules/.bin:${PATH}"

COPY prepare-tex-workspace.sh /usr/local/sbin/prepare-tex-workspace
RUN chmod 0755 /usr/local/sbin/prepare-tex-workspace && \
    printf '%s\n' 'texlive ALL=(root) NOPASSWD: /usr/local/sbin/prepare-tex-workspace' >/etc/sudoers.d/texlive && \
    chmod 0440 /etc/sudoers.d/texlive

RUN set -eux; \
    case "$(dpkg --print-architecture)" in \
      amd64) node_arch=x64; node_sha256=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 ;; \
      arm64) node_arch=arm64; node_sha256=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31 ;; \
      *) exit 1 ;; \
    esac; \
    curl --retry 3 --proto '=https' --tlsv1.2 --fail --show-error --location --remote-name "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node_arch}.tar.xz"; \
    echo "${node_sha256}  node-v${NODE_VERSION}-linux-${node_arch}.tar.xz" | sha256sum -c -; \
    tar -xJf "node-v${NODE_VERSION}-linux-${node_arch}.tar.xz" -C /usr/local --strip-components=1 --no-same-owner; \
    rm "node-v${NODE_VERSION}-linux-${node_arch}.tar.xz"; \
    node --version; npm --version; lualatex --version; biber --version; latexindent --version

COPY package.json package-lock.json /opt/textlint/
ARG NPM_VERSION=12.2.3
# npm の bundled glob/minimatch も、lock 済みの修正版へ共有させる。
RUN npm ci --prefix /opt/textlint --omit=dev --ignore-scripts --no-audit && \
    npm install --global --ignore-scripts "npm@${NPM_VERSION}" && \
    npm cache clean --force && \
    rm -rf /usr/local/lib/node_modules/npm/node_modules/glob /usr/local/lib/node_modules/npm/node_modules/minimatch && \
    ln -s /opt/textlint/node_modules/glob /usr/local/lib/node_modules/npm/node_modules/glob && \
    ln -s /opt/textlint/node_modules/minimatch /usr/local/lib/node_modules/npm/node_modules/minimatch && \
    npm --version && textlint --version && \
    tlmgr path add && \
    ln -s /opt/textlint/node_modules/.bin/textlint /usr/local/bin/textlint
# TeX Live の arm64 版に asy がない場合だけ Debian stable の公式バイナリを使用。
# Debian 版 TeX Live の重複導入を避け、実行時ライブラリと asy のデータを取得する。
RUN set -eu; \
    if [ "$(dpkg --print-architecture)" = arm64 ] && ! command -v asy >/dev/null; then \
      apt-get update; \
      DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        libboost-filesystem1.83.0 libfftw3-double3 libgc1 libglew2.2 libgsl28 libsigsegv2; \
      temp="$(mktemp -d)"; cd "$temp"; \
      apt-get download asymptote; \
      dpkg-deb -x asymptote_*.deb pkg; \
      install -m 0755 pkg/usr/bin/asy /usr/bin/asy; \
      cp -a pkg/usr/share/asymptote /usr/share/; \
      cp -a pkg/usr/share/doc/asymptote /usr/share/doc/; \
      dpkg-deb -f asymptote_*.deb Package Version Architecture > /usr/share/doc/asymptote/package-version; \
      cd /; rm -rf -- "$temp" /var/lib/apt/lists/*; \
    fi; \
    asy --version
WORKDIR /workspaces
