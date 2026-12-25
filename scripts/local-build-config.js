const pkg = require('../package.json');

// Build pessoal: sem helper nativo, sem feed de atualização e fora de dist/.
const config = {
  ...pkg.build,
  publish: null,
  directories: { ...pkg.build.directories, output: 'dist-local' },
  files: [...pkg.build.files.filter(file => !file.startsWith('native/')), '!native/**'],
  asarUnpack: [],
  win: { ...pkg.build.win, executableName: 'Maestro-Local-UNSIGNED', forceCodeSigning: false },
  nsis: { ...pkg.build.nsis, artifactName: 'Maestro-Local-Setup-${version}-UNSIGNED.exe', createDesktopShortcut: false, createStartMenuShortcut: false }
};

module.exports = config;
