// Consulta apenas a classificação de unidades do Windows; não lê conteúdo das unidades.
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

function classifyWindowsDrives(output, skipped = []) {
  const roots = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([A-Z]:\\)\|([0-6])$/i.exec(line.trim());
    if (!match) throw Error('Resposta inválida da enumeração de unidades.');
    const root = match[1].toUpperCase();
    const type = Number(match[2]); // DriveInfo: 2 removível, 3 fixo, 4 rede.
    if (type === 2 || type === 3) roots.push(root);
    else skipped.push({ path: root, reason: type === 4 ? 'network-drive' : 'unknown-drive' });
  }
  if (!roots.length) throw Error('Nenhuma unidade local comprovada pelo Windows.');
  return [...new Set(roots)];
}

async function enumerateWindowsDrives() {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await execFileAsync(powershell, ['-NoProfile', '-NonInteractive', '-Command', "[System.IO.DriveInfo]::GetDrives() | ForEach-Object { '{0}|{1}' -f $_.Name, [int]$_.DriveType }"], { windowsHide: true, timeout: 10000, maxBuffer: 16384 });
  const skipped = [];
  return { roots: classifyWindowsDrives(stdout, skipped), skipped };
}

module.exports = { classifyWindowsDrives, enumerateWindowsDrives };
