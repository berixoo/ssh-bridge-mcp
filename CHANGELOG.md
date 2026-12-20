# Changelog

All notable changes to this project are documented here. Versions follow [Semantic Versioning](https://semver.org/).

## [1.3.0] - 2026-12-20

### Added

- Cross-process remote file lock for `write_file`, `upload` and `patch_file`, using an atomic `mkdir` lock directory beside the target. Configurable with `fileLock` (`enabled`, `staleMs`, `timeoutMs`); stale locks are taken over and `LOCK_TIMEOUT` names the holder.
- `scripts/lock-check.js` offline checks for serialization, stale takeover, timeout and cancellation.

## [1.2.0] - 2026-12-11

### Added

- `stat` tool for SFTP path metadata (type, size, mtime, mode) without following symlinks.
- `sftpConcurrency` (1..128) and `sftpChunkSize` (4096..1048576) for `fastGet`/`fastPut` tuning.
- MCP tool annotations (`readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`).
- `maxToolInputElements: 10000` per tool call.

### Changed

- Upgraded `@modelcontextprotocol/sdk` to 1.32.2 and `zod` to 4.6.7; non-breaking transitive updates bring `npm audit` to 0 vulnerabilities.
- `patch_file` now accepts at most 200 edits per call.

## [1.1.1] - 2026-12-10

### Added

- Codex CLI integration instructions in the README (`~/.codex/config.toml` and `codex mcp add`).

## [1.1.0] - 2026-12-02

### Added

- Windows hosts over the native OpenSSH Server via per-host `os: "windows"`.
- `run_command` on Windows through PowerShell `-EncodedCommand` (cwd/env/input; no sudo, session or pipefail).
- `search_files` on Windows through `Select-String`, with `{a,b}` glob expansion and binary-extension filtering.
- SFTP file tools (`read_file`, `write_file`, `patch_file`, `list_dir`, `rename`, `delete`, `upload`, `download`) for Windows hosts using `C:/...` paths.
- `windows-remote/` setup script and a bundled OpenSSH-Win64 10.4.0.0 MSI for offline installs.
- `scripts/windows-check.js` offline checks for the Windows command path and Linux-only guards.
- `list_hosts` now reports each host's `os`.

### Changed

- The Windows setup script prefers the bundled MSI, then Windows optional features/DISM; the GitHub fallback is opt-in with bounded timeouts.
- Windows drive roots and SFTP servers that report mode 0 are handled by the file tools.

### Removed

- Historical `docs/superpowers` design and plan documents.

## [1.0.0] - 2026-08-09

- Initial Linux SSH bridge: command execution, file tools, managed background jobs, TCP tunnels and desktop screenshots.
