'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createCredentialStorage } = require('../src/core/credentials.cjs');

test('Windows DPAPI credentials decrypt in a different process without a Chromium master key', { skip: process.platform !== 'win32' }, () => {
  const storage = createCredentialStorage();
  const value = 'Synthetic bridge credential \u2603';
  const sealed = storage.encryptString(value);
  assert.ok(!sealed.includes(Buffer.from(value)));
  const script = "const s=require('./src/core/credentials.cjs').createCredentialStorage();let x='';process.stdin.on('data',d=>x+=d);process.stdin.on('end',()=>process.stdout.write(s.decryptString(Buffer.from(x,'base64'))));";
  const actual = execFileSync(process.execPath, ['-e', script], { input: sealed.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 20000 });
  assert.equal(actual, value);
});
