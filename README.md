# Maestro

Aplicativo de desktop para Windows que organiza Skills do Claude Code e descobre recursos locais de assistentes de programação. A versão **2.0.1** está validada no código-fonte; sua distribuição em EXE permanece bloqueada até assinatura Authenticode válida do aplicativo, do helper e do instalador.

## Descoberta

A tela **Skills e agentes** reúne Skills, agentes, servidores MCP, plugins e comandos encontrados para Claude Code, Codex, VS Code/Copilot, Cursor, Gemini CLI e OpenCode. Busca nome, descrição, categoria e ferramenta; combina filtros e ordenação, em cards ou lista. Modo, anotações, categoria e remoção aparecem no painel lateral apenas para as skills do Claude Code gerenciadas pelo Maestro. "Instalado" indica caminho declarado pela ferramenta; o que é achado só percorrendo o disco aparece como "Descoberto". Os detalhes mostram procedência, compatibilidade, estado no disco, escopo, duplicatas e descrições, com opção de copiar informações. Detecção e compatibilidade **não equivalem a aprovação de segurança**.

Os modos **rápido** e **incremental** percorrem a pasta pessoal, projetos autorizados e pastas personalizadas; o incremental reaproveita o cache. O modo **personalizado** lê apenas as pastas escolhidas. O modo **completo** exige confirmação e considera unidades fixas e removíveis acessíveis informadas pelo Windows; unidades de rede e tipos desconhecidos são omitidos. A leitura completa ocorre em lotes de até 2.000 arquivos que continuam sozinhos até esgotar a fila, até 16 níveis de profundidade e 100.000 pastas, com progresso estimado, relatório de omissões, pausa, cancelamento e checkpoint retomável após reiniciar. Limites de tempo, profundidade, permissões e exclusões podem deixar o inventário **parcial**, com motivos visíveis. Não há garantia de cobertura exaustiva.

O inventário e o histórico de varreduras são restaurados ao abrir o aplicativo. O histórico retém até 10.000 registros, limitado também a 4 MiB. A descoberta automática rápida e o monitor local são opcionais e começam desligados. Cancelamentos preservam o inventário anterior. A interface distingue novos recursos, compartilhamentos, backups e correções manuais persistentes.

Descrições usam metadados locais quando disponíveis e, nos demais casos, inferências por tipo e nome. Exibem resumo, finalidade, orientação de uso e categoria. Orientações geradas pelo aplicativo estão em português brasileiro; **tradução integral dos metadados originais não está disponível**. O filtro de segredos reduz exposição de credenciais, sem promessa de detectar todo texto sensível.

## Interface e segurança

A identidade visual usa azul metálico para o Maestro, laranja e cobre para Claude Code, preto e prata para Codex, roxo discreto para Copilot e tons moderados para as demais ferramentas. O painel mostra métricas do inventário, alertas e atalhos para a descoberta. A interface adapta-se de 360 a 1440 px, aceita navegação por teclado e respeita a preferência por movimento reduzido.

A descoberta é passiva: não executa arquivos encontrados nem envia conteúdo à rede. O Electron mantém CSP, sandbox, `contextIsolation` e validação de IPC. Projetos revogados deixam de integrar o inventário persistido. Importação, instalação, atualização e restauração de Skills dependem de um scanner aprovado; **sem ele, essas ações permanecem bloqueadas**. A rede começa desligada e exige consentimento para recursos que a usem.

O monitor e as descrições têm limites documentados em [SECURITY-P0.md](SECURITY-P0.md). O crescimento de memória sob varreduras repetidas ainda está em observação; as medições atuais não isolam vazamento.

## Desenvolvimento

Requer Windows 10/11, Node.js, npm e Git. Após obter o projeto e suas dependências já definidas no lockfile:

```powershell
npm.cmd ci
npm.cmd start
```

O Maestro usa `%USERPROFILE%\.claude\skills` por padrão. A pasta gerenciada pode ser escolhida em **Configurações**. Inventário, histórico, perfis, configurações e backups ficam em `%APPDATA%\Maestro` e não fazem parte do repositório. O instalador NSIS está configurado para instalação por usuário, sem apagar esses dados na desinstalação.

Verificações locais:

```powershell
node --test
node scripts/lint.js
node scripts/discovery-benchmark.js
node scripts/discovery-runtime-check.js
```

### Build pessoal sem assinatura

`npm.cmd run dist:local` gera `dist-local/win-unpacked/Maestro-Local-UNSIGNED.exe` e `dist-local/Maestro-Local-Setup-2.0.1-UNSIGNED.exe` para **uso pessoal neste computador**. O nome e a pasta distinguem esses arquivos da distribuição oficial. Eles não são publicados automaticamente nem recebem feed de atualização. O instalador local não cria atalhos nem remove `%APPDATA%\Maestro`; é possível criar um atalho pessoal para o EXE em `win-unpacked` sem executar o instalador. O aplicativo local usa a pasta de dados existente e não apaga Skills, agentes, inventário ou configurações.

O pacote local **não inclui o helper nativo**. No Windows, operações que dependem dele, como mover ou excluir Skills e promover artefatos, falham fechadas. A descoberta, a biblioteca e a leitura dos dados continuam disponíveis. O pacote mantém fuses, ASAR, CSP, sandbox, `contextIsolation` e validação de IPC. Não distribua o EXE ou instalador local: não há assinatura que comprove sua origem.

`npm.cmd run dist` é o build **oficial**. Ele continua exigindo certificado e publicador Authenticode configurados e verifica assinatura válida do aplicativo, helper e instalador antes de aceitar os artefatos. Veja [CHANGELOG.md](CHANGELOG.md), [NOVIDADES.md](NOVIDADES.md) e [MAESTRO_V2_HANDOFF.md](MAESTRO_V2_HANDOFF.md).
