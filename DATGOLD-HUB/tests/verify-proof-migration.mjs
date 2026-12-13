// Verifies Proof-of-Done format version inventory, legacy v1 -> v2 tree-bound receipt migration,
// fail-closed rejection on missing/unknown/future versions across all 9 formats, and non-normalized raw-byte trust (P4 pod-43).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FRESHNESS,
  PROGRESS_VERSION,
  createTaskProgress,
  receiptFreshness,
  receiptSummary,
  treeKey,
} from '../lib/agent-progress.mjs';
import { ACCEPT_CODES, receiptProblem } from '../lib/proof/accept-receipt.mjs';
import {
  ACCEPTANCE_VERSION,
  AcceptanceError,
  acceptanceSha256,
  parseAcceptance,
} from '../lib/proof/acceptance.mjs';
import {
  BASELINE_DIFF_FORMAT,
  BASELINE_FORMAT,
  loadBaseline,
  snapshotBaseline,
} from '../lib/proof/baseline.mjs';
import { PACK_FILE_FORMAT, PACK_FILE_SCHEMA, readPackFile } from '../lib/proof/cli/check.mjs';
import { CLI_FORMAT, SESSION_FORMAT } from '../lib/proof/cli/codes.mjs';
import { CLI_OUTPUT_SCHEMA } from '../lib/proof/cli/schema.mjs';
import { loadSession, stateOf, writeSession } from '../lib/proof/cli/session.mjs';
import { PROOF_FORMAT_INVENTORY, formatInventorySummary } from '../lib/proof/format-inventory.mjs';
import { GENESIS, LEDGER_VERSION, ProofLedger, treeRef, verifyChain } from '../lib/proof/ledger.mjs';
import { PREDICATE_TYPE, STATEMENT_TYPE, canonicalJson, validateStatement } from '../lib/proof/pack.mjs';
import { compileSchema } from '../lib/proof/schema-validate.mjs';
import { TRUST_FILE, TRUST_STORE_VERSION, createTrustStore } from '../lib/proof/trust-store.mjs';
import { RUNNING } from './support/running-version.mjs';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const HUB_DIR = path.resolve(TESTS_DIR, '..');
const REPO_ROOT = path.resolve(HUB_DIR, '..');

async function runCheck(name, fn) {
  await fn();
  console.log(`  ok - ${name}`);
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function signedLedgerLine(bodyObj) {
  const raw = JSON.stringify(bodyObj);
  return `${raw.slice(0, -1)},"hash":"${sha256(Buffer.from(raw, 'utf8'))}"}\n`;
}

const tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'datgold-proof-migration-')));
try {
  await runCheck('PROOF_FORMAT_INVENTORY matches every module export and docs/PROOF-MIGRATION.md', async () => {
    const summary = formatInventorySummary();
    assert.equal(summary.count, 9);
    assert.equal(PROOF_FORMAT_INVENTORY.length, 9);
    assert.ok(Object.isFrozen(PROOF_FORMAT_INVENTORY));

    const byId = Object.fromEntries(PROOF_FORMAT_INVENTORY.map((item) => [item.id, item]));
    assert.equal(byId.progress.version, PROGRESS_VERSION);
    assert.equal(byId.ledger.version, LEDGER_VERSION);
    assert.equal(byId.acceptance.version, ACCEPTANCE_VERSION);
    assert.equal(byId.trustStore.version, TRUST_STORE_VERSION);
    assert.equal(byId.trustStore.file, TRUST_FILE.replaceAll('\\', '/'));
    assert.equal(byId.baseline.version, BASELINE_FORMAT);
    assert.equal(byId.baseline.diffFormat, BASELINE_DIFF_FORMAT);
    assert.equal(byId.cliSession.version, SESSION_FORMAT);
    assert.equal(byId.packFile.version, PACK_FILE_FORMAT);
    assert.equal(byId.statement.version, STATEMENT_TYPE);
    assert.equal(byId.statement.predicateType, PREDICATE_TYPE);
    assert.equal(byId.cliOutput.version, CLI_FORMAT);

    const migrationDoc = await fs.readFile(path.join(REPO_ROOT, 'docs', 'PROOF-MIGRATION.md'), 'utf8');
    const documentedVersions = new Map([...migrationDoc.matchAll(/^\| `(\w+)` \| ([^|]+)\|/gm)]
      .map(([, id, cell]) => [id, [...cell.matchAll(/`([^`]+)`/g)].map(([, version]) => version)]));
    assert.equal(documentedVersions.size, summary.count, 'the guide lists each format once');
    for (const item of PROOF_FORMAT_INVENTORY) {
      assert.equal(item.failClosed, true, `${item.id} must be failClosed`);
      const versions = documentedVersions.get(item.id);
      assert.ok(versions, `the guide is missing the ${item.id} row`);
      const expected = [String(item.version)];
      if (item.diffFormat) expected.push(item.diffFormat);
      if (item.predicateType) expected.push(path.posix.basename(new URL(item.predicateType).pathname));
      for (const value of expected) assert.ok(versions.includes(value), `the ${item.id} row is missing version ${value}`);
    }
  });

  await runCheck('legacy v1 progress receipts upgrade with tree: null (FRESHNESS.unknown, never fresh) and fail receiptProblem', async () => {
    const forgedTree = `git-pinned-v1:sha1:${'b'.repeat(40)}`;
    const currentTree = { treeAlgorithm: 'raw-v1', objectFormat: 'sha1', tree: 'a'.repeat(40) };
    const currentTreeKey = treeKey(currentTree);
    const legacySaved = {
      version: PROGRESS_VERSION,
      phase: 'verifying',
      verifiedInspections: [{ kind: 'inspect', path: 'src/a.js', id: 'read:src/a.js', step: 1, tree: forgedTree }],
      verifiedFiles: [{ kind: 'edit', path: 'src/a.js', id: 'write:src/a.js', step: 2, tree: forgedTree }],
      verifiedChecks: [{ kind: 'verify', id: 'test:npm test', step: 3, tree: forgedTree }],
      gitReviews: [{ kind: 'review', id: 'diff:HEAD', step: 4, tree: forgedTree }],
    };
    const migrated = createTaskProgress(legacySaved);
    assert.equal(migrated.version, PROGRESS_VERSION);
    assert.equal(migrated.receipts.length, 4);
    for (const receipt of migrated.receipts) {
      assert.equal(receipt.tree, null, 'forged tree in pre-pod-18 list must be discarded');
      assert.equal(receiptFreshness(receipt, currentTreeKey), FRESHNESS.unknown);
    }
    assert.deepEqual(receiptSummary(migrated, { tree: currentTreeKey }), { tree: true, fresh: 0, stale: 0, unknown: 4 });
    assert.deepEqual([migrated.verifiedInspections, migrated.verifiedFiles, migrated.verifiedChecks, migrated.gitReviews], [[], [], [], []]);

    const hubDir = path.join(tmpDir, 'receipt-hub');
    const taskId = 'legacy-task-1';
    const ledger = ProofLedger.forTask(hubDir, taskId);
    await ledger.append('outbound', { model: 'fake', bytes: 1 });
    const noTreeProblem = await receiptProblem({ hubDir, taskId, receipt: migrated.receipts[2] });
    assert.equal(noTreeProblem?.code, ACCEPT_CODES.treeUnknown);

    await ledger.append('tree', {
      event: 'end',
      run: 1,
      callId: null,
      tool: null,
      category: null,
      scanMs: 0,
      tree: treeRef({ ...currentTree, rawTree: currentTree.tree }),
    });
    const staleProblem = await receiptProblem({ hubDir, taskId, receipt: migrated.receipts[2] });
    assert.equal(staleProblem?.code, ACCEPT_CODES.stale);
  });

  await runCheck('missing, string, or future TaskProgress version resets cleanly (fail closed)', async () => {
    const sampleReceipt = { id: 'test:npm test', kind: 'verify', detail: 'npm test', step: 1, tree: `git-pinned-v1:sha1:${'c'.repeat(40)}` };
    for (const badVersion of [undefined, null, 0, 2, 99, '1']) {
      const saved = { ...(badVersion === undefined ? {} : { version: badVersion }), phase: 'verifying', receipts: [sampleReceipt] };
      const loaded = createTaskProgress(saved);
      assert.equal(loaded.version, PROGRESS_VERSION);
      assert.deepEqual(loaded.receipts, []);
      assert.deepEqual(loaded.verifiedChecks, []);
    }
  });

  await runCheck('ledger verifyChain refuses v1, v3, missing v, and string "2" with bad_version', async () => {
    const hubDir = path.join(tmpDir, 'ledger-hub');
    const ledger = ProofLedger.forTask(hubDir, 'ledger-v');
    const first = await ledger.append('outbound', { step: 1 });
    const firstBytes = await fs.readFile(ledger.file);
    assert.equal(verifyChain(firstBytes).ok, true);

    for (const [vField, expectedReason] of [
      [{ v: 1 }, 'bad_version'],
      [{ v: 3 }, 'bad_version'],
      [{ v: '2' }, 'bad_version'],
      [{}, 'bad_envelope'],
    ]) {
      const badBody = { ...vField, seq: 2, prev: first.hash, ts: '2026-12-13T00:00:01.000Z', type: 'outbound', record: { step: 2 } };
      const combined = Buffer.concat([firstBytes, Buffer.from(signedLedgerLine(badBody), 'utf8')]);
      const report = verifyChain(combined);
      assert.equal(report.ok, false);
      assert.equal(report.brokenAt, 2);
      assert.equal(report.reason, expectedReason);
    }
  });

  await runCheck('acceptance YAML accepts the current plain version and refuses missing or unsupported versions', async () => {
    const noVer = 'criteria:\n  - id: ok\n    text: pass\n    checks:\n      - run: npm test\n';
    assert.throws(() => parseAcceptance(noVer), (err) => err instanceof AcceptanceError && err.reason === 'missing_version');
    assert.equal(parseAcceptance(`version: ${ACCEPTANCE_VERSION}\n${noVer}`).version, ACCEPTANCE_VERSION);

    for (const bad of ['0', String(ACCEPTANCE_VERSION + 1), JSON.stringify(String(ACCEPTANCE_VERSION)), String(ACCEPTANCE_VERSION + 0.5), 'true']) {
      const yml = `version: ${bad}\n${noVer}`;
      assert.throws(() => parseAcceptance(yml), (err) => err instanceof AcceptanceError && err.reason === 'unsupported_version', `expected unsupported_version for ${bad}`);
    }
  });

  await runCheck('trust store fails closed on wrong versions/keys, enforces raw bytes (no LF/CRLF/BOM normalization), and rotates corrupt files on trust()', async () => {
    const trustHub = path.join(tmpDir, 'trust-hub');
    const store = createTrustStore(trustHub);
    const acceptance = `version: ${ACCEPTANCE_VERSION}\ncriteria:\n  - id: c1\n    text: pass\n    checks:\n      - run: npm test\n`;
    const lfBytes = Buffer.from(acceptance, 'utf8');
    const crlfBytes = Buffer.from(acceptance.replaceAll('\n', '\r\n'), 'utf8');
    const bomBytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), lfBytes]);
    const lfSha = acceptanceSha256(lfBytes);
    const crlfSha = acceptanceSha256(crlfBytes);
    const bomSha = acceptanceSha256(bomBytes);
    assert.notEqual(lfSha, crlfSha);
    assert.notEqual(lfSha, bomSha);

    // Malformed / unknown / future version stores trust nothing
    await fs.mkdir(path.dirname(store.file), { recursive: true });
    for (const badStore of [
      JSON.stringify({ version: 0, trusted: { [lfSha]: { approvedBy: 'owner', at: '2026-12-13T00:00:00.000Z' } } }),
      JSON.stringify({ version: TRUST_STORE_VERSION + 1, trusted: { [lfSha]: { approvedBy: 'owner', at: '2026-12-13T00:00:00.000Z' } } }),
      JSON.stringify({ version: TRUST_STORE_VERSION, trusted: { [lfSha]: { approvedBy: 'owner', at: '2026-12-13T00:00:00.000Z' } }, extra: true }),
      '{not-json',
    ]) {
      await fs.writeFile(store.file, badStore, 'utf8');
      assert.equal(await store.isTrusted(lfSha), false);
      assert.deepEqual(await store.list(), []);
    }

    // Explicit trust() over a future store moves it aside without trusting its earlier entries.
    await fs.writeFile(store.file, JSON.stringify({ version: TRUST_STORE_VERSION + 1, trusted: { [crlfSha]: { approvedBy: 'old', at: '2026-12-13T00:00:00.000Z' } } }), 'utf8');
    await store.trust(lfSha, { approvedBy: 'owner', at: '2026-12-13T01:00:00.000Z' });
    const dirFiles = await fs.readdir(path.dirname(store.file));
    assert.ok(dirFiles.some((f) => f.startsWith('trusted-acceptance.corrupt-')), 'expected corrupt store backup');
    assert.equal(await store.isTrusted(lfSha), true);
    assert.equal(JSON.parse(await fs.readFile(store.file, 'utf8')).version, TRUST_STORE_VERSION);
    assert.equal(await store.isTrusted(crlfSha), false, 'must not normalize LF <-> CRLF or preserve untrusted digest');
    assert.equal(await store.isTrusted(bomSha), false, 'must not normalize BOM');
  });

  await runCheck('baseline loadBaseline rejects missing, v0, and v2 formats even with valid trailing sha256', async () => {
    const baseHub = path.join(tmpDir, 'baseline-hub');
    const plainRepo = path.join(tmpDir, 'baseline-repo');
    await fs.mkdir(plainRepo, { recursive: true });
    await fs.writeFile(path.join(plainRepo, 'file.txt'), 'hello\n', 'utf8');

    const snapped = await snapshotBaseline({ hubDir: baseHub, root: plainRepo, toolchain: null });
    const loadedGood = await loadBaseline({ hubDir: baseHub, root: plainRepo, id: snapped.id, expectSha256: snapped.sha256 });
    assert.equal(loadedGood.record.format, BASELINE_FORMAT);

    for (const fmt of ['chatmcp.proof-baseline/0', 'chatmcp.proof-baseline/2', undefined]) {
      const cloned = { ...loadedGood.record };
      if (fmt === undefined) delete cloned.format;
      else cloned.format = fmt;
      const body = JSON.stringify(cloned);
      const digest = sha256(body);
      await fs.writeFile(snapped.file, `${body.slice(0, -1)},"recordSha256":"${digest}"}\n`, 'utf8');
      await assert.rejects(
        () => loadBaseline({ hubDir: baseHub, root: plainRepo, id: snapped.id }),
        (err) => err?.code === 'baseline_bad_record',
        `expected baseline_bad_record for format=${String(fmt)}`
      );
    }
  });

  await runCheck('CLI loadSession refuses wrong format in session.json and task_start ledger record', async () => {
    const sessHub = path.join(tmpDir, 'sess-hub');
    const sessRepo = path.join(tmpDir, 'sess-repo');
    await fs.mkdir(sessRepo, { recursive: true });
    await fs.writeFile(path.join(sessRepo, 'a.txt'), 'hi\n', 'utf8');
    const base = await snapshotBaseline({ hubDir: sessHub, root: sessRepo, toolchain: null });
    const taskId = `cli-${base.id}`;
    const ledger = ProofLedger.forTask(sessHub, taskId);
    await ledger.append('task_start', {
      format: SESSION_FORMAT,
      source: 'chatmcp verify snapshot',
      baselineId: base.id,
      baselineSha256: base.sha256,
      treeAlgorithm: base.record.treeAlgorithm,
      objectFormat: base.record.objectFormat,
      tree: base.record.tree,
      acceptance: { present: false, sha256: null, bytes: null },
    });
    const state = await stateOf(sessRepo, { CHATMCP_STATE_DIR: sessHub, CHATMCP_DATA_DIR: sessHub, APPDATA: sessHub, LOCALAPPDATA: sessHub, XDG_CONFIG_HOME: sessHub });
    await writeSession(state, { taskId, baselineId: base.id, root: sessRepo, startedAt: base.record.createdAt });
    const okSess = await loadSession(state);
    assert.equal(okSess.taskId, taskId);

    for (const badFmt of ['chatmcp.verify-session/0', 'chatmcp.verify-session/2', null]) {
      await fs.writeFile(state.session, `${JSON.stringify({ format: badFmt, taskId, baselineId: base.id, workspace: sessRepo, startedAt: base.record.createdAt })}\n`);
      await assert.rejects(() => loadSession(state), (err) => err?.code === 'session_broken', `expected session_broken for format=${String(badFmt)}`);
    }

    // Restore session.json, rewrite task_start ledger record with future format
    await writeSession(state, { taskId, baselineId: base.id, root: sessRepo, startedAt: base.record.createdAt });
    const badStartBody = {
      v: LEDGER_VERSION,
      seq: 1,
      prev: GENESIS,
      ts: '2026-12-13T00:00:00.000Z',
      type: 'task_start',
      record: {
        format: 'chatmcp.verify-session/2',
        source: 'chatmcp verify snapshot',
        baselineId: base.id,
        baselineSha256: base.sha256,
        treeAlgorithm: base.record.treeAlgorithm,
        objectFormat: base.record.objectFormat,
        tree: base.record.tree,
        acceptance: { present: false, sha256: null, bytes: null },
      },
    };
    await fs.writeFile(ledger.file, signedLedgerLine(badStartBody), 'utf8');
    await assert.rejects(() => loadSession(state), (err) => err?.code === 'session_broken');
  });

  await runCheck('packFile schema, in-toto statement, and CLI output schema reject future versions', async () => {
    const packEnvelopeValidator = compileSchema(PACK_FILE_SCHEMA);
    const cliEnvelopeValidator = compileSchema(CLI_OUTPUT_SCHEMA);
    const { pack, statement } = readPackFile(await fs.readFile(path.join(TESTS_DIR, 'fixtures', 'proof-reproduce', 'win32.pack.json')));
    const versionOnly = (errors, field) => errors.length === 1
      && errors[0].path === field && errors[0].keyword === 'const';
    const read = (value) => readPackFile(Buffer.from(canonicalJson(value), 'utf8'));
    assert.equal(packEnvelopeValidator.validate(pack).valid, true);
    assert.equal(validateStatement(statement).valid, true);

    const futurePack = { ...pack, format: `${PACK_FILE_FORMAT}-future` };
    assert.ok(versionOnly(packEnvelopeValidator.validate(futurePack).errors, '/format'));
    assert.throws(() => read(futurePack), (err) => err?.code === 'pack_invalid'
      && err.detail?.part === 'pack' && versionOnly(err.detail.errors, '/format'));
    for (const field of ['_type', 'predicateType']) {
      const futureStatement = { ...statement, [field]: `${statement[field]}-future` };
      const candidate = { ...pack, statement: futureStatement, statementDigest: sha256(canonicalJson(futureStatement)) };
      assert.ok(versionOnly(validateStatement(futureStatement).errors, `/${field}`));
      assert.throws(() => read(candidate), (err) => err?.code === 'pack_invalid'
        && err.detail?.part === 'statement' && versionOnly(err.detail.errors, `/${field}`));
    }

    const cliReply = {
      format: CLI_FORMAT,
      command: 'version',
      exitCode: 0,
      outcome: 'pass',
      code: 'version',
      message: 'ok',
      lang: 'en',
      workspace: null,
      data: { version: RUNNING },
      detail: null,
    };
    assert.equal(cliEnvelopeValidator.validate(cliReply).valid, true);
    assert.ok(versionOnly(cliEnvelopeValidator.validate({ ...cliReply, format: `${CLI_FORMAT}-future` }).errors, '/format'));
  });

  console.log('PASS: 9 Proof-of-Done migration & fail-closed checks');
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
