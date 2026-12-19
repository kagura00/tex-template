// 全件を報告する。npm 安定版同梱の既知の tar だけは配布版を別途確認する。
const fs = require('node:fs');

if (process.argv.length !== 3) throw new Error('Usage: node check-image-security.cjs <trivy.json>');
const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (!Array.isArray(report.Results) || !report.Results.some(r => r.Type === 'debian')) {
  throw new Error('Missing Debian package scan results');
}
const policy = require('./npm-bundled-tar.json');
const npmVersion = fs.readFileSync(require.resolve('./Dockerfile'), 'utf8').match(/^ARG NPM_VERSION=(\S+)/m)?.[1];
const findings = report.Results.flatMap(r => (r.Vulnerabilities || []).map(v => ({ ...v, scanner: r.Type })))
  .filter(v => ['HIGH', 'CRITICAL'].includes(v.Severity));
const fixable = findings.filter(v => v.FixedVersion);
const bundled = fixable.filter(v => npmVersion === policy.npm && v.scanner === 'node-pkg' &&
  v.PkgName === 'tar' && v.PkgPath === 'usr/local/lib/node_modules/npm/node_modules/tar/package.json' &&
  v.Severity === 'HIGH' && v.InstalledVersion === policy.tar && policy.advisories.includes(v.VulnerabilityID));
const blocking = fixable.filter(v => !bundled.includes(v));
const critical = findings.filter(v => v.Severity === 'CRITICAL');
const ids = [...new Set(findings.map(v => v.VulnerabilityID))].sort();
const summary = [
  '## Container vulnerability scan',
  '',
  `High/Critical package findings: ${findings.length}; Critical: ${critical.length}; fixable: ${fixable.length}.`,
  '',
  'Unfixed findings remain visible; passing this gate does not mean zero vulnerabilities.',
  '',
  ...critical.map(v => `Critical: ${v.VulnerabilityID} (${v.PkgName} ${v.InstalledVersion}; fixed: ${v.FixedVersion || 'not provided'})`),
  `Bundled tar in npm ${npmVersion}: ${bundled.length} known High findings pending an official npm release. Blocking: ${blocking.length}.`,
  ...bundled.map(v => `Bundled tar: ${v.VulnerabilityID} (${v.InstalledVersion}, standalone fix ${v.FixedVersion})`),
  ...blocking.map(v => `Update required: ${v.VulnerabilityID} (${v.PkgName}: ${v.InstalledVersion} -> ${v.FixedVersion})`),
  '',
  `CVE IDs: ${ids.join(', ') || 'none'}`,
  ''
].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (blocking.length) process.exitCode = 1;
