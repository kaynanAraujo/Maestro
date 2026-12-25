// P2.1: contrato e orquestração local. Sem adapter de produção, nunca aprova.
const { ArtifactInventory, ScannerAdapter, QuarantineManager, LIMITS, redact } = require('./security');
const crypto = require('node:crypto');
const path = require('node:path');

const CONTRACT_VERSION = 1;
const SHIELD_LIMITS = Object.freeze({ ...LIMITS, scanMs: 60000, outputBytes: 256 * 1024, findings: 200, findingText: 2000, memoryMiB: 512 });
const SHA = /^[a-f0-9]{64}$/;
const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SEVERITIES = Object.freeze(['info', 'low', 'medium', 'high', 'critical']);
const inconclusive = reason => ({ contractVersion: CONTRACT_VERSION, status: 'inconclusive', scanner: null, policy: null, coverage: 'incomplete', sha256: null, findings: [{ severity: 'high', code: 'incomplete', message: redact(reason).slice(0, SHIELD_LIMITS.findingText) }] });

function validateReport(raw, expected) {
  try {
    if (!raw || Buffer.byteLength(JSON.stringify(raw)) > SHIELD_LIMITS.outputBytes || raw.contractVersion !== CONTRACT_VERSION || !['rejected', 'inconclusive', 'approved'].includes(raw.status) || !['complete', 'incomplete'].includes(raw.coverage)) throw Error();
    if (!raw.scanner || typeof raw.scanner.id !== 'string' || typeof raw.scanner.version !== 'string' || !ID.test(raw.scanner.id) || !ID.test(raw.scanner.version) || !raw.policy || typeof raw.policy.id !== 'string' || typeof raw.policy.version !== 'string' || !ID.test(raw.policy.id) || !ID.test(raw.policy.version) || typeof raw.sha256 !== 'string' || !SHA.test(raw.sha256) || raw.sha256 !== expected) throw Error();
    if (!Array.isArray(raw.findings) || raw.findings.length > SHIELD_LIMITS.findings) throw Error();
    const findings = raw.findings.map(f => {
      if (!f || !SEVERITIES.includes(f.severity) || typeof f.code !== 'string' || !ID.test(f.code) || typeof f.message !== 'string' || f.message.length > SHIELD_LIMITS.findingText || typeof f.path !== 'string' || f.path.length > 1024 || /[\u0000-\u001f\u007f]/.test(f.path) || path.win32.isAbsolute(f.path) || path.posix.isAbsolute(f.path) || f.path.split(/[\\/]/).includes('..')) throw Error();
      return { severity: f.severity, code: f.code, path: redact(f.path), message: redact(f.message) };
    });
    const status = raw.status === 'approved' && (raw.coverage !== 'complete' || findings.length) ? 'inconclusive' : raw.status;
    const binding = crypto.createHash('sha256').update(JSON.stringify([CONTRACT_VERSION, raw.sha256, raw.scanner.id, raw.scanner.version, raw.policy.id, raw.policy.version, status, raw.coverage, findings])).digest('hex');
    return { contractVersion: CONTRACT_VERSION, status, scanner: { id: raw.scanner.id, version: raw.scanner.version }, policy: { id: raw.policy.id, version: raw.policy.version }, coverage: raw.coverage, sha256: raw.sha256, binding, findings };
  } catch { return inconclusive('Relatório inválido ou excessivo.'); }
}

async function analyze(artifact, scanner = new ScannerAdapter(), { inventory = new ArtifactInventory(), quarantine, signal } = {}) {
  if (signal?.aborted) return inconclusive('Análise cancelada.');
  let before;
  try {
    if (!(quarantine instanceof QuarantineManager)) return inconclusive('Quarentena obrigatória.');
    quarantine.artifactOf(artifact);
    before = await inventory.inspect(artifact);
    if (!SHA.test(before.sha256)) return inconclusive('Inventário inválido.');
    // O contrato é testável com adapters simulados, mas só P2.2 poderá registrar um scanner de produção.
    let raw;
    const verdict = await ScannerAdapter.run({ scan: async (...args) => {
      raw = await scanner.scan(...args);
      return { status: raw?.status, findings: [], sha256: raw?.sha256 };
    } }, artifact, before, { timeoutMs: SHIELD_LIMITS.scanMs, signal });
    if (verdict.status === 'inconclusive') return inconclusive(verdict.findings[0]);
    if (signal?.aborted) return inconclusive('Análise cancelada.');
    const after = await inventory.inspect(artifact);
    if (after.sha256 !== before.sha256) return inconclusive('Artefato alterado durante a análise.');
    const report = validateReport(raw, before.sha256);
    return report.status === 'approved' ? inconclusive('Nenhum scanner de produção autorizado.') : report;
  } catch (e) { return inconclusive(e.message || 'Falha de análise.'); }
}

module.exports = { CONTRACT_VERSION, SHIELD_LIMITS, SEVERITIES, validateReport, analyze };
