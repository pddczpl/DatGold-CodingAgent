# Proof-of-Done CLI Quickstart (English / Tiếng Việt)

Stand-alone quickstart for installing and running DatGold's offline Proof-of-Done CLI (`chatmcp verify`) from the packaged npm tarball (`DatGold-proof-cli-<version>.tgz`) without cloning the repository.

- [English](#english)
- [Tiếng Việt](#tiếng-việt)

---

## English

### Overview

DatGold packages the offline Proof-of-Done CLI (`chatmcp`) as a standalone tarball named `DatGold-proof-cli-<version>.tgz`, accompanied by its checksum file `DatGold-proof-cli-<version>.tgz.sha256`. You can obtain both files from:

- **GitHub Releases** of [DatGold-CodingAgent](https://github.com/pddczpl/DatGold-CodingAgent/releases/latest) (attached alongside the installer and `RELEASE-MANIFEST.json`), or
- **GitHub Actions CI artifacts** (`datgold-proof-cli` uploaded by the `verify-cli` job in `.github/workflows/ci.yml`).

All commands inspect your workspace locally, store session state under DatGold's data directory (never inside your repository except `.chatmcp/acceptance.yml` when you run `init`), and make zero network calls.

### Requirements

- **Node.js** `>=22.12` (tested on Node 22 and Node 24 across Linux, macOS, and Windows)
- **Git** installed and on `PATH` (for tree snapshots, baseline diffs, and pack reproduction; non-Git folders are supported for snapshot/run/show with raw manifests)

### Install from the tarball

1. Verify the tarball checksum against its `.sha256` file before installing:

   **Linux / macOS (bash):**
   ```bash
   sha256sum -c DatGold-proof-cli-<version>.tgz.sha256
   ```

   **Windows (PowerShell):**
   ```powershell
   $expected = ((Get-Content DatGold-proof-cli-<version>.tgz.sha256 -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
   $actual = (Get-FileHash DatGold-proof-cli-<version>.tgz -Algorithm SHA256).Hash.ToLowerInvariant()
   if ($actual -ne $expected) { throw "Checksum mismatch" }
   ```

2. Install globally with npm:

   ```bash
   npm install -g ./DatGold-proof-cli-<version>.tgz
   ```

   > Or install into an isolated prefix without touching your global npm prefix:
   > ```bash
   > npm install -g --prefix ~/.local/datgold-cli ./DatGold-proof-cli-<version>.tgz
   > ```

3. Verify the installed binary:

   ```bash
   chatmcp --version
   chatmcp verify --help
   ```

   From a source checkout without installing globally, you can always invoke `node DATGOLD-HUB/bin/chatmcp.mjs verify <command>`.

### 5-step workflow

Run these steps inside the project directory you want to verify:

1. **Create an acceptance contract (`.chatmcp/acceptance.yml`):**
   ```bash
   chatmcp verify init
   ```
   Review `.chatmcp/acceptance.yml` and edit the `criteria` and `checks` commands for your repository (for example `npm test` or `npm run lint`). See [PROOF-ACCEPTANCE.md](PROOF-ACCEPTANCE.md) for schema rules.

2. **Trust the exact file bytes:**
   ```bash
   chatmcp verify trust
   ```
   DatGold records the exact SHA-256 hash of `.chatmcp/acceptance.yml` in the owner trust store. Any later byte-level change invalidates trust until you explicitly run `trust` again.

3. **Capture a clean baseline snapshot before changes:**
   ```bash
   chatmcp verify snapshot
   ```
   Takes a Git-backed content tree snapshot and opens a ledgered Proof-of-Done session for the workspace.

4. **Run your trusted checks cleanly on the final tree:**
   ```bash
   chatmcp verify run
   ```
   Executes the trusted checks through DatGold's guarded runner, hashes raw stdout/stderr, detects check modifications against the baseline, and records verified receipts. (To run ad-hoc checks without touching acceptance criteria, pass `-- <command...>`.)

5. **Inspect or export the proof pack:**
   ```bash
   chatmcp verify show
   chatmcp verify pack --out proof-pack.json
   ```

To verify or independently re-run a portable pack exported by someone else or a CI job:

```bash
chatmcp verify check proof-pack.json
chatmcp verify reproduce proof-pack.json
```

### Reference

- Full CLI grammar, `--json` output schemas, exit codes, and external-agent `exec` wrapper: [PROOF-CLI.md](PROOF-CLI.md)
- Acceptance contract schema and YAML subset: [PROOF-ACCEPTANCE.md](PROOF-ACCEPTANCE.md)
- Format versions and fail-closed verification behavior: [PROOF-RECEIPTS.md](PROOF-RECEIPTS.md) and [PROOF-BASELINE.md](PROOF-BASELINE.md)

---

## Tiếng Việt

### Tổng quan

DatGold đóng gói bộ công cụ dòng lệnh Proof-of-Done ngoại tuyến (`chatmcp`) thành gói npm độc lập `DatGold-proof-cli-<version>.tgz` kèm tệp mã băm `DatGold-proof-cli-<version>.tgz.sha256`. Bạn có thể tải từ:

- **GitHub Releases** của [DatGold-CodingAgent](https://github.com/pddczpl/DatGold-CodingAgent/releases/latest) (đính kèm cùng bộ cài đặt và `RELEASE-MANIFEST.json`), hoặc
- **GitHub Actions CI artifacts** (`datgold-proof-cli` được tạo bởi job `verify-cli` trong `.github/workflows/ci.yml`).

CLI chạy hoàn toàn cục bộ, không gọi mạng, và lưu trạng thái phiên làm việc trong thư mục dữ liệu của DatGold (không ghi rác vào mã nguồn dự án ngoài tệp `.chatmcp/acceptance.yml` khi chạy `init`).

### Yêu cầu

- **Node.js** `>=22.12` (đã kiểm thử trên Node 22 và Node 24 trên Linux, macOS và Windows)
- **Git** có sẵn trong `PATH` (để chụp cây thư mục, tạo patch baseline và tái dựng pack)

### Cài đặt từ gói .tgz

1. Kiểm tra checksum SHA-256 trước khi cài:

   **Linux / macOS (bash):**
   ```bash
   sha256sum -c DatGold-proof-cli-<version>.tgz.sha256
   ```

   **Windows (PowerShell):**
   ```powershell
   $expected = ((Get-Content DatGold-proof-cli-<version>.tgz.sha256 -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
   $actual = (Get-FileHash DatGold-proof-cli-<version>.tgz -Algorithm SHA256).Hash.ToLowerInvariant()
   if ($actual -ne $expected) { throw "Sai checksum" }
   ```

2. Cài đặt toàn cục bằng npm:

   ```bash
   npm install -g ./DatGold-proof-cli-<version>.tgz
   ```

   > Hoặc cài vào thư mục riêng mà không sửa cấu hình npm toàn cục:
   > ```bash
   > npm install -g --prefix ~/.local/datgold-cli ./DatGold-proof-cli-<version>.tgz
   > ```

3. Kiểm tra cài đặt:

   ```bash
   chatmcp --version
   chatmcp verify --help
   ```

   Nếu chạy trực tiếp từ kho mã nguồn, dùng `node DATGOLD-HUB/bin/chatmcp.mjs verify <command>`.

### Quy trình 5 bước

Chạy các lệnh sau bên trong thư mục dự án cần kiểm chứng:

1. **Khởi tạo tệp nghiệm thu (`.chatmcp/acceptance.yml`):**
   ```bash
   chatmcp verify init
   ```
   Chỉnh sửa tiêu chí (`criteria`) và lệnh kiểm tra (`checks`) phù hợp với dự án. Xem chi tiết lược đồ tại [PROOF-ACCEPTANCE.md](PROOF-ACCEPTANCE.md).

2. **Xác nhận tin cậy đúng từng byte của tệp nghiệm thu:**
   ```bash
   chatmcp verify trust
   ```
   DatGold lưu mã băm SHA-256 nguyên bản của `.chatmcp/acceptance.yml`. Mọi thay đổi dù chỉ một ký tự sẽ làm mất trạng thái tin cậy cho tới khi bạn chạy `trust` lại.

3. **Chụp baseline trước khi thay đổi mã nguồn:**
   ```bash
   chatmcp verify snapshot
   ```

4. **Chạy bộ kiểm tra đáng tin cậy trên trạng thái mã mới nhất:**
   ```bash
   chatmcp verify run
   ```
   Ghi biên nhận (`receipt`) kèm hash đầu ra, phát hiện chỉnh sửa tệp kiểm tra so với baseline và đối chiếu cây thư mục cuối.

5. **Xem báo cáo hoặc đóng gói bằng chứng:**
   ```bash
   chatmcp verify show
   chatmcp verify pack --out proof-pack.json
   ```

Để kiểm tra độc lập hoặc chạy lại gói bằng chứng do người khác hoặc CI xuất ra:

```bash
chatmcp verify check proof-pack.json
chatmcp verify reproduce proof-pack.json
```

### Tài liệu tham khảo

- Ngữ pháp lệnh, `--json`, mã thoát và lệnh bọc `exec`: [PROOF-CLI.md](PROOF-CLI.md)
- Quy tắc tệp nghiệm thu `.chatmcp/acceptance.yml`: [PROOF-ACCEPTANCE.md](PROOF-ACCEPTANCE.md)
- Biên nhận gắn cây và kho baseline: [PROOF-RECEIPTS.md](PROOF-RECEIPTS.md) và [PROOF-BASELINE.md](PROOF-BASELINE.md)
