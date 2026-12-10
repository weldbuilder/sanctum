#!/usr/bin/env node
import { createCredentialAdapter } from '../src/credential-store.mjs';

const account = process.argv[2];
const allowed = new Set(['client-id', 'client-secret', 'redirect-uri', 'refresh-token']);
if (!allowed.has(account)) {
  process.stderr.write('Usage: node scripts/store-credential.mjs client-id|client-secret|redirect-uri|refresh-token\n');
  process.exit(2);
}
let value = '';
for await (const chunk of process.stdin) value += chunk;
value = value.replace(/[\r\n]+$/, '');
if (!value) {
  process.stderr.write('Credential value was empty.\n');
  process.exit(2);
}
await createCredentialAdapter().set(account, value);
process.stdout.write(`${account} stored securely.\n`);
