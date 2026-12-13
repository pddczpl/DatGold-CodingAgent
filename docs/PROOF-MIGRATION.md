# Proof-of-Done: Format Versions, Legacy Receipt Migration, and Fail-Closed Policy (P4, pod-43)

DatGold version-tags every persistent Proof-of-Done record, hash chain, acceptance contract, CLI session, and proof pack. Every reader enforces its expected version strictly and **fails closed** whenever a version or format identifier is missing, malformed, older than supported (`v1` where removed), or from a newer/unknown schema version.

Canonical constants are aggregated in `DATGOLD-HUB/lib/proof/format-inventory.mjs` (`PROOF_FORMAT_INVENTORY`) so every parser, doc, and verification test shares one source of truth.

---

## Format inventory

| Id | Current version / format | File / artifact | Reader / validator | Legacy / unknown version policy |
| --- | --- | --- | --- | --- |
| `progress` | `1` (`PROGRESS_VERSION`) | `tasks/<id>.json` (`.progress`) | `lib/agent-progress.mjs#createTaskProgress` | Pre-pod-18 buckets upgrade to `tree: null` (`FRESHNESS.unknown`); non-`1` or missing `version` resets empty |
| `ledger` | `2` (`LEDGER_VERSION`) | `proof/<taskId>.jsonl` | `lib/proof/ledger.mjs#verifyChain` | Any entry with `v1`, non-integer, or future `v !== 2` fails closed with `bad_version` (omitted `v` fails with `bad_envelope`) |
| `acceptance` | `1` (`ACCEPTANCE_VERSION`) | `.chatmcp/acceptance.yml` | `lib/proof/acceptance.mjs#parseAcceptance` | Missing `version` -> `missing_version`; quoted `"1"`, float, `0`, or `>= 2` -> `unsupported_version` |
| `trustStore` | `1` (`TRUST_STORE_VERSION`) | `proof/trusted-acceptance.json` | `lib/proof/trust-store.mjs#createTrustStore` | Bad JSON, extra keys, or `version !== 1` -> `state: 'corrupt'` with empty trusted set; hashes raw bytes only |
| `baseline` | `chatmcp.proof-baseline/1` / `chatmcp.proof-baseline-diff/1` | `proof/baselines/<workspaceKey>/<id>.json` | `lib/proof/baseline.mjs#loadBaseline` | Requires valid `recordSha256` trailer and exact `format`; mismatch fails closed with `baseline_bad_record` |
| `cliSession` | `chatmcp.verify-session/1` (`SESSION_FORMAT`) | `proof/cli/<workspaceKey>/session.json` | `lib/proof/cli/session.mjs#loadSession` | Both `session.json` and ledger `task_start.record.format` must match exactly; else `session_broken` (exit 3) |
| `packFile` | `chatmcp.proof-pack/1` (`PACK_FILE_FORMAT`) | `<taskId>.pack.json` | `lib/proof/cli/check.mjs#readPackFile` | Canonical RFC 8785 JSON validated against `PACK_FILE_SCHEMA`; mismatch -> `pack_invalid` / `pack_unreadable` |
| `statement` | `https://in-toto.io/Statement/v1` + `agent-change` `v0.1` (`PREDICATE_TYPE`) | `<taskId>.statement.json` | `lib/proof/pack.mjs#validateStatement` | `_type` and `predicateType` pinned via AJV schema ([agent-change-v0.1.md](spec/agent-change-v0.1.md)); other versions fail closed |
| `cliOutput` | `chatmcp.verify-cli/1` (`CLI_FORMAT`) | `stdout` (`--json`) | `lib/proof/cli/schema.mjs#CLI_OUTPUT_SCHEMA` | Schema enforces exact `format` string across every CLI JSON envelope |

---

## Migrating legacy receipts (`v1` -> `v2` tree-bound)

1. **Legacy task progress (`progress`, pre-pod-18):** Older task files stored four separate lists without cryptographic tree bindings (`verifiedInspections`, `verifiedFiles`, `verifiedChecks`, `gitReviews`) and no `receipts` array. When `createTaskProgress()` loads such a record (`version: 1`):
   - It upgrades items into the unified `receipts` array with `tree: null` (and ignores any forged `tree` inside a legacy list unless produced under the modern `receipts` schema).
   - `receiptFreshness(receipt, currentTree)` classifies any receipt with `tree: null` as `FRESHNESS.unknown` — **never** `fresh`, even when the current workspace tree is known.
   - `accept-receipt.mjs#receiptProblem()` refuses `tree: null` receipts with `receipt_tree_unknown` (when the ledger has no current tree) or `receipt_stale` (when the ledger has a current tree).
   - Legacy receipts remain inspectable in the timeline counts with `verified: false`, preventing silent promotion of pre-tree-binding claims into verified completion.
2. **Proof ledger (`ledger`):** Ledger `v2` binds every operation to exact content-addressed tree snapshots (`git-pinned-v1` or `raw-v1`), truncated hashed stdout/stderr, and secret masking. Any legacy `v1` ledger line or unknown `v !== 2` entry halts verification at that line (`ok: false`, `reason: 'bad_version'`). There is no silent `v1` -> `v2` rewrite of ledger chains because unhashed/un-tree-bound `v1` events cannot supply cryptographic tree or byte digests retroactively.
3. **Unknown or future schemas:** When a future release introduces `progress` `version: 2`, `.chatmcp/acceptance.yml` `version: 2`, or `trusted-acceptance.json` `version: 2`, older readers refuse the unknown record cleanly rather than guessing field semantics:
   - `createTaskProgress()` resets to an empty `version: 1` state with zero trusted receipts.
   - `parseAcceptance()` throws `AcceptanceError` (`unsupported_version`).
   - `createTrustStore()` returns `{ state: 'corrupt', entries: new Map() }` ("nothing trusted") and moves the corrupt store aside only when the owner explicitly calls `trust()`.

---

## Trust-by-exact-bytes invariant (no normalization)

Neither `.chatmcp/acceptance.yml` parsing nor trust lookup (`trust-store.mjs`) normalizes line endings (LF vs CRLF), UTF-8 BOMs, whitespace, or comments when hashing for approval:

- `acceptanceSha256(bytes)` hashes the **exact raw byte sequence** on disk.
- A file trusted with LF bytes is **not** trusted if rewritten with CRLF bytes, even though YAML semantics match.
- Migrating or re-formatting `.chatmcp/acceptance.yml` across OS line endings never auto-trusts the new bytes; the owner must explicitly inspect and run `chatmcp verify trust` (or approve in the Proof tab) again.

---

## Related documentation

- [Proof-of-Done: receipts bound to the workspace tree](PROOF-RECEIPTS.md)
- [Proof-of-Done: the acceptance file](PROOF-ACCEPTANCE.md)
- [Proof-of-Done: the baseline store](PROOF-BASELINE.md)
- [Proof-of-Done: the `chatmcp verify` command line](PROOF-CLI.md)
