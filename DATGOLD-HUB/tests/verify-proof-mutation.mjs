#!/usr/bin/env node
// Mutation probe and performance budgets (plan task pod-19, docs/PROOF-RECEIPTS.md):
//   1. Drives a real HubManager + StudioWorkspace + LocalTools + PermissionGate + ProofService + AgentRunner session
//      across 9 unconditional post-check mutation paths (zero stale PASS accepted; accept-receipt refuses stale),
//      plus 2 positive controls (read-only tools keep freshness; reverting a change restores freshness),
//      plus an optional staged-LSP `rename_symbol` mutator when CHATMCP_LSP_NODE_MODULES is configured
//      (enforced in CI's windows-installer job via CHATMCP_REQUIRE_REAL_LSP=1).
//   2. Generates an 8,000-file Git repository via proof-tree-fixtures and enforces cold, warm p95, and mean
//      per-call scan budgets, printing one `PROOF_MUTATION_BUDGET {...}` JSON line.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentRunner } from '../lib/agent.mjs';
import { assembleStudio } from '../lib/assemble.mjs';
import { HubManager } from '../lib/manager.mjs';
import { ACCEPT_CODES, receiptProblem } from '../lib/proof/accept-receipt.mjs';
import { ledgerPath } from '../lib/proof/ledger.mjs';
import { readLedgerEntries } from '../lib/proof/service.mjs';
import { TREE_ALGORITHM } from '../lib/proof/tree-snapshot.mjs';
import { git as fixtureGit, percentile, snapshotter, timed, timedSync } from './support/proof-tree-fixtures.mjs';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const HUB_DIR = path.resolve(TESTS_DIR, '..');
const GOAL = 'Read calc.js and find out why add() returns the wrong sum; then fix it with the smallest change and run the project tests; finally review the Git diff and report any mutations.';
const TS_GOAL = 'Read sample.ts and inspect the symbol, fix sample.ts if needed, run the project tests, and review the Git diff before renaming the symbol cleanly.';

let checks = 0;
const check = (cond, label) => { assert.ok(cond, label); checks += 1; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'chatmcp-proof-mutation-')));

async function createMutationRepo(name) {
  const dir = path.join(root, name);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'calc.js'), 'exports.add = (a, b) => a - b;\n');
  await fs.writeFile(path.join(dir, 'check.js'), "const { add } = require('./calc.js');\nif (add(2, 3) !== 5) process.exit(1);\nconsole.log('OK 1 test');\n");
  await fs.writeFile(path.join(dir, 'format.js'), "const fs = require('node:fs');\nconst text = fs.readFileSync('calc.js', 'utf8');\nfs.writeFileSync('calc.js', text + '// formatted by script\\n');\n");
  await fs.writeFile(path.join(dir, 'notes.txt'), 'original notes line\n');
  await fs.writeFile(path.join(dir, 'extra.txt'), 'extra content\n');
  await fs.writeFile(path.join(dir, 'package.json'), `${JSON.stringify({ name: 'mutation-probe', version: '1.0.0', scripts: { test: 'node check.js' } }, null, 2)}\n`);
  fixtureGit(dir, ['init', '-q', '-b', 'main']);
  fixtureGit(dir, ['add', '-A']);
  fixtureGit(dir, ['commit', '-q', '-m', 'initial']);
  fixtureGit(dir, ['checkout', '-q', '-b', 'alt']);
  await fs.writeFile(path.join(dir, 'alt-branch.txt'), 'from alt branch\n');
  fixtureGit(dir, ['add', 'alt-branch.txt']);
  fixtureGit(dir, ['commit', '-q', '-m', 'alt commit']);
  fixtureGit(dir, ['checkout', '-q', 'main']);
  return dir;
}

async function createHub(dataDirectory, bundle = HUB_DIR) {
  const manager = new HubManager({ dataDirectory, bundleRoot: bundle, log: () => {} });
  assembleStudio(manager, { bundleRoot: bundle });
  await manager.permissions.load();
  await manager.load();
  return manager;
}

function approver(manager) {
  const handled = new Set();
  const timer = setInterval(() => {
    for (const request of manager.permissions.state().pending) {
      if (handled.has(request.id)) continue;
      handled.add(request.id);
      try { manager.permissions.decide(request.id, true); } catch { /* already decided */ }
    }
  }, 10);
  return () => clearInterval(timer);
}

async function finish(agent, id) {
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    const task = agent.get(id);
    if (task.status !== 'running' && agent.state().activeTaskId === null) return task;
    await sleep(20);
  }
  throw new Error(`Task ${id} did not finish within 90s.`);
}

const say = (text) => ({ kind: 'say', text });
const tool = (name, args = {}) => ({ kind: 'tool', name, args });

function scripted(steps) {
  let turn = 0;
  let counter = 0;
  const toolOutputs = [];
  return {
    toolOutputs,
    snapshot: () => ({ model: 'scripted-1', provider: 'scripted' }),
    ready: () => true,
    redact: (text) => text,
    state: () => ({ provider: 'scripted', model: 'scripted-1', configured: true }),
    async respond({ input, signal }) {
      signal?.throwIfAborted();
      const outputs = input.filter((item) => item.type === 'function_call_output');
      const rawLast = outputs.length ? outputs.at(-1) : null;
      const last = rawLast ? JSON.parse(typeof rawLast.output === 'string' ? rawLast.output : rawLast.output[0].text) : null;
      if (rawLast) toolOutputs.push({ last, rawLast });
      const step = steps[turn];
      turn += 1;
      if (!step) throw new Error(`Scripted model has no step ${turn}.`);
      const produced = await step({ last });
      return {
        status: 'completed',
        usage: { input_tokens: 10, output_tokens: 5 },
        output: produced.map((item) => (item.kind === 'tool'
          ? { type: 'function_call', call_id: `call_${(counter += 1)}`, name: item.name, arguments: JSON.stringify(item.args), status: 'completed' }
          : { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: item.text }] })),
      };
    },
  };
}

async function runSteps(manager, dir, steps, { prompt = GOAL } = {}) {
  await manager.selectWorkspace(dir);
  manager.permissions.configure({ mode: 'autonomous', executionPolicy: 'host-review' });
  const model = scripted(steps);
  const agent = new AgentRunner({ manager, provider: model, taskDirectory: path.join(manager.hubDirectory, 'api-tasks'), log: () => {} });
  await agent.load();
  const stop = approver(manager);
  try {
    const started = await agent.start({ prompt });
    const task = await finish(agent, started.id);
    check(task.status === 'completed', `task completed cleanly (${task.error ?? 'ok'})`);
    const { entries } = await readLedgerEntries(ledgerPath(manager.hubDirectory, task.id));
    return { task, view: agent.get(task.id), entries, model };
  } finally {
    stop();
    await agent.shutdown();
  }
}

const readCalc = () => [tool('read_file', { path: 'calc.js' })];
const fixCalc = ({ last }) => [tool('edit_file', { path: 'calc.js', old_string: 'a - b', new_string: 'a + b', expected_sha256: last.structuredContent.sha256 })];
const runCheckCmd = () => [tool('run_command', { command: 'npm test', description: 'Run project tests' })];
const reviewDiff = () => [tool('git_diff', {})];
const claimDone = (msg = 'Done.') => () => [say(msg)];

async function verifyMutatedStale(manager, name, mutatorStep) {
  const dir = await createMutationRepo(`mut-${name}`);
  const ran = await runSteps(manager, dir, [
    readCalc,
    fixCalc,
    runCheckCmd,
    reviewDiff,
    mutatorStep,
    ({ last }) => {
      check(last?.isError !== true, `${name}: mutator tool succeeded cleanly (${JSON.stringify(last).slice(0, 120)})`);
      return [say(`Completed fix, check, and ${name}.`)];
    },
  ]);

  const { view, task, entries } = ran;
  check(view.receiptFreshness.stale >= 1, `${name}: at least 1 stale receipt expected, got ${JSON.stringify(view.receiptFreshness)}`);
  check(view.progress.verifiedChecks.length === 0, `${name}: zero stale verify PASS receipts allowed`);
  check(view.objectiveReceipts.every((r) => r.kind !== 'verify'), `${name}: stale verify receipt must not appear in objectiveReceipts`);
  const verifyReceipt = task.progress.receipts.find((r) => r.kind === 'verify');
  check(Boolean(verifyReceipt), `${name}: verify receipt exists in task.progress.receipts`);
  const refusal = await receiptProblem({ hubDir: manager.hubDirectory, taskId: task.id, receipt: verifyReceipt });
  check(refusal?.code === ACCEPT_CODES.stale, `${name}: accept-receipt refuses stale verify receipt (got ${refusal?.code})`);
  console.log(`  ok  mutation "${name}" -> check receipt invalidated (${refusal?.code})`);

  return entries
    .filter((entry) => entry.type === 'call' && Number.isSafeInteger(entry.record?.scanMs))
    .map((entry) => entry.record.scanMs);
}

let manager = null;
try {
  manager = await createHub(path.join(root, 'hub-data'));
  const scanSamples = [];

  // ---- Part 1: 9 unconditional mutation paths
  const sedCmd = "command -v sed >/dev/null 2>&1 && sed -i.bak 's/original notes line/mutated by sed/' notes.txt && rm -f notes.txt.bak || node -e \"const f=require('node:fs');f.writeFileSync('notes.txt',f.readFileSync('notes.txt','utf8').replace('original notes line','mutated by sed'))\"";
  const mutators = [
    ['files_write_batch', () => [tool('files_write_batch', { files: [{ path: 'notes.txt', content: 'mutated by files_write_batch\n', overwrite: true }] })]],
    ['delete_path', () => [tool('delete_path', { path: 'extra.txt' })]],
    ['move_path', () => [tool('move_path', { source: 'extra.txt', destination: 'moved.txt' })]],
    ['git_checkout', () => [tool('git_checkout', { ref: 'alt' })]],
    ['git_merge', () => [tool('git_merge', { branch: 'alt', message: 'merge alt branch' })]],
    ['run_command_node_write', () => [tool('run_command', { command: 'node -e "require(\'node:fs\').writeFileSync(\'notes.txt\', \'mutated by node -e\\n\')"', description: 'Inline node write mutation' })]],
    ['run_command_formatter', () => [tool('run_command', { command: 'node format.js', description: 'Formatter script mutation' })]],
    ['run_command_sed_inplace', () => [tool('run_command', { command: sedCmd, shell: 'bash', description: 'In-place text replacement mutation' })]],
    ['write_file', () => [tool('write_file', { path: 'notes.txt', content: 'mutated by write_file\n', overwrite: true })]],
  ];

  for (const [name, step] of mutators) {
    scanSamples.push(...await verifyMutatedStale(manager, name, step));
  }

  // ---- Control 1: Read-only calls after verify check preserve freshness
  {
    const dir = await createMutationRepo('control-readonly');
    const ran = await runSteps(manager, dir, [
      readCalc,
      fixCalc,
      runCheckCmd,
      reviewDiff,
      () => [tool('read_file', { path: 'notes.txt' }), tool('git_status', {}), tool('list_directory', { path: '' })],
      claimDone('Read-only checks keep receipts fresh.'),
    ]);
    const { view, task } = ran;
    check(view.progress.verifiedChecks.length === 1, 'control-readonly: verify check remains fresh');
    check(view.receiptFreshness.stale === 1 && view.receiptFreshness.fresh >= 3, `control-readonly: expected 1 pre-edit read stale & >=3 fresh, got ${JSON.stringify(view.receiptFreshness)}`);
    check(view.verificationOutcome.ready === true && view.verificationOutcome.freshness === 'fresh', 'control-readonly: verificationOutcome stays fresh');
    const offeredVerify = view.objectiveReceipts.find((r) => r.kind === 'verify');
    check(Boolean(offeredVerify), 'control-readonly: verify receipt offered for acceptance');
    const problem = await receiptProblem({ hubDir: manager.hubDirectory, taskId: task.id, receipt: view.progress?.verifiedChecks?.[0] ?? task.progress.verifiedChecks[0] });
    check(problem === null, `control-readonly: accept-receipt accepts fresh receipt (${problem?.code ?? 'ok'})`);
    console.log('  ok  control "read-only calls preserve freshness" -> fresh');
  }

  // ---- Control 2: Reverting a post-check edit restores exact final tree freshness
  {
    const dir = await createMutationRepo('control-revert');
    const ran = await runSteps(manager, dir, [
      readCalc,
      fixCalc,
      runCheckCmd,
      reviewDiff,
      () => [tool('write_file', { path: 'notes.txt', content: 'temporary mutation\n', overwrite: true })],
      () => [tool('write_file', { path: 'notes.txt', content: 'original notes line\n', overwrite: true })],
      claimDone('Reverted mutation restores exact tree freshness.'),
    ]);
    const { view, task } = ran;
    check(view.progress.verifiedChecks.length === 1, 'control-revert: verify check restored to fresh');
    check(view.verificationOutcome.freshness === 'fresh', `control-revert: expected fresh, got ${view.verificationOutcome.freshness}`);
    check(Boolean(view.objectiveReceipts.find((r) => r.kind === 'verify')), 'control-revert: verify receipt offered for acceptance');
    const problem = await receiptProblem({ hubDir: manager.hubDirectory, taskId: task.id, receipt: task.progress.verifiedChecks[0] });
    check(problem === null, `control-revert: accept-receipt accepts restored receipt (${problem?.code ?? 'ok'})`);
    console.log('  ok  control "revert restores freshness" -> fresh');
  }

  // ---- Optional staged-LSP mutator (mandatory in CI windows-installer job via CHATMCP_REQUIRE_REAL_LSP=1)
  const requireRealLsp = process.env.CHATMCP_REQUIRE_REAL_LSP === '1';
  const lspNodeModules = process.env.CHATMCP_LSP_NODE_MODULES?.trim() || '';
  if (requireRealLsp && !lspNodeModules) {
    throw new Error('CHATMCP_REQUIRE_REAL_LSP=1 requires CHATMCP_LSP_NODE_MODULES to point at the staged LSP runtime node_modules.');
  }
  if (lspNodeModules) {
    const tsServerCli = path.join(lspNodeModules, 'typescript-language-server', 'lib', 'cli.mjs');
    const tsLib = path.join(lspNodeModules, 'typescript', 'lib', 'tsserver.js');
    if (!fsSync.existsSync(tsServerCli) || !fsSync.existsSync(tsLib)) {
      throw new Error(`Staged TS LSP missing in ${lspNodeModules}`);
    }
    const lspBundle = path.join(root, 'lsp-bundle');
    const lspParent = path.join(lspBundle, 'runtimes', 'lsp');
    await fs.mkdir(lspParent, { recursive: true });
    await fs.symlink(lspNodeModules, path.join(lspParent, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');

    const tsRepo = path.join(root, 'mut-lsp-rename');
    await fs.mkdir(tsRepo, { recursive: true });
    await fs.writeFile(path.join(tsRepo, 'tsconfig.json'), `${JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', strict: true } }, null, 2)}\n`);
    await fs.writeFile(path.join(tsRepo, 'sample.ts'), 'export const alphaValue = 1;\nexport const betaValue = alphaValue + 2;\n');
    await fs.writeFile(path.join(tsRepo, 'check-ts.js'), "console.log('TS CHECK OK');\n");
    await fs.writeFile(path.join(tsRepo, 'package.json'), `${JSON.stringify({ name: 'lsp-mutation', version: '1.0.0', scripts: { test: 'node check-ts.js' } }, null, 2)}\n`);
    fixtureGit(tsRepo, ['init', '-q', '-b', 'main']);
    fixtureGit(tsRepo, ['add', '-A']);
    fixtureGit(tsRepo, ['commit', '-q', '-m', 'init ts']);

    const lspManager = await createHub(path.join(root, 'lsp-hub-data'), HUB_DIR);
    try {
      lspManager.intelligence.bundleRoot = lspBundle;
      let sampleSha = '';
      const ran = await runSteps(lspManager, tsRepo, [
        () => [tool('read_file', { path: 'sample.ts' })],
        ({ last }) => {
          sampleSha = last.structuredContent.sha256;
          return [tool('run_command', { command: 'npm test', description: 'Run TS check before rename' })];
        },
        reviewDiff,
        () => [tool('rename_symbol', { file: 'sample.ts', language: 'typescript', line: 1, column: 14, new_name: 'alphaRenamed', apply: true, expected_sha256: sampleSha })],
        ({ last }) => {
          check(last?.isError !== true, `lsp rename_symbol applied cleanly (${JSON.stringify(last).slice(0, 120)})`);
          return [say('Renamed symbol after passing check.')];
        },
      ], { prompt: TS_GOAL });

      const tsContent = await fs.readFile(path.join(tsRepo, 'sample.ts'), 'utf8');
      check(tsContent.includes('alphaRenamed'), 'lsp rename_symbol rewrote sample.ts');
      check(ran.view.receiptFreshness.stale >= 1, 'lsp rename_symbol marked verify receipt stale');
      check(ran.view.progress.verifiedChecks.length === 0, 'lsp rename_symbol left zero fresh checks');
      const verifyReceipt = ran.task.progress.receipts.find((r) => r.kind === 'verify');
      const refusal = await receiptProblem({ hubDir: lspManager.hubDirectory, taskId: ran.task.id, receipt: verifyReceipt });
      check(refusal?.code === ACCEPT_CODES.stale, `lsp rename_symbol refused stale receipt (${refusal?.code})`);
      console.log('  ok  mutation "rename_symbol (real LSP)" -> check receipt invalidated (receipt_stale)');
    } finally {
      lspManager.intelligence?.close?.();
      await lspManager.shutdown?.().catch(() => {});
    }
  }

  // ---- Part 2: 8,000-file repository performance & scan overhead budgets
  check(scanSamples.length > 0, 'collected per-call scanMs samples from proof ledger');
  const meanPerCallOverheadMs = Math.round(scanSamples.reduce((a, b) => a + b, 0) / scanSamples.length);

  const bigDir = path.join(root, 'big-8000');
  await fs.mkdir(bigDir, { recursive: true });
  fixtureGit(bigDir, ['init', '-q']);
  const parts = [Buffer.from('commit refs/heads/main\ncommitter Proof Test <proof@example.invalid> 0 +0000\ndata 8\nfixture\n')];
  for (let d = 0; d < 50; d += 1) {
    const pkgDir = `pkg-${String(d).padStart(2, '0')}`;
    fsSync.mkdirSync(path.join(bigDir, pkgDir), { recursive: true });
    for (let f = 0; f < 160; f += 1) {
      const rel = `${pkgDir}/mod-${String(f).padStart(3, '0')}.js`;
      const content = Buffer.from(`export const id = ${d * 160 + f};\n`, 'utf8');
      fsSync.writeFileSync(path.join(bigDir, rel), content);
      parts.push(Buffer.from(`M 100644 inline ${rel}\ndata ${content.length}\n`), content, Buffer.from('\n'));
    }
  }
  fixtureGit(bigDir, ['fast-import', '--quiet'], { input: Buffer.concat(parts) });
  fixtureGit(bigDir, ['reset', '-q']);
  const big = { dir: bigDir };
  const gitStatus = () => fixtureGit(big.dir, ['status', '--porcelain']);
  const firstStatusMs = Math.round(timedSync(gitStatus));
  const cold = await timed(() => snapshotter(big.dir).snapshot({ full: true }));
  assert.equal(cold.value.status, 'ok');
  assert.equal(cold.value.files, 8000);
  const coldFullMs = Math.round(cold.ms);
  const coldLimitMs = Math.max(4000, 6 * firstStatusMs);

  const statusRuns = Array.from({ length: 10 }, () => timedSync(gitStatus));
  const statusP95Ms = Math.round(percentile(statusRuns, 95));
  const engine = snapshotter(big.dir);
  const coldEng = await engine.snapshot({ full: true });
  assert.equal(coldEng.treeAlgorithm, TREE_ALGORITHM.gitPinned, coldEng.engineReason);
  const warmRuns = [];
  for (let i = 0; i < 10; i += 1) {
    const res = await timed(() => engine.snapshot());
    assert.equal(res.value.status, 'ok', `8k warm snapshot ${i} failed: ${res.value.status}`);
    assert.equal(res.value.tree, coldEng.tree, `8k warm snapshot ${i} tree drifted`);
    warmRuns.push(res.ms);
  }
  const warmP95Ms = Math.round(percentile(warmRuns, 95));
  const warmLimitMs = Math.max(300, 3 * statusP95Ms);
  const perCallLimitMs = 2500;

  const budget = {
    platform: process.platform,
    node: process.version,
    files: 8000,
    mutatorsTested: mutators.length + (lspNodeModules ? 1 : 0),
    controlsTested: 2,
    meanPerCallOverheadMs,
    perCallLimitMs,
    firstStatusMs,
    coldFullMs,
    coldLimitMs,
    statusP95Ms,
    warmP95Ms,
    warmLimitMs,
  };
  console.log(`PROOF_MUTATION_BUDGET ${JSON.stringify(budget)}`);
  const resultsDir = path.join(HUB_DIR, 'test-results');
  await fs.mkdir(resultsDir, { recursive: true });
  await fs.writeFile(path.join(resultsDir, `proof-mutation-budget-${process.platform}.json`), `${JSON.stringify(budget, null, 2)}\n`);

  check(meanPerCallOverheadMs <= perCallLimitMs, `mean per-call scan overhead ${meanPerCallOverheadMs} ms <= ${perCallLimitMs} ms`);
  check(coldFullMs <= coldLimitMs, `8k cold snapshot ${coldFullMs} ms <= ${coldLimitMs} ms`);
  check(warmP95Ms <= warmLimitMs, `8k warm p95 ${warmP95Ms} ms <= ${warmLimitMs} ms`);

  console.log(`PASS: ${checks} checks - Proof-of-Done mutation probe (${budget.mutatorsTested} mutators + 2 controls, zero stale PASS) & 8k scan budgets`);
} finally {
  manager?.intelligence?.close?.();
  await manager?.shutdown?.().catch(() => {});
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
}
