#!/usr/bin/env node
// Offline checks for the Windows host path. No SSH connection is made: the
// command builder is inspected directly, and every rejected operation stops
// before the connection pool is touched.

const assert = require('assert');
const os = require('os');
const path = require('path');
const { createBridge, makeExecCommand } = require('../src/ssh');

function decode(command) {
  const marker = '-EncodedCommand ';
  const at = command.indexOf(marker);
  assert.ok(at > 0, 'expected -EncodedCommand');
  return Buffer.from(command.slice(at + marker.length).trim(), 'base64').toString('utf16le');
}

(async () => {
  let checks = 0;
  const ok = (fn) => { fn(); checks++; };

  ok(() => {
    const command = makeExecCommand({
      command: 'Get-ChildItem',
      cwd: "C:/Users/O'Brien",
      env: { FOO: 'bar' },
      os: 'windows',
    });
    assert.ok(command.startsWith('powershell.exe '));
    const script = decode(command);
    assert.ok(script.includes("Set-Location -LiteralPath 'C:/Users/O''Brien'"));
    assert.ok(script.includes("$env:FOO = 'bar'"));
    assert.ok(script.includes('Get-ChildItem'));
    assert.ok(script.includes('$__bridge_ok'));
    assert.ok(script.includes('$__bridge_code'));
  });

  ok(() => {
    const script = decode(makeExecCommand({ command: 'Write-Output hi', os: 'windows' }));
    assert.ok(script.startsWith('Write-Output hi\r\n'));
  });

  ok(() => {
    const linux = makeExecCommand({ command: 'echo hi' });
    assert.ok(!linux.includes('-EncodedCommand'));
    assert.ok(linux.includes('echo hi'));
  });

  ok(() => {
    assert.throws(
      () => makeExecCommand({ command: 'x', env: { 'BAD-NAME': 'y' }, os: 'windows' }),
      /invalid environment variable name/
    );
  });

  const bridge = createBridge(
    { hosts: { win: { host: '127.0.0.1', port: 22, user: 'u', password: 'p', os: 'windows' } } },
    { configFile: path.join(os.tmpdir(), 'ssh-bridge-windows-check.json') }
  );
  try {
    assert.strictEqual(bridge.listHosts()[0].os, 'windows');
    checks++;

    await assert.rejects(
      () => bridge.runCommand('win', { command: 'Get-Process', sudo: true }),
      (e) => e.code === 'UNSUPPORTED_OS'
    );
    checks++;
    await assert.rejects(
      () => bridge.runCommand('win', { command: 'Get-Process', session: true }),
      (e) => e.code === 'UNSUPPORTED_OS' && /Linux-only/.test(e.message)
    );
    checks++;
    await assert.rejects(
      () => bridge.runCommand('win', { command: 'Get-Process', pipefail: true }),
      (e) => e.code === 'UNSUPPORTED_OS'
    );
    checks++;
    await assert.rejects(
      () => bridge.screenshot('win'),
      (e) => e.code === 'UNSUPPORTED_OS'
    );
    checks++;
    await assert.rejects(
      () => bridge.startBackground('win', { command: 'Get-Process' }),
      (e) => e.code === 'UNSUPPORTED_OS'
    );
    checks++;
  } finally {
    await bridge.close();
  }

  console.log(`windows-check: ${checks} checks passed`);
})().catch((e) => {
  console.error(`windows-check failed: ${e.stack || e}`);
  process.exit(1);
});
