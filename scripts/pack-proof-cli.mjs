#!/usr/bin/env node
// Package the Proof-of-Done CLI (`DATGOLD-HUB` bin + lib) as `DatGold-proof-cli-<version>.tgz`
// with a matching `.sha256` file, validate tarball contents, and optionally smoke-test
// installing the archive into a clean global prefix and running `chatmcp verify`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..');

function resolveNpmCommand() {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].filter((p) => typeof p === 'string' && p.endsWith('.js') && fs.existsSync(p));
  if (candidates.length > 0) return { file: process.execPath, prefixArgs: [candidates[0]], shell: false };
  return { file: process.platform === 'win32' ? 'npm.cmd' : 'npm', prefixArgs: [], shell: process.platform === 'win32' };
}

function runCommand(file, args, options = {}) {
  const result = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 180_000, ...options });
  if (result.error) throw result.error;
  return result;
}

/** Parse file names from gzipped POSIX/ustar/PAX `.tgz` bytes without calling external `tar`. */
export function listTarEntries(tgzBytes) {
  const tar = zlib.gunzipSync(tgzBytes);
  const names = [];
  let offset = 0;
  let nextLongName = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const sizeOctal = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = sizeOctal ? parseInt(sizeOctal, 8) : 0;
    const typeFlag = String.fromCharCode(header[156]);
    offset += 512;
    const body = tar.subarray(offset, offset + size);
    const paddedSize = Math.ceil(size / 512) * 512;
    offset += paddedSize;
    if (typeFlag === 'L') {
      nextLongName = body.toString('utf8').replace(/\0.*$/, '');
      continue;
    }
    if (typeFlag === 'x' || typeFlag === 'g') {
      const pax = body.toString('utf8');
      for (const line of pax.split('\n')) {
        const eq = line.indexOf(' path=');
        if (eq > 0 && typeFlag === 'x') nextLongName = line.slice(eq + 6);
      }
      continue;
    }
    const fullName = nextLongName ?? (prefix ? `${prefix}/${rawName}` : rawName);
    nextLongName = null;
    if (fullName) names.push(fullName.replaceAll('\\', '/'));
  }
  return names;
}

export function cliAssetName(version) {
  return `DatGold-proof-cli-${version}.tgz`;
}

function resolveGitBinary() {
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exe = process.platform === 'win32' ? 'git.exe' : 'git';
  for (const dir of pathDirs) {
    const full = path.join(dir, exe);
    if (fs.existsSync(full)) return full;
  }
  throw new Error('git executable not found on PATH');
}

function installedCliRunner(prefixDir) {
  const shimDir = process.platform === 'win32' ? prefixDir : path.join(prefixDir, 'bin');
  const shim = path.join(shimDir, process.platform === 'win32' ? 'chatmcp.cmd' : 'chatmcp');
  assert.ok(fs.existsSync(shim), `installed CLI shim missing: ${shim}`);
  return (args, opts = {}) => {
    const basePath = opts.env?.PATH || process.env.PATH || '';
    const nodeDir = path.dirname(process.execPath);
    const env = { ...opts.env, PATH: `${shimDir}${path.delimiter}${nodeDir}${path.delimiter}${basePath}` };
    if (process.platform === 'win32') {
      const cmdExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
      return runCommand(cmdExe, ['/d', '/c', 'chatmcp', ...args], { ...opts, env, shell: false });
    }
    return runCommand(shim, args, { ...opts, env, shell: false });
  };
}

export function packProofCli({ repoRoot = DEFAULT_ROOT, outDir = path.join(DEFAULT_ROOT, 'dist', 'cli'), installSmoke = false } = {}) {
  const root = path.resolve(repoRoot);
  const hubDir = path.join(root, 'DATGOLD-HUB');
  const pkgPath = path.join(hubDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/, `unexpected DATGOLD-HUB version: ${pkg.version}`);
  assert.equal(pkg.bin?.chatmcp, 'bin/chatmcp.mjs', 'DATGOLD-HUB/package.json must expose bin.chatmcp');
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('bin/') && pkg.files.includes('lib/'), 'DATGOLD-HUB/package.json files must include bin/ and lib/');

  const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'datgold-cli-pack-')));
  try {
    const packDir = path.join(scratch, 'packed');
    fs.mkdirSync(packDir, { recursive: true });
    const npm = resolveNpmCommand();
    const packRes = runCommand(npm.file, [...npm.prefixArgs, 'pack', '--pack-destination', packDir, '--ignore-scripts'], {
      cwd: hubDir,
      shell: npm.shell,
    });
    if (packRes.status !== 0) {
      throw new Error(`npm pack failed (${packRes.status}):\n${packRes.stderr}\n${packRes.stdout}`);
    }
    const tarballs = fs.readdirSync(packDir).filter((name) => name.endsWith('.tgz'));
    assert.equal(tarballs.length, 1, `expected one tarball in ${packDir}, got ${JSON.stringify(tarballs)}`);

    const tgzBytes = fs.readFileSync(path.join(packDir, tarballs[0]));
    const entries = listTarEntries(tgzBytes);
    for (const required of [
      'package/package.json',
      'package/bin/chatmcp.mjs',
      'package/lib/proof/cli/index.mjs',
      'package/lib/proof/yaml-subset.mjs',
      'package/lib/proof/pack.mjs',
    ]) {
      assert.ok(entries.includes(required), `CLI tarball missing ${required}`);
    }
    const forbidden = entries.filter((entry) =>
      entry.includes('node_modules/')
      || entry.includes('/web/dist/')
      || /(?:^|\/)\.env(?:\.(?!example$)[^/]*)?$/i.test(entry)
      || /\.(?:dpapi|pem|key|pfx|p12)$/i.test(entry)
      || /(?:^|\/)secrets\.[^/]*json$/i.test(entry)
    );
    assert.deepEqual(forbidden, [], `CLI tarball must not include forbidden paths: ${JSON.stringify(forbidden)}`);

    const assetName = cliAssetName(pkg.version);
    const resolvedOut = path.resolve(outDir);
    fs.mkdirSync(resolvedOut, { recursive: true });
    const destTgz = path.join(resolvedOut, assetName);
    fs.writeFileSync(destTgz, tgzBytes);
    const sha256 = createHash('sha256').update(tgzBytes).digest('hex');
    const destSha = `${destTgz}.sha256`;
    fs.writeFileSync(destSha, `${sha256}  ${assetName}\n`, 'ascii');

    let smoke = null;
    if (installSmoke) {
      const prefixDir = path.join(scratch, 'prefix');
      fs.mkdirSync(prefixDir, { recursive: true });
      const installRes = runCommand(
        npm.file,
        [...npm.prefixArgs, 'install', '-g', '--prefix', prefixDir, '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund', destTgz],
        { cwd: scratch, shell: npm.shell }
      );
      if (installRes.status !== 0) {
        throw new Error(`npm install -g failed (${installRes.status}):\n${installRes.stderr}\n${installRes.stdout}`);
      }

      const runCli = installedCliRunner(prefixDir);
      const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:GIT_|CHATMCP_)/i.test(k)));
      const stateDir = path.join(scratch, 'state');
      fs.mkdirSync(stateDir, { recursive: true });
      const cliEnv = { ...cleanEnv, CHATMCP_STATE_DIR: stateDir };

      const verRes = runCli(['--version'], { cwd: scratch, env: cliEnv });
      assert.equal(verRes.status, 0, `chatmcp --version failed: ${verRes.stderr}\n${verRes.stdout}`);
      assert.ok(verRes.stdout.includes(pkg.version), `expected --version to include ${pkg.version}, got ${JSON.stringify(verRes.stdout)}`);

      const gitExe = resolveGitBinary();
      const sampleRepo = path.join(scratch, 'sample-repo');
      fs.mkdirSync(sampleRepo, { recursive: true });
      const runGit = (args) => {
        const res = runCommand(gitExe, args, { cwd: sampleRepo, env: cleanEnv });
        if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
        return res;
      };
      runGit(['init', '-b', 'main']);
      runGit(['config', 'user.email', 'ci@example.invalid']);
      runGit(['config', 'user.name', 'ci']);
      fs.writeFileSync(path.join(sampleRepo, 'package.json'), JSON.stringify({
        name: 'sample-cli-smoke',
        version: '0.0.1',
        scripts: { test: 'node -e "process.exit(0)"' },
      }, null, 2) + '\n');
      fs.writeFileSync(path.join(sampleRepo, 'index.js'), 'export const value = 1;\n');
      runGit(['add', '.']);
      runGit(['commit', '-m', 'init']);

      const initRes = runCli(['verify', 'init', '--json'], { cwd: sampleRepo, env: cliEnv });
      assert.equal(initRes.status, 0, `verify init failed: ${initRes.stdout}\n${initRes.stderr}`);
      const initJson = JSON.parse(initRes.stdout);
      assert.equal(initJson.code, 'acceptance_written');

      const previewRes = runCli(['verify', 'trust', '--json'], { cwd: sampleRepo, env: cliEnv });
      assert.equal(previewRes.status, 1, `verify trust preview expected exit 1: ${previewRes.stdout}`);
      const previewJson = JSON.parse(previewRes.stdout);
      assert.equal(previewJson.code, 'not_trusted');
      const acceptanceSha = previewJson.data.sha256;

      const trustRes = runCli(['verify', 'trust', '--sha256', acceptanceSha, '--json'], { cwd: sampleRepo, env: cliEnv });
      assert.equal(trustRes.status, 0, `verify trust failed: ${trustRes.stdout}\n${trustRes.stderr}`);
      assert.equal(JSON.parse(trustRes.stdout).code, 'trusted');

      runGit(['add', '.chatmcp/acceptance.yml']);
      runGit(['commit', '-m', 'acceptance contract']);
      const baselineCommit = runGit(['rev-parse', 'HEAD']).stdout.trim();
      const snapRes = runCli(['verify', 'snapshot', '--json'], { cwd: sampleRepo, env: cliEnv });
      assert.equal(snapRes.status, 0, `verify snapshot failed: ${snapRes.stdout}\n${snapRes.stderr}`);
      assert.equal(JSON.parse(snapRes.stdout).code, 'snapshot_taken');

      fs.writeFileSync(path.join(sampleRepo, 'index.js'), 'export const value = 2;\n');
      const runRes = runCli(['verify', 'run', '--json', '--', 'npm', 'test'], { cwd: sampleRepo, env: cliEnv });
      assert.equal(runRes.status, 0, `verify run failed: ${runRes.stdout}\n${runRes.stderr}`);
      assert.equal(JSON.parse(runRes.stdout).code, 'check_passed');

      const showRes = runCli(['verify', 'show', '--json'], { cwd: sampleRepo, env: cliEnv });
      assert.equal(showRes.status, 0, `verify show failed: ${showRes.stdout}\n${showRes.stderr}`);
      const packSmokeRes = runCli(['verify', 'pack', '--json'], { cwd: sampleRepo, env: cliEnv });
      assert.equal(packSmokeRes.status, 0, `verify pack failed: ${packSmokeRes.stdout}\n${packSmokeRes.stderr}`);
      const packJson = JSON.parse(packSmokeRes.stdout);
      assert.equal(packJson.code, 'pack_evidenced');
      const packFile = path.relative(sampleRepo, packJson.data.packFile);
      const readerState = path.join(scratch, 'reader-state');
      fs.mkdirSync(readerState);
      const reader = { cwd: sampleRepo, env: { ...cleanEnv, CHATMCP_STATE_DIR: readerState } };

      const checkRes = runCli(['verify', 'check', packFile, '--json'], reader);
      assert.equal(checkRes.status, 0, `verify check failed: ${checkRes.stdout}\n${checkRes.stderr}`);
      assert.equal(JSON.parse(checkRes.stdout).code, 'pack_verified');
      const packPreview = runCli(['verify', 'trust', '--pack', packFile, '--json'], reader);
      assert.equal(packPreview.status, 1, `verify trust --pack preview expected exit 1: ${packPreview.stdout}`);
      const packApproval = JSON.parse(packPreview.stdout);
      assert.equal(packApproval.code, 'not_trusted');
      assert.equal(packApproval.data.sha256, acceptanceSha);
      const packTrust = runCli(['verify', 'trust', '--pack', packFile, '--sha256', packApproval.data.sha256, '--json'], reader);
      assert.equal(packTrust.status, 0, `verify trust --pack failed: ${packTrust.stdout}\n${packTrust.stderr}`);
      assert.equal(JSON.parse(packTrust.stdout).code, 'trusted');
      const reproduced = runCli(['verify', 'reproduce', packFile, '--base', baselineCommit, '--json'], reader);
      assert.equal(reproduced.status, 0, `verify reproduce failed: ${reproduced.stdout}\n${reproduced.stderr}`);
      assert.equal(JSON.parse(reproduced.stdout).code, 'reproduced');
      smoke = { version: pkg.version, entryCount: entries.length, sha256, assetName };
    }

    return { tgzPath: destTgz, sha256Path: destSha, assetName, sha256, bytes: tgzBytes.length, entries, smoke };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function parseCliArgs(argv) {
  const options = { outDir: path.join(DEFAULT_ROOT, 'dist', 'cli'), installSmoke: false, repoRoot: DEFAULT_ROOT, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--install-smoke') options.installSmoke = true;
    else if (arg === '--out') options.outDir = argv[++i];
    else if (arg === '--root') options.repoRoot = argv[++i];
    else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/pack-proof-cli.mjs [--out <dir>] [--root <repo>] [--install-smoke]');
    process.exit(0);
  }
  const result = packProofCli(opts);
  console.log(`Packed ${result.assetName} (${result.bytes} bytes, sha256=${result.sha256}, entries=${result.entries.length})${result.smoke ? ' + install-smoke PASS' : ''}`);
}
