const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const policy = require('./npm-bundled-tar.json');

test('report all tar findings and reject other fixable issues or invalid reports', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trivy-policy-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const file = path.join(tmp, 'report.json');
  const check = (v, debian = true) => {
    const Results = [{ Type: 'node-pkg', Vulnerabilities: [v] }];
    if (debian) Results.push({ Type: 'debian' });
    fs.writeFileSync(file, JSON.stringify({ Results }));
    return spawnSync(process.execPath, [path.join(__dirname, 'check-image-security.cjs'), file],
      { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
  };
  const known = { Severity: 'HIGH', VulnerabilityID: policy.advisories[0], PkgName: 'tar',
    PkgPath: 'usr/local/lib/node_modules/npm/node_modules/tar/package.json', InstalledVersion: policy.tar, FixedVersion: '8.0.0' };
  const accepted = check(known);
  assert.equal(accepted.status, 0);
  assert.match(accepted.stdout, /1 known High/);
  assert.ok(accepted.stdout.includes(known.VulnerabilityID));
  for (const change of [{ Severity: 'CRITICAL' }, { VulnerabilityID: 'new' }, { PkgPath: 'elsewhere' }, { InstalledVersion: '9.0.0' }]) {
    assert.equal(check({ ...known, ...change }).status, 1);
  }
  assert.equal(check({ ...known, FixedVersion: '' }).status, 0);
  assert.equal(check(known, false).status, 1);
});
