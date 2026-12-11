'use strict';

const { execFileSync } = require('node:child_process');
const path = require('node:path');

// Chromium safeStorage uses an application-specific master key on Windows.
// Direct CurrentUser DPAPI allows the manager and Antigravity to read the same
// encrypted profile without sharing or extracting either app's Chromium key.
// Input goes through stdin, never command-line arguments or temporary files.
function dpapi(bytes, decrypt) {
  const operation = decrypt ? 'Unprotect' : 'Protect';
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; ` +
    `$bridgeBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); ` +
    `$bridgeResult=[Security.Cryptography.ProtectedData]::${operation}($bridgeBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); ` +
    `[Console]::Out.Write([Convert]::ToBase64String($bridgeResult))`;
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    const output = execFileSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      input: bytes.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 15000,
      maxBuffer: 2 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
    });
    return Buffer.from(output.trim(), 'base64');
  } catch { throw new Error('Windows could not access this encrypted profile. Use the same Windows user or re-enter the API key.'); }
}

function createCredentialStorage() {
  return {
    format: 'windows-dpapi-current-user-v1',
    isEncryptionAvailable: () => process.platform === 'win32',
    getSelectedStorageBackend: () => 'windows-dpapi',
    encryptString: value => dpapi(Buffer.from(value, 'utf8'), false),
    decryptString: value => dpapi(value, true).toString('utf8'),
  };
}

module.exports = { createCredentialStorage };
