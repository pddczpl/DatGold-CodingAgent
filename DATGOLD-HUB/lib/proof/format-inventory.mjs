// Canonical inventory of versioned Proof-of-Done storage, wire, and receipt formats
// and their migration / fail-closed verification policies (plan task pod-43, docs/PROOF-MIGRATION.md).
import { PROGRESS_VERSION } from '../agent-progress.mjs';
import { ACCEPTANCE_FILE, ACCEPTANCE_VERSION } from './acceptance.mjs';
import { BASELINE_DIFF_FORMAT, BASELINE_FORMAT } from './baseline.mjs';
import { PACK_FILE_FORMAT } from './cli/check.mjs';
import { CLI_FORMAT, SESSION_FORMAT } from './cli/codes.mjs';
import { LEDGER_VERSION } from './ledger.mjs';
import { PREDICATE_TYPE, STATEMENT_TYPE } from './pack.mjs';
import { TRUST_FILE, TRUST_STORE_VERSION } from './trust-store.mjs';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const entry of Object.values(value)) deepFreeze(entry);
  }
  return value;
}

/**
 * Frozen inventory of all versioned Proof-of-Done formats. Every entry imports its canonical
 * version or format string directly from the owning module so docs, inventory, and parsers stay aligned.
 */
export const PROOF_FORMAT_INVENTORY = deepFreeze([
  {
    id: 'progress',
    version: PROGRESS_VERSION,
    file: 'tasks/<id>.json (.progress)',
    reader: 'lib/agent-progress.mjs#createTaskProgress',
    legacyMigration: 'Pre-pod-18 buckets (verifiedInspections, verifiedFiles, verifiedChecks, gitReviews without tree) upgrade into receipts with tree: null -> FRESHNESS.unknown (never fresh, refused by accept-receipt.mjs); missing, non-integer, or unknown/future version resets empty.',
    failClosed: true,
  },
  {
    id: 'ledger',
    version: LEDGER_VERSION,
    file: 'proof/<taskId>.jsonl',
    reader: 'lib/proof/ledger.mjs#verifyChain',
    legacyMigration: 'Strict single-version v2 JSONL hash chain: any entry with v1 or future v !== 2 fails closed with "bad_version" (missing v fails envelope check with "bad_envelope").',
    failClosed: true,
  },
  {
    id: 'acceptance',
    version: ACCEPTANCE_VERSION,
    file: ACCEPTANCE_FILE,
    reader: 'lib/proof/acceptance.mjs#parseAcceptance',
    legacyMigration: 'Strict single-version YAML subset: omitted version fails with "missing_version"; non-plain scalar or version !== 1 fails with "unsupported_version".',
    failClosed: true,
  },
  {
    id: 'trustStore',
    version: TRUST_STORE_VERSION,
    file: TRUST_FILE.replaceAll('\\', '/'),
    reader: 'lib/proof/trust-store.mjs#createTrustStore',
    legacyMigration: 'Strict single-version JSON {version: 1, trusted}: bad JSON, non-1 version, or unexpected keys fail closed as state "corrupt" with empty entries; SHA-256 hashes exact raw bytes without CRLF/BOM normalization and never auto-trusts on upgrade.',
    failClosed: true,
  },
  {
    id: 'baseline',
    version: BASELINE_FORMAT,
    diffFormat: BASELINE_DIFF_FORMAT,
    file: 'proof/baselines/<workspaceKey>/<id>.json',
    reader: 'lib/proof/baseline.mjs#loadBaseline',
    legacyMigration: 'Record requires exact SHA-256 trailer and format === BASELINE_FORMAT; missing, unknown, or future format fails closed with baseline_bad_record.',
    failClosed: true,
  },
  {
    id: 'cliSession',
    version: SESSION_FORMAT,
    file: 'proof/cli/<workspaceKey>/session.json',
    reader: 'lib/proof/cli/session.mjs#loadSession',
    legacyMigration: 'Requires exact format === SESSION_FORMAT on both session.json and the ledger task_start record; mismatch fails closed with session_broken (exit 3).',
    failClosed: true,
  },
  {
    id: 'packFile',
    version: PACK_FILE_FORMAT,
    file: '<taskId>.pack.json',
    reader: 'lib/proof/cli/check.mjs#readPackFile',
    legacyMigration: 'Requires canonical RFC 8785 JSON and format === PACK_FILE_FORMAT via PACK_FILE_SCHEMA; mismatch fails closed with pack_invalid / pack_unreadable.',
    failClosed: true,
  },
  {
    id: 'statement',
    version: STATEMENT_TYPE,
    predicateType: PREDICATE_TYPE,
    file: '<taskId>.statement.json',
    reader: 'lib/proof/pack.mjs#validateStatement',
    legacyMigration: 'Requires in-toto Statement v1 (_type) and pinned agent-change v0.1 predicateType; unknown or future types fail closed under validateStatement.',
    failClosed: true,
  },
  {
    id: 'cliOutput',
    version: CLI_FORMAT,
    file: 'stdout (--json)',
    reader: 'lib/proof/cli/schema.mjs#CLI_OUTPUT_SCHEMA',
    legacyMigration: 'Emits and validates exact format === CLI_FORMAT on every CLI --json envelope.',
    failClosed: true,
  },
]);

/** Returns a plain JSON-serializable summary of all versioned Proof-of-Done formats. */
export function formatInventorySummary() {
  return {
    count: PROOF_FORMAT_INVENTORY.length,
    formats: PROOF_FORMAT_INVENTORY.map((entry) => ({ ...entry })),
  };
}
