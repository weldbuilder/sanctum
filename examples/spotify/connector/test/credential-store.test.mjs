import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { PassThrough, Writable } from 'node:stream';
import { execPath } from 'node:process';
import { createPowerShellRunner, createWindowsCredentialAdapter } from '../src/credential-store.mjs';

function fakePowerShellProcess({ stdout = '', stderr = '', code = 0, onInput = () => {} } = {}) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  let input = '';
  child.stdin = new Writable({
    write(chunk, encoding, callback) { input += chunk.toString(); callback(); },
  });
  child.stdin.on('finish', () => {
    onInput(input);
    if (stdout) child.stdout.write(stdout);
    if (stderr) child.stderr.write(stderr);
    child.stdout.end(); child.stderr.end();
    setImmediate(() => child.emit('close', code));
  });
  child.kill = () => child.emit('close', 1);
  return child;
}

test('PowerShell runner sends the credential only through stdin and closes the stream', async () => {
  const credential = 'secret with spaces & shell-looking $text';
  let receivedInput;
  let invocation;
  const runner = createPowerShellRunner({
    spawnProcess(command, args, options) {
      invocation = { command, args, options };
      return fakePowerShellProcess({ stdout: 'protected-output', onInput: (value) => { receivedInput = value; } });
    },
  });

  assert.equal(await runner('Add-Type -AssemblyName System.Security;Protect()', credential), 'protected-output');
  assert.equal(receivedInput, credential);
  assert.equal(invocation.command, 'powershell.exe');
  assert.deepEqual(invocation.options.stdio, ['pipe', 'pipe', 'pipe']);
  assert.equal(invocation.args.join(' ').includes(credential), false);
  assert.equal(invocation.args.at(-1).includes('Add-Type -AssemblyName System.Security'), true);
});

test('PowerShell runner completes a real child-process ReadToEnd-style stdin round trip', async () => {
  const credential = 'real-child-process-input';
  const runner = createPowerShellRunner({
    spawnProcess(_command, _args, options) {
      return spawn(execPath, ['-e', "let value='';process.stdin.on('data',c=>value+=c);process.stdin.on('end',()=>process.stdout.write('received:'+value))"], options);
    },
  });

  assert.equal(await runner('ignored-by-test-adapter', credential), `received:${credential}`);
});

test('PowerShell runner surfaces a nonzero DPAPI failure without echoing the credential', async () => {
  const credential = 'must-not-appear-in-error';
  const runner = createPowerShellRunner({
    spawnProcess: () => fakePowerShellProcess({ stderr: 'ProtectedData type was unavailable', code: 1 }),
  });

  await assert.rejects(
    runner('Protect()', credential),
    (error) => error.message.includes('exit code 1') && error.message.includes('ProtectedData type was unavailable') && !error.message.includes(credential),
  );
});

test('Windows adapter stores only protected values and round-trips through DPAPI boundary', async () => {
  const directory = join(tmpdir(), `spotify-windows-store-${process.pid}-${Date.now()}`);
  const storagePath = join(directory, 'credentials.json');
  const runPowerShell = async (script, input) => script.includes('Protect(')
    ? Buffer.from(`protected:${input}`).toString('base64')
    : Buffer.from(input, 'base64').toString().replace(/^protected:/, '');
  const store = createWindowsCredentialAdapter({ storagePath, runPowerShell });
  try {
    await store.set('client-secret', 'not-plaintext');
    const disk = await readFile(storagePath, 'utf8');
    assert.equal(disk.includes('not-plaintext'), false);
    assert.equal(await store.get('client-secret'), 'not-plaintext');
    await store.delete('client-secret');
    assert.equal(await store.get('client-secret'), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('Windows adapter loads the DPAPI assembly for both encryption and decryption', async () => {
  const directory = join(tmpdir(), `spotify-windows-import-${process.pid}-${Date.now()}`);
  const storagePath = join(directory, 'credentials.json');
  const scripts = [];
  const runPowerShell = async (script, input) => {
    scripts.push(script);
    return script.includes('Protect(') ? Buffer.from(input).toString('base64') : Buffer.from(input, 'base64').toString();
  };
  const store = createWindowsCredentialAdapter({ storagePath, runPowerShell });
  try {
    await store.set('client-id', 'client-value');
    assert.equal(await store.get('client-id'), 'client-value');
    assert.equal(scripts.length, 2);
    assert.equal(scripts.every((script) => script.startsWith('Add-Type -AssemblyName System.Security;')), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
