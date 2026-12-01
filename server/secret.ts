/**
 * Šifrování tajných údajů (hesla k e-mailu) na disku.
 * Windows: DPAPI – rozšifrovat to jde jen pod tvým účtem Windows na tomto počítači.
 * Jinde (Mac/Linux): soubor jen pro tebe (práva 600), hodnota zakódovaná, ne zašifrovaná.
 */
import { execFile } from 'node:child_process';

function powershell(script: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 20_000, maxBuffer: 1024 * 1024 },
      (err, stdout) => (err ? reject(new Error('Šifrování hesla se nepovedlo.')) : resolve(stdout.trim())),
    );
    child.stdin?.end(input);
  });
}

const PROTECT =
  "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))";
const UNPROTECT =
  "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))";

export async function protect(text: string): Promise<string> {
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  if (process.platform !== 'win32') return `b64:${b64}`;
  return `dpapi:${await powershell(PROTECT, b64)}`;
}

const cache = new Map<string, string>();

export async function unprotect(value: string): Promise<string> {
  const hit = cache.get(value);
  if (hit !== undefined) return hit;
  let out: string;
  if (value.startsWith('b64:')) out = Buffer.from(value.slice(4), 'base64').toString('utf8');
  else if (value.startsWith('dpapi:')) out = Buffer.from(await powershell(UNPROTECT, value.slice(6)), 'base64').toString('utf8');
  else throw new Error('Neznámý formát uloženého hesla.');
  cache.set(value, out);
  return out;
}
