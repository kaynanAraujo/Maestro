const fs = require('node:fs');
const { validName } = require('./security');

function validateInput(url, skill, domains = []) {
  let parsed;
  try { parsed = new URL(String(url || '').trim()); } catch { throw Error('Informe um link HTTPS válido.'); }
  if (parsed.protocol !== 'https:' || !['github.com', ...domains].includes(parsed.hostname.toLowerCase()) || parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash || !/^\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?\/?$/.test(parsed.pathname)) throw Error('Origem HTTPS inválida.');
  if (skill && !validName(skill)) throw Error('Nome da skill inválido.');
  return { url: parsed.origin + parsed.pathname.replace(/\/$/, ''), skill: skill || '' };
}
function parsePastedCommand(input) {
  const tokens = String(input || '').match(/"[^"]*"|'[^']*'|\S+/g)?.map(x => x.replace(/^(?:"([^"]*)"|'([^']*)')$/, (_m, a, b) => a ?? b)) || [];
  if (!/^npx(?:\.cmd)?$/i.test(tokens.shift() || '')) throw Error('Cole um comando npx skills add.');
  if (tokens[0] === '--yes') tokens.shift();
  if (tokens.shift() !== 'skills' || tokens.shift() !== 'add') throw Error('Comando inválido.');
  const url = tokens.shift(); let skill = '';
  while (tokens.length) {
    const flag = tokens.shift();
    if (flag === '--skill' || flag === '-s') { if (skill || !tokens.length) throw Error('Informe apenas uma skill.'); skill = tokens.shift(); }
    else if (['-g', '--global', '-y', '--yes', '--copy'].includes(flag)) continue;
    else if (flag === '-a' || flag === '--agent') { if (tokens.shift() !== 'claude-code') throw Error('Agente inválido.'); }
    else throw Error('Argumento não permitido.');
  }
  return { url, skill };
}
class Installer {
  constructor(store) { this.store = store; }
  prepare(input) { return validateInput(input.url, input.skill, this.store.config.trustedDomains || []); }
  preflight(input) { this.prepare(input); throw Error('Instalação suspensa até análise obrigatória em quarentena.'); }
  start() { throw Error('Instalação bloqueada: nenhum scanner aprovado está configurado.'); }
  history() { return fs.existsSync(this.store.installFile) ? JSON.parse(fs.readFileSync(this.store.installFile, 'utf8')) : []; }
  cancel() { return false; }
}
module.exports = { Installer, validateInput, parsePastedCommand };
