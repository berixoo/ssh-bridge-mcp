'use strict';

// Offline checks for the cross-process remote file lock. The fake SFTP is
// shared by two "processes" so contention, stale takeover, timeouts and
// cancellation can be exercised without a network or a second bridge.

const assert = require('assert');
const path = require('path');
const { createRemoteLock, lockPathFor, normalizeKey } = require('../src/lock');

const error = (code, message = String(code)) => Object.assign(new Error(message), { code });
let checks = 0;
const test = async (name, fn) => { await fn(); ++checks; console.log(`ok ${checks} - ${name}`); };

class SharedSftp {
  constructor() {
    this.files = new Map();
    this.dirs = new Set(['/']);
    this.calls = [];
    this.now = 1_700_000_000_000;
  }
  done(cb, err, value) { queueMicrotask(() => cb(err, value)); }
  mkdir(p, opts, cb) {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    this.calls.push(['mkdir', p]);
    if (this.dirs.has(p) || this.files.has(p)) return this.done(cb, error(4, 'failure'));
    this.dirs.add(p);
    this.done(cb);
  }
  rmdir(p, cb) {
    this.calls.push(['rmdir', p]);
    const children = [...this.files.keys(), ...this.dirs].filter((x) => x !== p && path.posix.dirname(x) === p);
    if (children.length) return this.done(cb, error(4, 'not empty'));
    if (!this.dirs.delete(p)) return this.done(cb, error(2));
    this.done(cb);
  }
  writeFile(p, data, cb) {
    this.calls.push(['writeFile', p]);
    if (!this.dirs.has(path.posix.dirname(p))) return this.done(cb, error(2));
    this.files.set(p, { data: Buffer.from(data), mtime: Math.floor(this.now / 1000) });
    this.done(cb);
  }
  readFile(p, cb) {
    const f = this.files.get(p);
    if (!f) return this.done(cb, error(2));
    this.done(cb, null, f.data);
  }
  stat(p, cb) {
    const f = this.files.get(p);
    if (f) return this.done(cb, null, { size: f.data.length, mtime: f.mtime });
    if (this.dirs.has(p)) return this.done(cb, null, { size: 0, mtime: Math.floor(this.now / 1000) });
    this.done(cb, error(2));
  }
  unlink(p, cb) {
    this.calls.push(['unlink', p]);
    if (!this.files.delete(p)) return this.done(cb, error(2));
    this.done(cb);
  }
}

const mkdirp = async (s, dir) => {
  const parts = dir.split('/').filter(Boolean);
  let cur = '';
  for (const part of parts) { cur += `/${part}`; await new Promise((r) => s.mkdir(cur, () => r())); }
};

function clock(start = 0) {
  let t = start;
  const sleep = async (ms) => { t += ms; };
  return { now: () => t, sleep, advance: (ms) => { t += ms; } };
}

(async () => {
  await test('path keys fold separators, dot segments and drive case', () => {
    assert.equal(normalizeKey('C:\\Users\\a.txt'), normalizeKey('c:/Users/./a.txt'));
    assert.equal(normalizeKey('/tmp/../tmp/x'), '/tmp/x');
    const a = lockPathFor('C:\\Users\\a.txt');
    const b = lockPathFor('c:/users/a.txt');
    assert.equal(a.path, b.path);
    assert.ok(a.path.startsWith('c:/users/'));
    assert.match(path.posix.basename(a.path), /^\.sshbridge-lock-[0-9a-f]{16}$/);
  });

  await test('two processes are serialized and the lock is removed afterwards', async () => {
    const s = new SharedSftp();
    const c = clock();
    const mk = () => createRemoteLock({ mkdirp, now: c.now, sleep: c.sleep, pollMs: 100, timeoutMs: 5000 });
    const events = [];
    const run = async (tag, delay) => mk().acquire(s, '/data/a.txt', async () => {
      events.push(`enter-${tag}`);
      c.advance(delay);
      events.push(`exit-${tag}`);
    });
    await Promise.all([run('first', 300), run('second', 0)]);
    assert.deepEqual(events, ['enter-first', 'exit-first', 'enter-second', 'exit-second']);
    assert.equal([...s.files.keys()].some((p) => p.includes('.sshbridge-lock-')), false);
    assert.equal([...s.dirs].some((d) => d.includes('.sshbridge-lock-')), false);
  });

  await test('a stale owner file is taken over after staleMs', async () => {
    const s = new SharedSftp();
    const { path: lockDir } = lockPathFor('/data/b.txt');
    s.dirs.add(lockDir);
    s.files.set(path.posix.join(lockDir, 'owner'), { data: Buffer.from('{"token":"dead"}'), mtime: 100 });
    const c = clock(1_000_000);
    let ran = false;
    const lock = createRemoteLock({ mkdirp, now: c.now, sleep: c.sleep, pollMs: 50, timeoutMs: 2000, staleMs: 1000 });
    await lock.acquire(s, '/data/b.txt', async () => { ran = true; });
    assert.equal(ran, true);
    assert.equal(s.dirs.has(lockDir), false);
  });

  await test('an orphan lock directory without owner is not stolen before a full lease', async () => {
    const s = new SharedSftp();
    const { path: lockDir } = lockPathFor('/data/c.txt');
    s.dirs.add(lockDir);
    const c = clock(0);
    const lock = createRemoteLock({ mkdirp, now: c.now, sleep: c.sleep, pollMs: 100, timeoutMs: 800, staleMs: 2000 });
    await assert.rejects(() => lock.acquire(s, '/data/c.txt', async () => {}), (e) => e.code === 'LOCK_TIMEOUT');
  });

  await test('timeout reports the holder and does not remove a live lock', async () => {
    const s = new SharedSftp();
    const c = clock();
    const holder = createRemoteLock({ mkdirp, now: c.now, sleep: async () => {}, pollMs: 100, timeoutMs: 5000 });
    let release;
    const held = holder.acquire(s, '/data/d.txt', () => new Promise((resolve) => { release = resolve; }));
    await new Promise((r) => setTimeout(r, 20));
    const waiter = createRemoteLock({ mkdirp, now: c.now, sleep: c.sleep, pollMs: 100, timeoutMs: 500 });
    await assert.rejects(() => waiter.acquire(s, '/data/d.txt', async () => {}), (e) => e.code === 'LOCK_TIMEOUT' && /holder/.test(e.message));
    release();
    await held;
  });

  await test('cancellation before acquiring leaves nothing behind', async () => {
    const s = new SharedSftp();
    const c = clock();
    let cancelled = false;
    const check = () => { if (cancelled) throw Object.assign(new Error('operation cancelled'), { code: 'CANCELLED' }); };
    const lock = createRemoteLock({ mkdirp, now: c.now, sleep: c.sleep, pollMs: 100, timeoutMs: 5000, check });
    cancelled = true;
    await assert.rejects(() => lock.acquire(s, '/data/e.txt', async () => {}), (e) => e.code === 'CANCELLED');
    assert.equal([...s.dirs].some((d) => d.includes('.sshbridge-lock-')), false);
  });

  await test('a failed body still releases the lock', async () => {
    const s = new SharedSftp();
    const c = clock();
    const lock = createRemoteLock({ mkdirp, now: c.now, sleep: c.sleep, pollMs: 50, timeoutMs: 2000 });
    await assert.rejects(() => lock.acquire(s, '/data/f.txt', async () => { throw error(4, 'body failed'); }), /body failed/);
    assert.equal([...s.dirs].some((d) => d.includes('.sshbridge-lock-')), false);
    let again = false;
    await lock.acquire(s, '/data/f.txt', async () => { again = true; });
    assert.equal(again, true);
  });

  console.log(`lock-check: ${checks} checks passed`);
})().catch((e) => {
  console.error(`lock-check failed: ${e.stack || e}`);
  process.exit(1);
});
