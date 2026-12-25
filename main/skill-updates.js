const fs = require('node:fs');
const path = require('node:path');
const { validateInput } = require('./installer');
const { ArtifactInventory, validName } = require('./security');

class SkillUpdates {
  constructor(store) { this.store = store; this.file = path.join(store.dataDir, 'origens-skills.json'); }
  origins() { return fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {}; }
  source(name) {
    if (!validName(name)) throw Error('Nome inválido.');
    const saved = this.origins()[name]; if (saved) return { ...saved, hashVersion: saved.hashVersion ?? 1 };
    const record = (fs.existsSync(this.store.installFile) ? JSON.parse(fs.readFileSync(this.store.installFile, 'utf8')) : []).find(x => x.result === 'Sucesso' && (x.detected?.includes(name) || x.skill === name));
    return record ? { url: record.url, baseline: null, commit: null, hashVersion: 1 } : null;
  }
  async remember(name, url, commit) {
    if (!validName(name) || !/^[a-f0-9]{40}$/i.test(commit)) throw Error('Commit SHA-1 completo obrigatório.');
    const valid = validateInput(url, name, this.store.config.trustedDomains || []);
    const sha256 = (await new ArtifactInventory().inspect(this.store.folder(name))).sha256;
    const origins = this.origins(); origins[name] = { url: valid.url, commit: commit.toLowerCase(), sha256, baseline: sha256, hashVersion: 2 };
    this.store.save(this.file, origins);
  }
  async check() { throw Error('Verificação de Skills suspensa até análise obrigatória.'); }
  async update() { throw Error('Atualização bloqueada até análise obrigatória em quarentena.'); }
}
module.exports = { SkillUpdates };
