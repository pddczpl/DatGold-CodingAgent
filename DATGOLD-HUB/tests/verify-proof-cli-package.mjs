// Verifies standalone Proof-of-Done CLI tarball packaging, global-prefix install smoke test,
// cross-platform CI matrix definition, release asset wiring, and bilingual quickstart doc (P5 pod-28).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cliAssetName, packProofCli } from '../../scripts/pack-proof-cli.mjs';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const HUB_DIR = path.resolve(TESTS_DIR, '..');
const REPO_ROOT = path.resolve(HUB_DIR, '..');

function runCheck(name, fn) {
  fn();
  console.log(`  ok - ${name}`);
}

const readNormalized = (filePath) => fs.readFileSync(filePath, 'utf8').replaceAll('\r\n', '\n');
const pkg = JSON.parse(fs.readFileSync(path.join(HUB_DIR, 'package.json'), 'utf8'));
const ciText = readNormalized(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'));
const releaseText = readNormalized(path.join(REPO_ROOT, '.github', 'workflows', 'release.yml'));
const quickstartText = readNormalized(path.join(REPO_ROOT, 'docs', 'PROOF-OF-DONE.md'));

function workflowJob(text, name) {
  const start = text.indexOf(`\n  ${name}:\n`);
  assert.ok(start !== -1, `workflow job missing: ${name}`);
  return text.slice(start + 1).split(/\n {2}[a-z][a-z0-9-]*:\n/, 1)[0];
}

const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'datgold-verify-cli-pkg-')));
try {
  let packed;
  runCheck('npm pack creates DatGold-proof-cli-<version>.tgz + matching .sha256 and passes isolated npm install -g smoke test', () => {
    packed = packProofCli({ repoRoot: REPO_ROOT, outDir: tmpDir, installSmoke: true });
    assert.equal(packed.assetName, cliAssetName(pkg.version));
    assert.equal(packed.assetName, `DatGold-proof-cli-${pkg.version}.tgz`);
    assert.ok(fs.existsSync(packed.tgzPath), 'packed .tgz missing');
    assert.ok(fs.existsSync(packed.sha256Path), 'packed .sha256 missing');

    const tgzBytes = fs.readFileSync(packed.tgzPath);
    const actualSha = createHash('sha256').update(tgzBytes).digest('hex');
    assert.equal(actualSha, packed.sha256);
    const shaLine = fs.readFileSync(packed.sha256Path, 'utf8').trim();
    assert.equal(shaLine, `${actualSha}  ${packed.assetName}`);

    assert.ok(packed.entries.includes('package/package.json'));
    assert.ok(packed.entries.includes('package/bin/chatmcp.mjs'));
    assert.ok(packed.entries.includes('package/lib/proof/cli/index.mjs'));

    const disallowed = packed.entries.filter((entry) =>
      entry.includes('node_modules/')
      || entry.startsWith('package/tests/')
      || entry.startsWith('package/ui/')
      || /(?:^|\/)\.env(?:\.(?!example$)[^/]*)?$/i.test(entry)
      || /\.dpapi$/i.test(entry)
    );
    assert.deepEqual(disallowed, [], `unexpected packaged paths: ${JSON.stringify(disallowed)}`);

    assert.ok(packed.smoke, 'expected install-smoke summary');
    assert.equal(packed.smoke.version, pkg.version);
    assert.equal(packed.smoke.entryCount, packed.entries.length);
  });

  runCheck('.github/workflows/ci.yml defines verify-cli across ubuntu/windows/macos x Node 22/24 with artifact upload', () => {
    const block = workflowJob(ciText, 'verify-cli');
    for (const osName of ['ubuntu-latest', 'windows-latest', 'macos-latest']) {
      assert.ok(block.includes(osName), `verify-cli missing OS ${osName}`);
    }
    for (const nodeVer of ["'22'", "'24'"]) {
      assert.ok(block.includes(nodeVer), `verify-cli missing Node ${nodeVer}`);
    }
    assert.ok(block.includes('node tests/verify-proof-cli.mjs'), 'verify-cli must run verify-proof-cli.mjs');
    assert.ok(block.includes('node scripts/pack-proof-cli.mjs --out dist/cli --install-smoke'), 'verify-cli must pack and smoke-test CLI tarball');
    assert.ok(block.includes('dist/cli/DatGold-proof-cli-*.tgz'), 'verify-cli must upload tarball artifact');
    assert.ok(block.includes('dist/cli/DatGold-proof-cli-*.tgz.sha256'), 'verify-cli must upload checksum artifact');
    assert.ok(block.includes('datgold-proof-cli'), 'verify-cli artifact name missing');
  });

  runCheck('.github/workflows/release.yml wires CLI_ASSET packaging, manifest verification, and asset publishing', () => {
    const resolve = workflowJob(releaseText, 'resolve');
    const windows = workflowJob(releaseText, 'windows');
    assert.ok(resolve.includes('cli_asset: ${{ steps.values.outputs.cli_asset }}'), 'resolve must expose cli_asset');
    assert.ok(windows.includes('node scripts/pack-proof-cli.mjs --out dist --install-smoke'), 'windows must pack and smoke-test CLI tarball');
    for (const suffix of ['', '.sha256']) {
      assert.ok(windows.split('\n').some((line) => line.trim() === 'dist/${{ needs.resolve.outputs.cli_asset }}' + suffix),
        `windows artifact is missing the CLI tarball${suffix}`);
    }
    for (const name of ['verify', 'publish']) {
      assert.match(workflowJob(releaseText, name), /scripts\/verify-release-assets\.py [^\n]*--asset "\$CLI_ASSET"/,
        `${name} must verify the CLI tarball digest`);
    }
    const releaseCommands = workflowJob(releaseText, 'publish').split('\n').filter((line) => /^\s*gh release create /.test(line));
    assert.ok(releaseCommands.length > 0, 'publish must create a release');
    assert.ok(releaseCommands.every((line) => line.includes('"dist/$CLI_ASSET" "dist/$CLI_ASSET.sha256"')),
      'all release creation paths must publish the tarball and checksum');
  });

  runCheck('both quickstarts document the workflow exercised by the installed CLI', () => {
    const [, english, vietnamese] = quickstartText.split(/^## (?:English|Tiếng Việt)$/m);
    const expected = [
      'init', 'trust', 'trust --sha256 "<digest>"', 'snapshot', 'run -- npm test', 'show', 'pack',
      'check "<pack-file>"', 'trust --pack "<pack-file>"', 'trust --pack "<pack-file>" --sha256 "<digest>"',
      'reproduce "<pack-file>" --base "<baseline-commit>"',
    ].map((args) => 'chatmcp verify ' + args);
    for (const [language, section] of [['English', english], ['Tiếng Việt', vietnamese]]) {
      assert.ok(section, `missing ${language} quickstart`);
      const commands = section.split('\n').map((line) => line.trim())
        .filter((line) => line.startsWith('chatmcp verify ') && line !== 'chatmcp verify --help');
      assert.deepEqual(commands, expected, `runnable ${language} quickstart commands`);
      assert.ok(section.includes('npm install -g --ignore-scripts --omit=optional "./DatGold-proof-cli-<version>.tgz"'),
        `missing the tested ${language} install command`);
      assert.ok(section.includes('chatmcp --version'), `missing the ${language} version check`);
    }
  });

  console.log('PASS: 4 Proof-of-Done CLI packaging, matrix CI, release asset, and quickstart checks');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
