'use strict';

// Cross-process lock for remote file mutations. Separate MCP server processes
// (one per client session) share no in-memory queue, so the only place they can
// coordinate is the remote filesystem. `mkdir` is atomic on POSIX and Windows
// OpenSSH, so a lock directory next to the target serializes writers.
//
// The lease timestamp lets a lock left by a crashed process be taken over. A
// holder that is merely slow keeps its lease fresh with a heartbeat. This is
// cooperative locking: tools outside this bridge (editors, other tools, plain
// `run_command`) do not take it, so it narrows races rather than removing them.

const crypto = require('crypto');
const os = require('os');
const path = require('path');

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

// One key per file. Backslashes are folded to slashes and Windows drive paths
// are lowercased, so C:\a\b.txt, c:/a/b.txt and C:/a/./b.txt share a lock.
function normalizeKey(file) {
  const slashed = String(file).replace(/\\/g, '/');
  const normalized = path.posix.normalize(slashed);
  return /^[A-Za-z]:/.test(normalized) ? normalized.toLowerCase() : normalized;
}

function lockPathFor(file) {
  const key = normalizeKey(file);
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  const dir = path.posix.dirname(key);
  return { key, dir, path: path.posix.join(dir, `.sshbridge-lock-${hash}`) };
}

function call(sftp, method, ...args) {
  return new Promise((resolve, reject) =>
    sftp[method](...args, (e, value) => (e ? reject(e) : resolve(value)))
  );
}

// SFTP v3 has no dedicated "already exists" status; OpenSSH answers mkdir on an
// existing directory with FAILURE (4). v4+ servers may send 11.
const EXISTS = new Set([4, 11]);

function createRemoteLock({
  mkdirp,
  staleMs = 60000,
  timeoutMs = 30000,
  pollMs = 150,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  check = () => {},
} = {}) {
  if (!(staleMs > 0) || !(timeoutMs > 0) || !(pollMs > 0)) {
    throw failure('INVALID_ARGUMENT', 'lock staleMs, timeoutMs and pollMs must be positive');
  }

  async function readOwner(sftp, ownerPath) {
    try {
      const st = await call(sftp, 'stat', ownerPath);
      let content = '';
      try { content = (await call(sftp, 'readFile', ownerPath)).toString('utf8'); } catch (_) {}
      return { mtimeMs: Number(st.mtime) * 1000, content };
    } catch (e) {
      if (e.code === 2) return null;
      throw e;
    }
  }

  async function dropStale(sftp, lockDir, ownerPath) {
    try { await call(sftp, 'unlink', ownerPath); } catch (e) { if (e.code !== 2) throw e; }
    try { await call(sftp, 'rmdir', lockDir); }
    catch (e) { if (e.code !== 2 && !EXISTS.has(e.code)) throw e; }
  }

  async function acquire(sftp, file, fn) {
    const { key, path: lockDir } = lockPathFor(file);
    const ownerPath = path.posix.join(lockDir, 'owner');
    await mkdirp(sftp, path.posix.dirname(lockDir));
    const token = crypto.randomBytes(8).toString('hex');
    const owner = JSON.stringify({ token, pid: process.pid, host: os.hostname(), at: new Date().toISOString() });
    const started = now();
    let orphanSince = null;
    let held = false;
    let heartbeat;

    try {
      for (;;) {
        check();
        let created = false;
        try {
          await call(sftp, 'mkdir', lockDir, { mode: 0o700 });
          created = true;
        } catch (e) {
          if (!EXISTS.has(e.code)) throw e;
        }

        if (created) {
          // Own the directory from this point on, even if writing the owner
          // file fails; the finally block then removes what we created.
          held = true;
          await call(sftp, 'writeFile', ownerPath, owner);
          heartbeat = setInterval(() => {
            call(sftp, 'writeFile', ownerPath, owner).catch(() => {});
          }, Math.max(1000, Math.floor(staleMs / 3)));
          heartbeat.unref?.();
          break;
        }

        const info = await readOwner(sftp, ownerPath);
        if (info === null) {
          // A holder that crashed between mkdir and writing the owner file.
          // Give it one lease period before taking the directory over.
          if (orphanSince === null) orphanSince = now();
          else if (now() - orphanSince > staleMs) {
            await dropStale(sftp, lockDir, ownerPath);
            orphanSince = null;
            continue;
          }
        } else if (now() - info.mtimeMs > staleMs) {
          await dropStale(sftp, lockDir, ownerPath);
          orphanSince = null;
          continue;
        } else {
          orphanSince = null;
        }

        if (now() - started >= timeoutMs) {
          const holder = info && info.content ? `; holder: ${info.content}` : '';
          throw failure('LOCK_TIMEOUT', `file lock busy for ${key} after ${timeoutMs}ms${holder}`);
        }
        await sleep(pollMs);
      }
      return await fn();
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      if (held) {
        try { await call(sftp, 'unlink', ownerPath); } catch (_) {}
        try { await call(sftp, 'rmdir', lockDir); } catch (_) {}
      }
    }
  }

  return { acquire, lockPathFor, normalizeKey };
}

module.exports = { createRemoteLock, lockPathFor, normalizeKey };
