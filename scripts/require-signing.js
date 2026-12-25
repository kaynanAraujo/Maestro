// Guarda do build público: exige certificado Authenticode e nome do publicador. Executa ao ser carregada.
// O nome do publicador chega ao electron-builder e, por ele, ao cross-spawn (só no build). cross-spawn < 7.1.0
// escapa mal argumentos de .cmd/.bat no Windows (GHSA-ghv9-86vm-4v8m): aceita só caracteres sem significado no cmd.
function checkSigningEnv(env) {
  if (!env.CSC_LINK || !env.CSC_KEY_PASSWORD || !env.MAESTRO_PUBLISHER_NAME) {
    throw Error('Build público exige certificado Authenticode e nome do publicador configurados.');
  }
  if (!/^[\p{L}\p{N} .,'()-]{2,128}$/u.test(env.MAESTRO_PUBLISHER_NAME.trim())) {
    throw Error("MAESTRO_PUBLISHER_NAME contém caracteres não permitidos para o build Authenticode (use letras, números, espaço e . , ' ( ) -).");
  }
  return true;
}
checkSigningEnv(process.env);
module.exports = { checkSigningEnv };
