const fs = require('node:fs');
const path = require('node:path');
const { build, Platform } = require('electron-builder');
const { verifyPackage, verifySignature } = require('./verify-package');
const config = require('./local-build-config');
const version = require('../package.json').version;

if (process.platform !== 'win32') throw Error('O build local exige Windows.');
if (require('electron/package.json').version !== require('../package-lock.json').packages['node_modules/electron'].version) throw Error('Electron instalado diverge do lockfile.');
for (const name of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_NAME', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD', 'WIN_CSC_NAME']) delete process.env[name];
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

const output = path.resolve(__dirname, '..', config.directories.output);
const executable = path.join(output, 'win-unpacked', `${config.win.executableName}.exe`);
const installer = path.join(output, config.nsis.artifactName.replace('${version}', version));
build({ targets: Platform.WINDOWS.createTarget(['nsis']), publish: 'never', config: { ...config, electronDist: path.join(__dirname, '..', 'node_modules', 'electron', 'dist') } })
  .then(() => {
    const report = verifyPackage(path.join(output, 'win-unpacked'), { exeName: `${config.win.executableName}.exe`, requireHelper: false });
    if (!report.ok) throw Error(`Pacote local inválido: ${report.failures.join('; ')}`);
    for (const file of [executable, installer]) {
      if (!fs.existsSync(file)) throw Error(`Artefato local ausente: ${path.basename(file)}`);
      const signature = verifySignature(file);
      if (signature.status !== 'NotSigned') throw Error(`Artefato local não está claramente sem assinatura: ${path.basename(file)} (${signature.status}).`);
    }
    if (fs.existsSync(path.join(output, 'win-unpacked', 'resources', 'app-update.yml'))) throw Error('Build local contém feed de atualização.');
    console.log(`Build pessoal sem assinatura verificado: ${executable}\nInstalador pessoal: ${installer}`);
  })
  .catch(error => { console.error(error); process.exitCode = 1; });
