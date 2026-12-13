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

The CLI keeps verification state in DatGold's local data directory. The `init` command creates `.chatmcp/acceptance.yml` in your project. Checks run the commands you provide, so their requirements depend on your project.

### Requirements

- **Node.js** `>=22.12` (tested on Node 22 and Node 24 across Linux, macOS, and Windows)
- **Git** installed and on `PATH` (for tree snapshots, baseline diffs, and pack reproduction; non-Git folders are supported for snapshot/run/show with raw manifests)

### Install from the tarball

1. Replace `<version>` with the downloaded version. For a GitHub Release, use the [owner-signed release manifest](RELEASING.md#steps-for-the-owner) to verify the archive's origin. Use the checksum file to detect damaged downloads.

   **Linux:**
   ```bash
   sha256sum -c "DatGold-proof-cli-<version>.tgz.sha256"
   ```

   **macOS:**
   ```bash
   shasum -a 256 -c "DatGold-proof-cli-<version>.tgz.sha256"
   ```

   **Windows (PowerShell):**
   ```powershell
   $expected = ((Get-Content -LiteralPath "DatGold-proof-cli-<version>.tgz.sha256" -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
   $actual = (Get-FileHash -LiteralPath "DatGold-proof-cli-<version>.tgz" -Algorithm SHA256).Hash.ToLowerInvariant()
   if ($actual -ne $expected) { throw "Checksum mismatch" }
   ```

2. Install globally with npm:

   ```bash
   npm install -g --ignore-scripts --omit=optional "./DatGold-proof-cli-<version>.tgz"
   ```

   For a separate installation, add `--prefix "<directory>"`. To run `chatmcp`, put that directory's `bin` on `PATH` on Linux or macOS. On Windows, put the prefix itself on `PATH`.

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
   Review `.chatmcp/acceptance.yml` and declare your checks. The example below assumes a criterion with `run: npm test` and a project that can run that test. See [PROOF-ACCEPTANCE.md](PROOF-ACCEPTANCE.md) for the contract.

2. **Trust the exact file bytes:**
   ```bash
   chatmcp verify trust
   ```
   Review the commands and copy the SHA-256 digest from the preview. The preview exits 1 until the current file is trusted. Confirm the displayed digest:
   ```bash
   chatmcp verify trust --sha256 "<digest>"
   ```
   A change to the file's bytes requires a new review and confirmation.

3. **Capture a clean baseline snapshot before changes:**
   If you plan to reproduce from a Git commit, commit the reviewed acceptance file and the project inputs first. Start from a clean checkout and save the output of `git rev-parse HEAD` as `<baseline-commit>`.
   ```bash
   chatmcp verify snapshot
   ```
   Takes a Git-backed content tree snapshot and opens a ledgered Proof-of-Done session for the workspace.

4. **Make the project changes and run the check on the final tree:**
   ```bash
   chatmcp verify run -- npm test
   ```
   Pass the command after `--` and repeat for any other declared check. Run them again after any later edit so the receipts refer to the final tree.

5. **Inspect or export the proof pack:**
   ```bash
   chatmcp verify show
   chatmcp verify pack
   ```
   Use the displayed pack file path as `<pack-file>`. With `--json`, the same path is available in `data.packFile`.

To verify a portable pack, and to review the commands it would run:

```bash
chatmcp verify check "<pack-file>"
chatmcp verify trust --pack "<pack-file>"
```

To rerun the checks, review the pack's setup and checks before confirming its digest. Run from a checkout containing the original baseline commit.

```bash
chatmcp verify trust --pack "<pack-file>" --sha256 "<digest>"
chatmcp verify reproduce "<pack-file>" --base "<baseline-commit>"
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

CLI lưu trạng thái kiểm chứng trong thư mục dữ liệu cục bộ của DatGold. Lệnh `init` tạo tệp `.chatmcp/acceptance.yml` trong dự án. Các lệnh kiểm tra do bạn cung cấp sẽ chạy theo yêu cầu của dự án.

### Yêu cầu

- **Node.js** `>=22.12` (đã kiểm thử trên Node 22 và Node 24 trên Linux, macOS và Windows)
- **Git** có sẵn trong `PATH` (để chụp cây thư mục, tạo patch baseline và tái dựng pack)

### Cài đặt từ gói .tgz

1. Thay `<version>` bằng phiên bản đã tải. Với gói tải từ GitHub Releases, dùng [manifest có chữ ký của chủ dự án](RELEASING.md#steps-for-the-owner) để xác minh nguồn gói. Tệp checksum giúp phát hiện lỗi khi tải.

   **Linux:**
   ```bash
   sha256sum -c "DatGold-proof-cli-<version>.tgz.sha256"
   ```

   **macOS:**
   ```bash
   shasum -a 256 -c "DatGold-proof-cli-<version>.tgz.sha256"
   ```

   **Windows (PowerShell):**
   ```powershell
   $expected = ((Get-Content -LiteralPath "DatGold-proof-cli-<version>.tgz.sha256" -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
   $actual = (Get-FileHash -LiteralPath "DatGold-proof-cli-<version>.tgz" -Algorithm SHA256).Hash.ToLowerInvariant()
   if ($actual -ne $expected) { throw "Sai checksum" }
   ```

2. Cài đặt toàn cục bằng npm:

   ```bash
   npm install -g --ignore-scripts --omit=optional "./DatGold-proof-cli-<version>.tgz"
   ```

   Để cài riêng, thêm `--prefix "<thư-mục>"`. Trên Linux hoặc macOS, thêm thư mục con `bin` vào `PATH`. Trên Windows, thêm chính thư mục cài đặt vào `PATH`.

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
   Xem lại tệp và khai báo các lệnh kiểm tra. Ví dụ bên dưới dùng tiêu chí có `run: npm test`, trong dự án đã chạy được lệnh này. Xem quy tắc tệp tại [PROOF-ACCEPTANCE.md](PROOF-ACCEPTANCE.md).

2. **Xác nhận tin cậy đúng từng byte của tệp nghiệm thu:**
   ```bash
   chatmcp verify trust
   ```
   Xem lại các lệnh và sao chép mã băm SHA-256 từ màn hình xem trước. Khi tệp chưa được tin cậy, lệnh xem trước thoát với mã 1. Xác nhận đúng mã băm đã xem:
   ```bash
   chatmcp verify trust --sha256 "<digest>"
   ```
   Khi tệp đổi nội dung, hãy xem lại và xác nhận mã băm mới.

3. **Chụp baseline trước khi thay đổi mã nguồn:**
   Nếu muốn chạy lại từ một commit, hãy commit tệp nghiệm thu và các tệp đầu vào trước. Khi thư mục làm việc đã sạch, lưu kết quả của `git rev-parse HEAD` làm `<baseline-commit>`.
   ```bash
   chatmcp verify snapshot
   ```

4. **Sửa mã và chạy kiểm tra trên trạng thái cuối:**
   ```bash
   chatmcp verify run -- npm test
   ```
   Truyền lệnh sau `--` và lặp lại với các lệnh kiểm tra còn lại. Nếu sửa mã tiếp, hãy chạy lại để biên nhận khớp với trạng thái cuối.

5. **Xem báo cáo hoặc đóng gói bằng chứng:**
   ```bash
   chatmcp verify show
   chatmcp verify pack
   ```
   Lấy đường dẫn tệp pack được in ra làm `<pack-file>`. Nếu dùng `--json`, đường dẫn nằm ở `data.packFile`.

Để kiểm tra gói bằng chứng và xem trước những lệnh sẽ chạy:

```bash
chatmcp verify check "<pack-file>"
chatmcp verify trust --pack "<pack-file>"
```

Nếu muốn chạy lại, hãy xem kỹ lệnh chuẩn bị và lệnh kiểm tra trong pack, rồi xác nhận mã băm. Chạy từ một bản checkout có commit baseline ban đầu.

```bash
chatmcp verify trust --pack "<pack-file>" --sha256 "<digest>"
chatmcp verify reproduce "<pack-file>" --base "<baseline-commit>"
```

### Tài liệu tham khảo

- Ngữ pháp lệnh, `--json`, mã thoát và lệnh bọc `exec`: [PROOF-CLI.md](PROOF-CLI.md)
- Quy tắc tệp nghiệm thu `.chatmcp/acceptance.yml`: [PROOF-ACCEPTANCE.md](PROOF-ACCEPTANCE.md)
- Biên nhận gắn cây và kho baseline: [PROOF-RECEIPTS.md](PROOF-RECEIPTS.md) và [PROOF-BASELINE.md](PROOF-BASELINE.md)
