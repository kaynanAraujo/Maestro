require('./require-signing');
const path = require('node:path');
const { build, Platform } = require('electron-builder');
const { verifyPackage, verifySignature } = require('./verify-package');
const pkg = require('../package.json');
const publisher = process.env.MAESTRO_PUBLISHER_NAME.trim();
const output = path.join(__dirname, '..', pkg.build.directories.output);
build({ targets: Platform.WINDOWS.createTarget(['nsis']), publish: 'never', config: { ...pkg.build, win: { ...pkg.build.win, publisherName: publisher, forceCodeSigning: true, verifyUpdateCodeSignature: true } } })
  .then(() => {
    // O build só é aceito com fuses, ASAR e Authenticode verificados no binário gerado.
    const app = verifyPackage(path.join(output, 'win-unpacked'), { requireSignature: true, publisher });
    const installer = verifySignature(path.join(output, `Maestro-Setup-${pkg.version}.exe`), { publisher });
    const failures = [...app.failures, ...installer.failures.map(x => `Instalador: ${x}`)];
    if (failures.length) throw Error(`Verificação pós-build falhou:\n- ${failures.join('\n- ')}`);
    console.log('Fuses, ASAR e assinaturas verificados.');
  })
  .catch(error => { console.error(error); process.exitCode = 1; });
