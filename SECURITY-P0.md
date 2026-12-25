# P0 Security Foundation — estado atual

## Política de build local pessoal (2026-12-13)

- `dist:local` é autorizado somente para uso pessoal. Artefatos `UNSIGNED` ficam em `dist-local/`, fora de `dist/` e do Git; `publish: null` evita a geração de `app-update.yml` e a chamada ao builder usa `publish: never`. Variáveis de assinatura são removidas apenas do ambiente do processo de build local, sem alteração global. O verificador exige `NotSigned` no EXE e no instalador.
- O helper nativo privilegiado é **omitido** do ASAR e da pasta desempacotada no build local. A política fail-closed existente de `main/win-fs.js` bloqueia operações dependentes dele no Windows. O verificador local rejeita helper presente, fuses inseguros, ASAR incompleto e feed de atualização. O build oficial mantém `forceCodeSigning`, helper verificado e checagem Authenticode `Valid` do app, helper e instalador.
- Instalar a versão local não remove `%APPDATA%\Maestro` (`deleteAppDataOnUninstall: false`). A inicialização observada exibiu 2.0.0 e inventário anterior. O instalador local não cria atalho automaticamente; foi criado atalho pessoal distinto para o EXE de `dist-local/`. Nenhum binário não assinado foi enviado ao GitHub.

## Distribuição 2.0.0 (2026-12-13)

- Sem certificado Authenticode e publicador configurados (`CSC_LINK`, `CSC_KEY_PASSWORD`, `MAESTRO_PUBLISHER_NAME` ausentes); o helper existente retorna `NotSigned`. `npm run dist` recusa antes de gerar artefatos. Não há EXE/instalador 2.0.0 validado, assinatura `Valid`, atalho novo nem autorização para release binária. A configuração mantém `forceCodeSigning`, verificação de assinatura de atualização, fuses, ASAR e `deleteAppDataOnUninstall: false`.
- A documentação pública agora separa código-fonte 2.0.0 de distribuição assinada e declara limites de cobertura, tradução e memória. `evidence/` foi ignorado no Git; dados pessoais não devem entrar nos commits enviados.
- Validação separada desta etapa: 157/157 testes, lint em 33 arquivos, `git diff --check`, benchmark e harness Electron real aprovados. O harness preservou sandbox e isolamento de `appData`, fez oito varreduras rápidas e retomou o checkpoint de 2.000 até 2.212 arquivos. A guarda de assinatura retornou erro antes do build, conforme a política; nenhum instalador novo foi gerado.

## Revalidação de fechamento (2026-12-13)

- Diagnóstico posterior: o harness prolongado passou com fixture temporária e perfil real depois de corrigido seu prazo global, agora calculado a partir dos limites existentes de cada operação. Nenhum limite do scanner, ACL, sandbox, CSP, schema IPC ou política de mutação foi relaxado. No perfil real, 24 varreduras rápidas concluíram sem cancelamento; a varredura completa pausou com checkpoint em 2.000 arquivos e retomou após reinício até 2.212. O total de 207 s excede os antigos 180 s por soma de fases legítimas, principalmente caminhada de 6.075 diretórios a cada ciclo. O perfil real permaneceu em appData temporário; nenhum dado pessoal foi incluído na instrumentação.
- Verificação final: 157 testes, lint, benchmark e `git diff --check` aprovados. `npm start` abriu a janela 2.0.0. Evidências locais com caminhos pessoais ficaram fora do commit.

- 157 testes passaram, incluindo regressões de sandbox, IPC, quarentena, assinatura, helper e bloqueios de mutação. Lint (33 arquivos), `git diff --check` e benchmark isolado passaram. Não houve alteração de ACL, limite de varredura, mecanismo de segurança ou `dist/`.
- A execução prolongada do Electron fora do AppContainer local atingiu o prazo interno de 180 s durante varreduras repetidas no perfil real; o inventário parcial foi descartado. O harness não foi aprovado e a validação de runtime permanece pendente. O benchmark controlado não reproduziu timeout. Nenhum limite foi aumentado.

## Ajustes finais V2 (2026-12-11)

- A inicialização local de desenvolvimento remove `ELECTRON_RUN_AS_NODE` somente do ambiente do processo Electron filho. Isso evita interpretar o binário como Node quando a sessão herda a variável, sem modificar configurações User ou Machine do Windows. O aplicativo empacotado conserva os fuses de segurança.
- O scanner da biblioteca ignora somente `.trash`, `learned` e `synced` sem `SKILL.md` ou `SKILL.md.disabled` na própria raiz. A descoberta global mantém a travessia dessas pastas e suas proteções contra links, caminhos inseguros, limites e conteúdo sensível. Nenhuma pasta, Skill ou dado é apagado.
- A versão 2.0.0 no desenvolvimento vem do pacote; a versão empacotada vem de `app.getVersion()`. Metadado de build antigo não é apresentado como atual. Distribuição continua dependente de assinatura Authenticode válida e verificada.
- Smoke com Electron real e dados temporários confirmou `about.version=2.0.0`, sandbox ativo e janela carregada. O harness de descoberta prolongada chegou a abrir o Electron, mas expirou durante a varredura e falhou; permanece pendente sua repetição em condições estáveis. Nenhuma ACL, variável global ou dado do usuário foi alterado.

## Maestro V2 — Etapa 03 (backend, 2026-12-10)

- Descrições multilinha são normalizadas sem executar conteúdo: o original seguro chega a 2.000 caracteres, o resumo a 180 caracteres e a finalidade/uso explicam o recurso em português. URL, senha, segredo, token, credencial, bearer e prefixos `sk-` continuam bloqueados; a cache passou para versão 5.
- O inventário persiste em `descoberta-inventario.json` e o histórico em `descoberta-historico.json`, ambos com versão 1. O histórico mantém até 10.000 entradas sem exclusão automática; inventário/histórico malformados não são restaurados.
- Revogar um projeto remove seus itens do inventário persistido e filtra o arquivo ao carregar, evitando restauração após reinício.
- Novos canais IPC: `discovery-inventory-load`, `discovery-history-load`, `discovery-auto-scan-state` e `discovery-auto-scan-set`, todos sob os schemas existentes, contexto autorizado e sandbox.
- A varredura rápida automática é opt-in por `discoveryAutoScanEnabled`, desligada por padrão. O renderer restaura inventário e histórico ao abrir e permite ligar/desligar essa opção.
- VS Code/Copilot é identificado como uma origem; compatibilidade, instalação efetiva, cache, backup e duplicata são campos separados. Correções manuais são preservadas.
- Benchmark real: 2.000 recursos em 1.719 ms frio e 163 ms quente nesta máquina; V2 com 500 itens percorreu 807,96 ms na caminhada fria. Electron real teve 466 MiB de working set total e 198–206 MiB RSS no processo principal; CPU ociosa foi 0–16 ms em 3 s.
- Auditoria completa real terminou em 3.404 ms como parcial: 10.439 pastas, 2.000 arquivos, 2.057 itens e 187 caminhos omitidos. Atingir limites agora retorna parcial em vez de lançar erro bruto.
- Benchmark final isolado: 2.000 recursos em 1.559 ms frio e 86 ms quente; Electron final mediu 539 MiB de working set total, 213 MiB RSS no processo principal e 0 ms de CPU ociosa em 3 s.
- Virtualização não foi ativada sem ganho comprovado: a Biblioteca já usa páginas de 150 linhas. Ollama não foi integrado; não há envio externo nem downloads automáticos.
- Instalação, importação, atualização e restauração de Skills continuam bloqueadas. Distribuição continua bloqueada por Authenticode e não houve build, commit, push ou deploy nesta etapa.

## P2.1 — Maestro Shield Core (`main/shield.js`)

- Contrato versão 1: `status`, `scanner {id,version}`, `policy {id,version}`, `coverage`, SHA-256 do inventário completo, `binding` (hash da versão do contrato, inventário, scanner, política, veredito, cobertura e achados normalizados) e achados `{severity,code,path,message}`. Validação limita a resposta já materializada a 256 KiB, 200 achados e 2.000 caracteres por mensagem; mensagens passam por `redact`. Relatórios inválidos, excessivos, com versão divergente, cobertura incompleta ou hash divergente não aprovam. O binding detecta mudanças nos dados normalizados, mas não autentica a origem do scanner; P2.2 deverá fixar a identidade e a política esperadas.
- `analyze` exige caminho validado por `QuarantineManager.artifactOf`, reutiliza `ArtifactInventory` e `ScannerAdapter.run`, inspeciona o artefato antes/depois e retorna `inconclusive` se houver mudança, timeout ou cancelamento. Caminhos de achados devem ser relativos, sem travessia. Não há adapter de produção nem caminho de aprovação real na P2.1; mocks do corpus não conseguem aprovar pelo núcleo. Promoção e instalação permanecem bloqueadas no app.
- Limites de leitura herdados de `ArtifactInventory`: 1.000 arquivos, 50 MiB totais, 10 MiB por arquivo, 12 níveis e 15 s. O prazo do scanner é 60 s. O teto planejado de memória é 512 MiB; **não é aplicado em processo** nesta etapa porque não há scanner externo. P2.2/P2.3 precisam de processo contido com limite de memória/CPU, saída em streaming limitada, encerramento da árvore, ambiente sem credenciais, rede desativada e leitura por handle confiável antes de conectar fornecedores.
- Corpus sintético em `test/fixtures/shield-corpus.json`: benigno, prompt injection, credenciais, exfiltração, script suspeito e metadado hostil. Nenhum arquivo do corpus é executado. Risco residual: a leitura por caminho do inventário não elimina TOCTOU; a verificação de hash posterior detecta divergência observada, mas não prova ausência de troca transitória. A saída fornecida por um futuro scanner ainda exigirá limite no pipe antes da desserialização.

## P1.5 — Validação do Discovery Engine

- **Carga isolada:** `node scripts/discovery-benchmark.js` cria 100, 500 e 2.000 arquivos em pastas temporárias (máximo de 500 por pasta) e exige inventário completo. Amostra sem outros testes concorrentes nesta máquina, frio/quente: 100 = 81/5 ms, CPU 62/0 ms, RSS 63 MiB; 500 = 331/19 ms, CPU 141/16 ms, RSS 69 MiB; 2.000 = 1.216/77 ms, CPU 671/63 ms, RSS 77–78 MiB. Cache quente: 100%, sem releitura de conteúdo; atraso máximo do temporizador de 20 ms ficou abaixo da resolução de 1 ms. Nenhum item ignorado. Tempos variam com carga do sistema; o temporizador mede apenas o processo Node, não a responsividade visual do Electron. O primeiro ensaio com 2.000 numa só pasta confirmou o limite existente de 500 entradas e resultado incompleto.
- **Integração:** 134 testes aprovados, cobrindo os seis adapters, IPC, cache, monitor, revogação, cancelamento e UI. O Electron com appData isolado abriu a aba, varreu 25 arquivos/27 linhas, alternou o monitor, restaurou foco e não registrou erro de console. CPU principal com monitor ativo por 3 s: 0–16 ms; RSS 111–115 MiB, working set total 329–383 MiB. O redimensionamento oscilou nesta sessão remota; a última execução atingiu 444 px com todos os controles dentro da tela.
- **Pacote:** `dist/win-unpacked` existente falhou na verificação: fuses inseguros, manifesto nativo ausente do ASAR e Authenticode `NotSigned`. A pasta pode ser anterior ao código atual; não foi reconstruída porque o build público exige certificado. Distribuição segue bloqueada, sem contornar a assinatura.
- **Propostas antes de mudança estrutural:** para fechar TOCTOU, ampliar o helper nativo para abrir e ler pelo mesmo handle com cadeia travada, limite de bytes, hash e protocolo versionado; requer revisão de segurança, testes Windows e binário assinado. Para JSONC, considerar parser estrito local com limite de tamanho/profundidade e extração apenas de nomes MCP; rejeitar ambiguidades e manter segredo fora de cache/IPC. Nenhuma dessas mudanças foi implementada nesta etapa.
- **Prontidão:** núcleo e interface aptos para trabalho de desenvolvimento do Maestro Shield; pacote distribuível bloqueado pelos controles acima. Não houve evidência de gargalo que justificasse otimização do motor.

## P1.4 — Monitoramento local (`main/discovery-monitor.js`)

- **Opt-in:** `discoveryMonitorEnabled` inicia falso; a aba Descoberta permite ativar/desativar. Não há rede, execução de componentes nem novas dependências. Watchers são fechados ao desativar, revogar projetos e encerrar o app.
- **Fontes:** os diretórios e nomes observados são derivados das allowlists dos seis adapters do Discovery Engine. O monitor usa outra instância do mesmo motor para leitura segura, limites de arquivos/bytes/tempo e cache em memória. Até 256 diretórios observados; eventos são filtrados por nome e agrupados em 750 ms. Falhas de watcher ou limites impedem atualização da baseline.
- **Dados locais:** `<userData>/descoberta-monitor.json` guarda baseline versão 1 (metadados e hashes, sem conteúdo) e até 200 mudanças recentes. Adições, modificações e remoções são comparadas apenas após varredura completa, sem itens ignorados, e confirmadas por segunda leitura 300 ms depois. Resultado incompleto preserva a baseline anterior. Histórico de projeto revogado é removido ao revogar. Versão incompatível inicia baseline nova, sem alertas retroativos.
- **IPC/UI:** `discovery-monitor-state` sem argumentos e `discovery-monitor-set` com booleano, sob validação de origem/schema já existente; evento `discovery-monitor-changed` atualiza a aba. Metadados de histórico entram apenas por `textContent`.
- **Revisão independente (correções):** (1) a janela de 750 ms era um debounce reiniciável: escrita contínua, como o `~/.claude.json` regravado pelo Claude Code, adiava a varredura indefinidamente; agora é janela fixa. (2) Resposta tardia de varredura após desligar ou revogar projeto podia sobrescrever o estado com `incomplete`, emitir evento e fechar watchers da geração nova; agora é descartada antes de salvar, mudar status ou emitir. (3) Eventos perdidos pelo `fs.watch` agora são reconciliados por varredura periódica a cada 5 min (timer `unref`, limpo ao desligar). (4) `invalid-json` não torna mais a varredura incompleta (o item e o hash continuam comparados); antes, um `.vscode/mcp.json` com comentários travava o monitor em incompleto para sempre. Demais motivos de item ignorado continuam bloqueando a baseline. Regressões em `test/discovery-monitor.test.js`.
- **Limitações:** a detecção depende de duas leituras iguais com 300 ms de intervalo; arquivo regravado continuamente fica `incompleto` (sem alertas) até estabilizar. Cada varredura do monitor percorre todas as fontes dos seis adapters (com cache de hash), então o custo cresce com o número de Skills. A mitigação TOCTOU da P1.1 permanece, sem garantia de leitura por handle nativo.
- **Verificação:** 134 testes aprovados; lint e `git diff --check` sem erros; `scripts/discovery-runtime-check.js` aprovado (opt-in, alternância, foco, 444 px, sem erros de console). Medição no Electron real, `appData` e `USERPROFILE` isolados, 23 fontes, 6 arquivos alterados a cada 250 ms durante 60 s por fase: monitor desligado — CPU do processo principal 609 ms, média do app 0,10 %, working set médio 368 MiB, RSS principal máx. 108 MiB; monitor ligado (26 pastas observadas) — CPU principal 9,2 s (≈15 % de um núcleo sob escrita contínua), média do app 0,72 %, working set médio 376 MiB (máx. 381), RSS principal máx. 117 MiB, 20 modificações registradas após estabilizar e nenhum conteúdo no arquivo persistido.

## P1.3 — Discovery UI (`renderer/discovery.js`)

- **Cache:** `CACHE_VERSION = 2` e cada entrada grava o parser usado; cache de outra versão ou com parser diferente é descartado (regressão do parser OpenCode coberta em teste). Suba `CACHE_VERSION` ao mudar formato de entrada ou comportamento de parser.
- **Interface:** aba Descoberta com as seis ferramentas (também filtro), contagens reais por tipo, inventário em tabela com busca e filtros (ferramenta, tipo, escopo, projeto), detalhes (origem, caminho, versão, SHA-256, tamanho, duplicatas), projetos autorizados (diálogo nativo/remoção com confirmação), varredura manual, cancelamento e itens ignorados com motivo.
- **Segurança:** somente os canais `discovery-*` e `config` existentes; nenhum canal novo. Todo metadado é inserido com `textContent` (teste estático proíbe `innerHTML`/`eval`). A interface diz em destaque e em cada detalhe que encontrado não significa seguro nem aprovado; não há ações de executar, instalar ou aprovar. Conteúdo de arquivos e valores de MCP não chegam ao renderer.
- **Revisão:** revogar um projeto agora limpa o inventário visível; resultados de varreduras iniciadas antes de uma mudança nas autorizações são descartados. O painel de detalhes isola os controles atrás dele, fecha com Escape e restaura o foco à linha quando ela ainda existe (senão, à aba ativa).
- **Limitações:** não há canal de progresso, então o progresso é indeterminado. O inventário não persiste entre sessões (só o cache de hashes no processo principal).
- **Verificação:** app em execução com appData isolado: varredura real (25 arquivos, 27 linhas), renderer sem `require`/`process`, zero erros de console, detalhes por teclado, foco restaurado e janela de teste reduzida a 460 px (444 px de conteúdo), com todos os controles dentro da tela. O IPC chamou o seletor com `openDirectory` e um cancelamento simulado preservou a lista vazia; a janela nativa não pôde ser automatizada neste ambiente. Testes de regressão exercitam metadados hostis, revogação e resposta tardia de varredura. A verificação anterior via CDP cobriu cancelamento, cache, filtros, estado vazio e recusa de IPC fora do schema. `npm.cmd test`: 124 aprovados, 0 falhas; `npm.cmd run lint`: 27 arquivos; `git diff --check`: sem erros.

## P1.2 — adapters adicionais

- **Cursor:** `~/.cursor` e `<projeto>/.cursor`: `mcp.json`, regras `.mdc`, Skills, agentes e comandos. Referências: [configuração MCP](https://cursor.com/guides/coding-agent-mcp) e [pastas de customização](https://cursor.com/docs/cloud-agent/self-hosted/pool).
- **Gemini CLI:** `~/.gemini` e `<projeto>/.gemini`: `settings.json` (somente nomes de `mcpServers`), `GEMINI.md`, Skills, agentes `.md` e comandos `.toml`; `GEMINI.md` também na raiz do projeto. Referências: [configuração](https://google-gemini.github.io/gemini-cli/docs/get-started/configuration.html), [comandos](https://google-gemini.github.io/gemini-cli/docs/cli/custom-commands.html), [Skills](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/using-agent-skills.md) e [agentes](https://github.com/google-gemini/gemini-cli/blob/main/docs/core/subagents.md).
- **OpenCode:** `~/.config/opencode`, `<projeto>/opencode.json(c)` e `<projeto>/.opencode`: configuração, Skills, agentes e comandos. `opencode.json` válido expõe apenas nomes das chaves de `mcp` (formato oficial `"mcp": { "<nome>": {...} }`; a versão inicial lia `mcp.servers`, corrigido na revisão); `opencode.jsonc` é inventariado sem interpretar conteúdo. Referências: [configuração](https://opencode.ai/docs/config/), [Skills](https://opencode.ai/docs/skills/), [agentes](https://opencode.ai/docs/agents/) e [comandos](https://opencode.ai/docs/commands).
- **VS Code/Copilot:** `~/.copilot`: `mcp-config.json` e Skills; `<projeto>/.github`: instruções, agentes, prompts e Skills; `<projeto>/.vscode/mcp.json` (formato legado `servers`). Referências: [customizações](https://code.visualstudio.com/docs/agent-customization/overview), [Skills](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference) e [MCP](https://code.visualstudio.com/docs/agents/reference/mcp-configuration).
- **Lacuna Codex coberta:** Skills em `~/.agents/skills` e `<projeto>/.agents/skills`, conforme [referência do VS Code para o harness Codex](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference).
- Os novos adapters usam a mesma allowlist, autorização de projetos, leitura limitada, rejeição de links, cache, deduplicação, cancelamento e IPC da P1.1. Valores de configuração, comandos, argumentos e credenciais não entram no inventário nem no cache; não há execução, rede ou escrita pelo motor.
- **Helper nativo:** `inspect` trava a cadeia de diretórios e confere reparse points e identidade por handle, mas fecha os handles antes de retornar; não oferece leitura do arquivo. Chamá-lo antes do `fs.open` do Node não fecharia a janela TOCTOU. Nenhuma mudança no helper, manifesto ou binário foi feita. A mitigação atual da P1.1 permanece; garantia completa exigiria leitura por handle no mesmo processo nativo, com revisão do protocolo e do binário assinado.
- **Limitações:** locais alterados por variáveis de ambiente, perfis arbitrários do VS Code, fontes de Skills em diretórios customizados, Skills aninhadas além de um nível, configurações JSONC e pastas legadas singulares do OpenCode não são interpretados. O formato JSONC é listado e hasheado, sem extração de MCP, para evitar parser novo e interpretação insegura. Arquivos `.json` com comentários (comum em `.vscode/mcp.json`, `settings.json` do Gemini e `opencode.json`) são inventariados com motivo `invalid-json` e sem nomes MCP; nenhum valor sai. Comandos TOML aninhados do Gemini (`commands/<ns>/*.toml`) não são listados.
- **Verificação:** `npm.cmd test`: 120 aprovados, 0 falhas; `npm.cmd run lint`: sintaxe verificada em 25 arquivos JavaScript; `git diff --check`: sem erros. Testes P1.2 cobrem inventário e cache dos quatro adapters, nomes MCP sem valores secretos, arquivos de credenciais não abertos e junction de projeto recusada; revisão adicionou JSON com comentários sem vazamento, junction em `.github`, `.opencode`, `.gemini`, `.agents` e no ancestral `~/.config`, e filtro de ferramentas.

## P1.1 — Discovery Engine Core (`main/discovery.js`)

- **Adapters** declarativos por ferramenta (Claude Code, Codex), cada um com allowlist de arquivos e pastas relativos para escopo global (home) e por projeto. Nada fora da allowlist é listado ou aberto; não há varredura livre do disco.
  - Claude Code global: `~/.claude/{settings.json, CLAUDE.md, plugins/installed_plugins.json, skills/*/SKILL.md, agents/*.md, commands/*.md}` e `~/.claude.json` (só nomes de `mcpServers`). Projeto: `CLAUDE.md`, `.mcp.json`, `.claude/{settings.json, settings.local.json, skills, agents, commands}`.
  - Codex global: `~/.codex/{config.toml (só nomes de [mcp_servers.*]), AGENTS.md, version.json, skills/*, skills/.system/*, prompts/*.md}`. Projeto: `AGENTS.md`, `.codex/{config.toml, skills}`.
- **Inventário normalizado**: `{ id, tool, type (tool|skill|agent|command|mcp|plugin|config), scope (global|project), project, name, path, version, sha256, size, duplicateOf? }` + `skipped: [{ path, reason }]` + `stats`.
- **Segurança**: somente leitura (`open(…, 'r')`, sem escrita/rename/exclusão no módulo — verificado por teste); não executa comandos, Skills nem MCPs; sem rede, sem `process.env`, sem Electron no módulo. Arquivos de credenciais (`.credentials.json`, `auth.json`) não estão na allowlist e o teste confirma que nunca são abertos. Conteúdo nunca é devolvido: só nome/versão do frontmatter, nomes de servidores MCP e nome/versão de plugins; valores de `env`, tokens e argumentos ficam fora do resultado e do cache.
- **Links**: symlink/junction/hardlink é registrado em `skipped` e não seguido; diretórios intermediários da allowlist também exigem `realpath` igual ao caminho. A base de cada alvo e cada projeto exige `realpath` igual ao caminho. Leitura confere `ino`/tamanho/links entre `lstat` e o handle aberto. **Risco residual**: sem handle nativo, troca de caminho entre validação e abertura no Windows fica mitigada, não eliminada.
- **Projetos** só entram por diálogo nativo (`discovery-project-add`) e são validados (absoluto, diretório real, nunca raiz de unidade nem a home); o renderer não envia caminhos para varrer. Limite de 50.
- **Limites**: 2000 arquivos lidos, 64 MB no total, 8 MB por arquivo, 500 entradas por pasta, 10000 itens no inventário, 15 s por varredura (timeout cancela). A leitura por handle usa o tamanho validado. Cancelamento via `discovery-cancel`; varredura concorrente é recusada; resultado parcial não grava cache.
- **Deduplicação**: por caminho (raízes sobrepostas contam uma vez) e por conteúdo (mesmo tipo, nome e SHA-256 em outro local recebe `duplicateOf`).
- **Cache** local em `<userData>/descoberta-cache.json`: hash e metadados por caminho, reutilizados quando tamanho, `mtime`, `ctime` e `ino` coincidem; entradas malformadas são ignoradas.
- **IPC**: `discovery-scan` (objeto estrito `{ tools, scopes }` com enums), `discovery-cancel`, `discovery-project-add`, `discovery-project-remove`; nenhum exige rede. Sem mudança na interface.
- **Limitações**: variáveis como `CLAUDE_CONFIG_DIR`/`CODEX_HOME` não são lidas (só locais padrão); MCPs por projeto guardados em `~/.claude.json` (`projects[…]`) e Skills internas de plugins não são inventariados (fase 5); versão só quando declarada no frontmatter ou no manifesto de plugins.
- Instalação, importação, atualização e restauração de Skills continuam bloqueadas; a descoberta não altera esse estado.
- Verificação P1.1: regressões para junction intermediária, hardlink criado durante a leitura, crescimento de arquivo, invalidação do cache com `mtime` restaurado, limite de itens e cancelamento durante leitura. `npm.cmd test`: 117 aprovados, 0 falhas; `npm.cmd run lint`: sintaxe verificada em 25 arquivos JavaScript.

## P0.1 — estabilização antes do Discovery Engine

- A interface informa antes da ação que importação, instalação, atualização e restauração de Skills estão bloqueadas sem scanner aprovado. Os controles correspondentes ficam indisponíveis; criação local e gerenciamento de modos permanecem disponíveis.
- A aplicação de perfis prepara backups de todos os arquivos afetados antes da primeira mudança, registra um journal sincronizado e restaura os originais se uma etapa falhar. Um journal pendente é recuperado na abertura; backup inválido, estado ambíguo ou conteúdo alterado externamente bloqueia a recuperação e preserva o journal para análise manual. A escrita por caminho mantém o risco residual aceito para `mode()`.
- Registros novos de `origens-skills.json` usam `hashVersion: 2` (inventário delimitado por caminho, tamanho e conteúdo). Registros sem versão são identificados como versão 1 em memória; **nenhuma linha de base antiga é recalculada automaticamente**. Antes de reativar atualizações, comparar com a referência de origem confiável e migrar com backup, sem tomar o conteúdo local atual como baseline.
- A P0 e a P0.1 fecham a base de segurança **para desenvolvimento**. Prontidão para distribuição continua bloqueada até certificado Authenticode válido e verificação do aplicativo, helper e instalador assinados.
- Verificação P0.1: `npm test` — 103 aprovados, 0 falhas; `npm run lint` — 24 arquivos JavaScript; `npm audit` — 7 achados (1 alto em `tar`, 6 moderados na cadeia `minimatch`/`electron-builder`), todos na árvore de build. Nenhuma dependência foi instalada ou alterada.

Atualizado em 2026-12-03. **Status: P0 fechada para desenvolvimento, com riscos aceitos registrados** (seção "Riscos residuais aceitos"). Commit local na branch `p0-electron-45`, sem push. **Releases públicas continuam bloqueadas até haver certificado Authenticode válido.** Ver "Status final" no fim deste documento.

Instalação via `npx` e atualização via `git clone` foram removidas do código de produção. Instalação e atualização de Skills continuam bloqueadas. Importação e restauração exigem veredito `approved` de um scanner. Como não há scanner aprovado (o adaptador padrão responde `inconclusive`), as duas operações ficam bloqueadas na prática. A rede começa desligada e exige opt-in.

**Sem assinatura digital por enquanto:** releases públicas estão bloqueadas até haver certificado Authenticode válido. Builds locais são sem assinatura e não devem ser distribuídos (ver seção 7).

**Fechamento:** item 8 da auditoria aplicado (removidos o `catalogo.json` da raiz, idêntico a `dados/catalogo.json`, a pasta `legado/` e a referência no `LEIAME.md`; grep confirmou que nada mais os referenciava). Corrigido o falso positivo do `verify-package.js`: os marcadores de teste (`hold`, `testOps`) só contam como palavra inteira, então literais como `threshold` não reprovam o pacote; o literal isolado `hold` continua reprovando (teste novo, que falhava sem a correção). 99 testes.

**Correções da auditoria (itens 1, 2, 3, 6 e 7):**
- **Monitor** (`main/monitor.js`): a checagem periódica não lança mais exceção quando a pasta de skills não existe (antes virava exceção não tratada no processo principal a cada 15 s).
- **Backups** (`main/store.js`): backup só para dados do usuário (anotações, categorias, perfis e remoção de entrada do catálogo). `log()`, `estado.json` e o salvamento automático do catálogo em `scan()` não geram mais backup. Antes, cada troca de modo gerava 2 backups, e com a quota cheia o `scan()` inteiro falhava e a lista de skills sumia.
- **Hash do inventário** (`main/security.js`, `ArtifactInventory`): cada arquivo entra no hash como `caminho relativo \0 tamanho \0 conteúdo`. Antes, caminho e conteúdo eram concatenados sem separador, e `{x:"yz"}` e `{xy:"z"}` tinham o mesmo hash. **Os hashes gravados mudam:** os valores `sha256`/`baseline` já gravados em `origens-skills.json` deixam de bater com o cálculo novo. Isso não tem efeito hoje, porque **a atualização de skills está suspensa** (`SkillUpdates.check/update` sempre recusam). Quando ela for reativada, as linhas de base precisam ser recalculadas. Vereditos e transações recalculam os dois lados com a mesma função, então não são afetados.
- **Removidos:** `IntegrityManager` e `DiscoveryEngine` (sem uso) e a validação de nome duplicada em `Store.folder()` (redundante com `validName()`, verificado).
- 3 testes novos, cada um falhando sem a sua correção e passando com ela (98 testes no total).

**Evidência da etapa B (Electron 45, branch local `p0-electron-45`):** `electron` 39.8.10 → **45.6.0**; `electron-builder` mantido em 26.18.1 (sem restrição de versão do Electron). `node --test` com 95 testes, 95 aprovados, 0 falhas e 0 ignorados; `node scripts/lint.js` verificou 24 arquivos; `npm audit` foi de 9 para 7 achados (6 moderados, 1 alto). Build de verificação sem assinatura, fora de `dist/` (idêntico, 100 arquivos): wire `010011011`, `verify-package.js` aprovado, helper empacotado recusando `hold` e verificador reprovando o helper de teste. Teste via `file://` aprovado, com `%APPDATA%\Maestro` intacto (seção 7).

**Evidência da etapa A (`hold` fora da produção e riscos aceitos):** `node --test` com 95 testes, 95 aprovados, 0 falhas e 0 ignorados; `node scripts/lint.js` verificou 23 arquivos; `npm audit` sem mudança (9 achados: 6 moderados, 3 altos); `package.json` e `package-lock.json` não foram alterados nesta etapa (`8dff4e6a…67fc`). Helper de produção recompilado sem operações de teste: `adcb61e9…4814`. Build de verificação sem assinatura, fora de `dist/` (que ficou idêntico, 102 arquivos): wire `01001101`, `verify-package.js` aprovado, helper empacotado com o hash de produção respondendo `unknown-operation` a `hold`.

**Evidência da etapa de atualização das ferramentas de build:** `node --test` com 93 testes, 93 aprovados, 0 falhas e 0 ignorados, em três execuções seguidas; `node scripts/lint.js` verificou 23 arquivos; `npm audit` foi de 10 para 9 achados (detalhes abaixo). O build de verificação com `electron-builder` 26.18.1 manteve o wire `01001101`.

**Evidência da etapa da quarentena e build:** `node --test` com 93 testes, 93 aprovados, 0 falhas e 0 ignorados; `node scripts/lint.js` verificou 23 arquivos; helper atualizado (`c088d3e5…72aff`); `package-lock.json` inalterado (`ce3d568a…`). Ambiente: Windows 11, Node v26.13.1.

**Evidência da etapa anterior (helper nativo):** 88 testes aprovados; cinco correções passaram por red-green (revertidas, o teste falhou; restauradas com hash idêntico, voltou a passar).

## 1. Helper nativo do Windows (decisão: opção A)

Implementado em `native/maestro-fs-helper.cs`, `scripts/build-helper.js` e `main/win-fs.js`. Testes em `test/win-fs-helper.test.js`.

**Como funciona:**
- Programa em C# compilado pelo `csc.exe` do .NET Framework 4 que vem com o Windows. Nenhuma dependência foi instalada. Não há PowerShell nem compilação em tempo de execução.
- Operações: `inspect`, `move`, `delete` e `version`. Todas abrem objetos com `FILE_FLAG_OPEN_REPARSE_POINT`, ou seja, **nunca seguem reparse points**.
- Cada componente do caminho, a partir da raiz autorizada, é aberto e conferido pelo handle: precisa ser diretório real, não reparse point, e o caminho final precisa bater com `GetFinalPathNameByHandle`. Os handles ficam abertos sem `FILE_SHARE_DELETE` durante toda a operação.
- **Evidência:** enquanto o helper mantém a cadeia aberta, renomear um ancestral falha (`EPERM`) e renomear o diretório travado também (`EBUSY`). Depois de liberar, a operação volta a ser possível.
- `move` faz rename pelo handle (`SetFileInformationByHandle(FileRenameInfo)`, sem substituir destino existente) e confere FileId e volume depois. `delete` remove links como links, sem tocar o alvo, e exclui por disposição no handle.
- Recusa: origem que é reparse point, hardlink, destino existente, caminho fora da raiz, UNC, prefixo `\\?\`, ADS, `..`, componentes terminados em ponto ou espaço, curingas, caminho não canônico (inclusive aliases 8.3, pela comparação com o caminho final) e operação desconhecida.

**Integridade:**
- O caminho absoluto do executável é fixo.
- O SHA-256 está fixado em `native/fs-helper.json`. No app empacotado, esse manifesto fica dentro do ASAR, protegido pela integridade do ASAR, e o executável fica em `app.asar.unpacked`.
- O hash é conferido antes de **cada** execução. O processo roda com `shell:false` e ambiente mínimo (`SystemRoot` e `WINDIR`). Os argumentos são validados no Node antes de executar e de novo no helper.
- Helper ausente, adulterado, com manifesto inválido ou versão incompatível bloqueia todas as mutações no Windows (testado).
- **Operação de teste `hold` fora da produção (etapa A):** `hold` só é compilada com `/define:MAESTRO_TEST_OPS`. O binário de produção (`native/bin`, o único empacotado) não a contém e responde `unknown-operation`. O build de teste é gerado por `buildTestHelper()` numa pasta temporária do próprio teste; gravar dentro de `native/` é recusado, e ele nunca é fixado no manifesto. O build de teste se identifica com `"testOps":true` na resposta de `version`.
- `verify-package.js` (chamado também por `build-signed.js`) reprova o pacote se o helper empacotado contiver os literais de teste `hold` ou `testOps` (checagem estática dos bytes, sem executar), mesmo com hash coerente com o manifesto. Testes: `test/win-fs-helper.test.js` (produção recusa `hold`; o build de teste aceita; `native/` é recusado como destino) e `test/package-verification.test.js` (helper de produção real passa; build de teste real é reprovado; `build.files` só leva de `native/` o manifesto e o binário de produção). No build de verificação real, trocar o helper pelo build de teste fez o pacote ser reprovado.

**Onde é usado:** promoção e recuperação de transações, `remove` (mover para `_removidas`), `mode` (renomear `SKILL.md` ⇄ `.disabled`) e a exclusão confirmada de retenção. Em POSIX, essas operações usam `fs` do Node com checagens por `lstat`, sem garantia por handle.

**O que continua sem garantia no Windows:**
- **Leituras e escritas por caminho** (a escrita de `mode()` é risco residual aceito; ver "Riscos residuais aceitos"): inventário e hash (leitura), escrita do YAML em `mode()`, cópia para a quarentena, journal e lock da transação, e arquivos de dados em `dataDir`. Um processo com os mesmos privilégios do usuário ainda pode explorar TOCTOU nesses pontos. Isso é mitigado por verificação de hash depois da cópia e da promoção, mas **não eliminado**.
- **Janela entre hash e execução do helper** (risco residual aceito; ver "Riscos residuais aceitos"): um processo do mesmo usuário com escrita na pasta de instalação (instalação por usuário) pode trocar o executável entre a conferência e a execução. O mesmo vale para o próprio `Maestro.exe`.
- Não há `fsync` de diretório pelo Node; a durabilidade do rename do journal depende do NTFS.
- Volumes montados em pasta e unidades `subst` são recusados, porque o caminho final diverge. É falha fechada, não bypass.
- Nenhum Job Object foi implementado. O executor continua recusando execução no Windows.

## 2. Transações

`ArtifactTransaction` em `main/security.js`; testes em `test/transaction.test.js`, agora rodando com o **helper real** no Windows.
- Fases `prepared → validated → old-moved → promoted → verified`, journal com `fsync` e checksum, rollback idempotente, versão anterior retida em `quarantine/rollback/`. Testadas falha em processo e interrupção real do processo (`process.exit`) em cada fase.
- **Corrigido:** a importação não chama mais `recover()`. A recuperação roda uma vez, na inicialização (`store.recoverTransactions()`).
- **Corrigido:** o lock registra PID e token. `recover()` recusa quando o lock pertence a uma promoção ativa neste processo ou a outro processo vivo. Importação e restauração recusam quando há transação pendente ou em andamento.
- Sem operações de arquivo verificadas (helper ausente ou adulterado), promoção e recuperação ficam bloqueadas no Windows (testado).

## 3. IPC

- 40 canais, cada um com schema estrito (aridade, tipos, objetos com chaves exatas, limites, padrões, enumerações) e permissão `networkConsent` nos canais de rede. Canal sem schema é recusado. Sandbox, `contextIsolation`, `nodeIntegration: false` e CSP verificados por teste.
- **Corrigido:** rejeições de origem, schema ou permissão retornam antes de gravar em disco: não registram erro e não criam backup. Só entram na auditoria, limitadas a 10 por minuto, mais um resumo. Erros de operações válidas usam `recordError` **sem backup**, então chamadas inválidas não consomem quota.
- Novo canal `retention-review`, sem argumentos. Os candidatos são calculados no processo principal e a exclusão só ocorre após confirmação em diálogo nativo do sistema.

## 4. Processos

- Contenção de descendentes obrigatória: grupo de processos no POSIX. No Windows, o executor é recusado antes de criar processo.
- **Corrigido:** o provedor de contenção só pode pedir `detached` booleano. `shell`, `env`, `cwd` e `stdio` não podem ser sobrescritos, e opções desconhecidas são recusadas.

## 5. Recursos e retenção

- Backups: quota por operação (100 MiB), quantidade (1000) e global em bytes (1 GiB).
- **Corrigido:** quota da quarentena, incluindo cópias de rollback (512 MiB e 200 artefatos). Ao atingir, a operação é recusada e nada é apagado.
- **Política aprovada:** manter os 20 backups mais recentes por skill (cópias de rollback incluídas) e os registros de auditoria dos últimos 30 dias. A prévia só lista. Exclusão só pelo botão "Revisar backups antigos" e após confirmação no diálogo nativo. Na exclusão, os candidatos são recalculados e só o que continua fora da política é excluído, via helper.
- Itens sem metadados confiáveis ou que sejam links nunca são candidatos. Os 84 backups existentes **não foram tocados**; nenhuma exclusão foi executada nesta etapa.
- `AuditLogger` agora é usado: grava decisões de importação e restauração, recuperação, exclusões de retenção e rejeições de IPC, em gravações serializadas.

**Quarentena: política de limpeza (implementada nesta etapa).** Testes em `test/quarantine-retention.test.js`.
- Toda importação ou restauração recusada depois da cópia, inclusive por falha da própria cópia, deixa o artefato marcado com `status.json` (`refused`, operação, skill, motivo e data). Nada é apagado.
- Pastas vazias deixadas por promoções concluídas não ocupam espaço e não contam na quota de quantidade.
- **Botão "Revisar backups antigos":** mantém os **20 artefatos recusados mais recentes**. São candidatos os recusados mais antigos, os artefatos sem status (existentes antes desta política, ordenados por data) e as pastas vazias concluídas.
- **Quota cheia durante importação ou restauração:** o erro tem código `QUARANTINE_QUOTA`. O processo principal abre o mesmo diálogo nativo, oferecendo todos os recusados e concluídos. Só com "Excluir" confirmado ele exclui e repete a operação uma vez. Se você cancelar, nada muda e a operação falha como antes.
- **Nunca são candidatos:** o artefato em análise neste processo; o artefato referenciado por transação pendente; e, enquanto houver journal ilegível ou lock sem journal, nenhum artefato da quarentena.
- **Teste de 200 tentativas recusadas:**
  - as 200 ficam marcadas e nenhuma é apagada;
  - a 201ª recebe `QUARANTINE_QUOTA`;
  - a prévia lista 180 candidatos e preserva os 20 mais recentes;
  - sem confirmação, nada muda;
  - com confirmação, 180 são excluídos via helper e a importação aprovada conclui.
- Os artefatos existentes não foram tocados.

## 6. Scanner e política

- Estados `pending`, `approved`, `rejected`, `inconclusive`. Ausência, exceção, timeout ou resposta inválida nunca aprovam, e o veredito precisa estar vinculado ao SHA-256 do inventário.
- **Corrigido:** no timeout, o scanner recebe `AbortSignal` abortado. Qualquer resposta depois disso é `inconclusive`.
- **Corrigido:** restaurar backup monta o candidato completo na quarentena, passa pelo scanner e só então promove por transação. Sem aprovação, a pasta ativa não muda. Isso vale para restaurar pasta removida e para desfazer mudanças de modo; o botão "DESFAZER" fica indisponível até existir scanner aprovado.
- **Corrigido:** `index.js` chamava `remember()` sem `await`; agora a rejeição é tratada e registrada.

## 7. Electron (Fuses, ASAR, Authenticode)

- **Electron 45.6.0** (etapa B). Fuses finais no binário empacotado, wire `010011011`:

  | Índice | Fuse | Valor | Conferido por `verify-package.js` |
  |---|---|---|---|
  | 0 | `RunAsNode` | 0 | sim |
  | 1 | `EnableCookieEncryption` | 1 | sim |
  | 2 | `EnableNodeOptionsEnvironmentVariable` | 0 | sim |
  | 3 | `EnableNodeCliInspectArguments` | 0 | sim |
  | 4 | `EnableEmbeddedAsarIntegrityValidation` | 1 | sim |
  | 5 | `OnlyLoadAppFromAsar` | 1 | sim |
  | 6 | `LoadBrowserProcessSpecificV8Snapshot` | 0 (padrão) | não |
  | 7 | `GrantFileProtocolExtraPrivileges` | 1 (padrão, mantido por decisão) | não |
  | 8 | `WasmTrapHandlers` (novo depois da 39) | 1 (padrão, mantido por decisão) | **sim (etapa B)** |

  Os padrões dos fuses exigidos não mudaram com o upgrade; nada precisou ser reaplicado. O `@electron/fuses` 1.8.0 (não atualizado, por decisão) não conhece o índice 8: o build não o altera, e o `verify-package.js` o confere explicitamente.
- **Teste via `file://` (etapa B):** `node scripts/file-protocol-check.js <win-unpacked>`.
  - O harness roda o Electron 45.6.0 de `node_modules`. Ele chama `app.setPath('appData', pastaTemporária)` **antes** de carregar o `main/index.js` de dentro do `app.asar` empacotado. Nenhum código de produção foi alterado.
  - Motivo: no Windows, o Electron resolve `appData` pela pasta conhecida do sistema e **ignora a variável `APPDATA`** (verificado); trocar `USERPROFILE` faz o Electron encerrar na inicialização. O harness também cria na pasta temporária um `configuracoes.json` com uma pasta de skills sintética, para não ler `~/.claude/skills`.
  - **Resultado:** a página carregou de `file:///…/app.asar/renderer/index.html`; `window.maestro` foi exposto pelo preload; o título "Suas skills" apareceu e a lista foi renderizada pelo IPC (a skill sintética mais 4 entradas do catálogo embutido, marcadas "Não encontrada"); **0 mensagens de console**; nenhum `preload-error`, `did-fail-load` ou `render-process-gone`.
  - Os dados foram gravados só na pasta temporária. O snapshot de `%APPDATA%\Maestro` (caminho, tamanho e data) e a lista de pastas em `%APPDATA%` ficaram idênticos. O script recusa rodar com o Maestro aberto.
  - **Limite:** o harness não executa o `Maestro.exe`. Os fuses e a integridade do ASAR são conferidos no binário pelo `verify-package.js`, e não em execução. Pelo mesmo motivo, `app.isPackaged` é falso e a versão mostrada no rodapé é a do Electron.
- **Build de verificação sem assinatura (etapa B)**, fora de `dist/`: wire `010011011`, ASAR com as mesmas 17 bibliotecas, helper com o hash de produção (`adcb61e9…4814`) respondendo `unknown-operation` a `hold`; com o helper de teste no lugar, o pacote é reprovado. `dist/` ficou idêntico.
- **Etapas anteriores:** build de verificação sem assinatura, no scratchpad e fora de `dist/`: wire `01001101` (Electron 39); o helper fica em `app.asar.unpacked` com hash igual ao manifesto; exigindo assinatura, app e helper são reprovados (`NotSigned`). O snapshot do repositório (incluindo `dist/`) ficou idêntico. O app não foi executado.
- `build-signed.js` verifica, depois do build, fuses, ASAR, helper (hash e ausência de operações de teste) e assinatura do app, do helper e do instalador.

**Política de assinatura e distribuição (decisão de 2026-12-03: sem assinatura digital por enquanto):**
- **Releases públicas permanecem bloqueadas até haver certificado Authenticode válido**, com evidência de assinatura `Valid` no app, no helper e no instalador. O bloqueio é técnico: `npm run dist` começa por `require-signing.js`, que recusa sem certificado e publicador; `build.win.forceCodeSigning` é `true`; e `build-signed.js` reprova qualquer artefato sem assinatura `Valid`.
- **Builds locais são sem assinatura e não devem ser distribuídos.** Servem só para verificação (fuses, ASAR, helper), são gerados fora de `dist/` e não são publicados nem anexados a releases. Sem assinatura, quem recebe não consegue verificar a origem do binário, e o SmartScreen e o `electron-updater` não têm como validar o publicador.
- Nenhum release, publicação ou push foi feito nesta fase.

## Fase de upgrade do Electron (etapa B: feita na branch local `p0-electron-45`)

**Concluída na branch local.** `electron` 39.8.10 → 45.6.0 (`latest` do npm). No `package.json`, só a linha do `electron` mudou. O lockfile mudou apenas na árvore do Electron: `@electron/get` 2.0.3 → 5.1.0, `@types/node` 22 → 24, `undici-types`, `@electron-internal/extract-zip` no lugar do `extract-zip`, e reorganização do `semver` (o `semver` empacotado continua 7.7.4). O Electron 45 não tem mais `postinstall`: o binário foi baixado por `node_modules/electron/install.js`, com o SHA-256 conferido contra o `checksums.json` do próprio pacote (checksums remotos desligados). Escopo original, mantido para referência:
1. **Upgrade para a linha 45** do Electron. Muda o lockfile e também resolve o `extract-zip`. Requer revisar breaking changes das versões 40 a 45.
2. **Teste de carregamento via `file://`:** confirmar que a interface carrega e opera com `loadFile`, sandbox, `contextIsolation` e a CSP atual. Reavaliar ali `GrantFileProtocolExtraPrivileges`, que hoje está ligado.
3. **Verificação de Fuses:** build de verificação fora de `dist/` e `verify-package.js` exigindo o wire atual (`RunAsNode=0`, `EnableCookieEncryption=1`, `NODE_OPTIONS=0`, `inspect=0`, integridade de ASAR = 1, ASAR-only = 1), com o helper empacotado e o hash conferido.
4. Rodar a suíte completa, o lint, o `npm audit` antes e depois, e a `spec-security-review`.

## Riscos residuais aceitos (decisão de 2026-12-03)

Resumo dos riscos aceitos no fechamento da P0:

| # | Risco | Origem | Por que é aceito |
|---|---|---|---|
| a | Intervalo entre a checagem do hash do helper e a execução | Etapa A | Exige processo do mesmo usuário com escrita na pasta de instalação, que já pode trocar o próprio `Maestro.exe` (detalhes abaixo) |
| b | `mode()` grava o `SKILL.md` pelo caminho | Etapa A | Nome fixo, conteúdo da própria skill, backup antes; exige escrita na pasta de skills (detalhes abaixo) |
| c | Binário nativo pré-compilado do `@electron-internal/extract-zip` (`.node` para 9 plataformas, não auditável pelo fonte) | Revisão da etapa B | Pacote oficial do projeto Electron, do registro npm com integridade sha512, sem script de instalação; só extrai o zip do Electron em desenvolvimento, não entra no app |
| d | Download do Electron na primeira execução, quando `node_modules/electron/dist` está ausente (por exemplo, depois de `npm ci`) | Revisão da etapa B | Só em desenvolvimento; o zip é conferido contra o `checksums.json` do pacote (a menos que `electron_use_remote_checksums` esteja definida) |
| e | O teste via `file://` não vigia `%LOCALAPPDATA%` (só `%APPDATA%\Maestro` e a lista de pastas de `%APPDATA%`) | Revisão da etapa B | O app grava os dados em `userData`, isolado pelo harness; o teste é de carregamento, não de auditoria completa do sistema de arquivos |
| f | `tar` (alto) e cadeia `minimatch` (6 moderados) no `npm audit` | Ferramentas de build | Só no build, nenhum no ASAR entregue; `tar` fica fora do caminho executado (`npmRebuild: false`); corrigir `minimatch` exigiria downgrade major do `electron-builder` |

Os dois pontos abaixo (a e b) foram aceitos como risco residual. O código deles **não foi alterado** nesta etapa. Nos dois casos, explorar a falha exige um processo rodando **como o mesmo usuário** e com escrita no local afetado. Esse processo já consegue causar o mesmo dano diretamente, sem passar pelo Maestro: nenhuma fronteira de privilégio é cruzada.

**(a) Janela entre a checagem do hash do helper e a execução** (`main/win-fs.js`: confere o SHA-256 e depois chama `spawnSync` pelo caminho).
- **Cenário:** um processo do mesmo usuário troca `maestro-fs-helper.exe` entre a conferência e a execução.
- **Por que é aceito:** para trocar o executável, é preciso ter escrita na pasta de instalação. O instalador atual é por usuário (`nsis.perMachine: false`, em `%LOCALAPPDATA%\Programs` por padrão), então essa pasta é gravável pelo próprio usuário. Mas quem tem essa escrita também pode trocar o próprio `Maestro.exe` ou os demais binários do app, então o hash do helper não é a última linha de defesa. A checagem continua útil contra adulteração persistente, corrupção e troca fora da janela: helper adulterado bloqueia as mutações (testado).
- **Fechar a janela exigiria** executar a partir de um handle travado contra escrita, o que muda o modelo de execução. Fica para quando houver certificado: a assinatura Authenticode do helper permite que o Windows valide o binário no carregamento.

**(b) Gravação de `mode()` pelo caminho do `SKILL.md`** (`main/store.js`: `fs.writeFileSync(active, …)`).
- **Cenário:** entre a resolução da pasta da skill e a gravação, um processo do mesmo usuário troca a pasta (ou um ancestral) por junction ou link. A gravação seguiria o link.
- **Por que é aceito:** o nome do arquivo é fixo (`SKILL.md`), e o conteúdo gravado é o da própria skill, com apenas a linha `disable-model-invocation` adicionada ou removida e o YAML validado antes. O atacante não controla o conteúdo nem pode escolher o nome do arquivo, e para montar a troca ele já precisa de escrita na pasta de skills do usuário, onde pode editar qualquer `SKILL.md` diretamente. Antes da gravação é feito backup do arquivo original. O rename `SKILL.md ⇄ .disabled` continua passando pelo helper, que não segue reparse points.
- **Fechar o ponto exigiria** uma operação de escrita no helper (gravar pelo handle da cadeia travada). Ela não faz parte desta etapa.

Os dois pontos voltam a ser avaliados se o Maestro passar a rodar com privilégio diferente do usuário, ou se as pastas de skills ou de instalação puderem ser graváveis por outros usuários.

## Asserções alteradas e aceitas (decisão de 2026-12-03)

As quatro mudanças abaixo foram aceitas. Nenhuma outra asserção deve ser alterada sem nova decisão.

| # | Teste | Antes | Agora | Motivo |
|---|---|---|---|---|
| 1 | `test/store.test.js:21-24` (desfazer mudança de modo) | restaurava sem análise e conferia o conteúdo original | sem scanner aprovado, é recusado e o arquivo continua alterado; com veredito aprovado, volta ao original | decisão: restaurar backup passa pelo scanner antes de reativar |
| 2 | `test/store.test.js:35-38` (restaurar pasta removida) | restaurava sem análise e conferia que o `SKILL.md` voltou | sem scanner, é recusado e a pasta não volta; com veredito aprovado, o `SKILL.md` volta | mesma decisão |
| 3 | `test/scanner-policy.test.js:48-64` (importação com scanner aprovado) | no Windows, exigia recusa por falta de handle nativo | sem helper, recusa (linha 60); com helper verificado, importa e confere o conteúdo (linhas 63-64) | decisão: helper nativo (opção A) habilita mutações verificadas no Windows |
| 4 | `test/transaction.test.js:33-42` (bloqueio no Windows) | o padrão no Windows bloqueava | bloqueia quando o helper está ausente ou não verificado (linhas 35 e 39-41) | mesma decisão: o padrão no Windows passa a ser o helper |

**Ajuste posterior que não altera asserções:** o teste "timeout, cancelamento e saída normal encerram a árvore inteira" (`test/executor-containment.test.js`) falhou uma vez sob carga. A causa era uma corrida no próprio teste: um timer fixo de 10 ms disparava o cancelamento antes do spawn, enquanto o executor ainda calculava o SHA-256. O executor se comportou corretamente (cancelou sem criar processo), e isso foi reproduzido de forma determinística. O cancelamento agora é disparado logo depois do spawn simulado. Todas as asserções foram mantidas e o caso "cancelamento antes do spawn" ganhou um teste próprio (3 asserções novas). Verificado com 20 execuções isoladas e 3 suítes completas, sem falhas.

**Etapa B (sem redução de asserções):** em `test/package-verification.test.js`, o wire padrão dos pacotes sintéticos passou de `01001100` para o wire real do Electron 45, `010011011`. O teste de fuses inseguros agora também cobra `WasmTrapHandlers`, e há uma asserção nova: o índice 8 desligado reprova o pacote.

**Etapa A (sem alteração de asserções):** o teste "cadeia travada: ancestrais não podem ser renomeados enquanto o helper opera" dependia de `hold` no binário de produção. Ele mantém **todas** as asserções e agora roda sobre o build de teste do helper, compilado pelo próprio teste numa pasta temporária. Foram adicionados dois testes: produção recusa `hold` e o build de teste não pode ir para `native/` (`test/win-fs-helper.test.js`); um pacote com o build de teste é reprovado e um com o binário de produção passa (`test/package-verification.test.js`). Total: 93 → 95 testes.

## Vulnerabilidades do `npm audit` (2026-12-03)

Classificação feita sobre o **ASAR real** do build de verificação. O ASAR entregue contém só: `argparse`, `builder-util-runtime`, `debug`, `electron-updater`, `fs-extra`, `graceful-fs`, `js-yaml`, `jsonfile`, `lazy-val`, `lodash.escaperegexp`, `lodash.isequal`, `ms`, `sax`, `semver`, `tiny-typed-emitter`, `universalify` e `yaml`. Nenhum deles tem achado.

| Severidade | Pacote | Entregue? | Origem | Correção possível |
|---|---|---|---|---|
| ~~Alta~~ | `electron@39.8.10` (12 advisories) | **Sim**: runtime embutido no `Maestro.exe` | direta | **corrigido na etapa B: 45.6.0** |
| ~~Crítica~~ | `cross-spawn@7.0.6` (injeção ao executar `.cmd`/`.bat` no Windows) | Não, só build | `electron-builder` → `builder-util` | **corrigido: 7.1.2** |
| Alta | `tar@7.5.24` (antes 7.5.23) | Não, só build | `electron-builder` → `@electron/rebuild` → `node-gyp` | atualizado para 7.5.24; continua alto (a maioria dos advisories exige `tar` 8, fora da faixa). Fora do caminho executado (`npmRebuild: false`) |
| ~~Alta~~ | `extract-zip@2.0.1` (travessia por symlink) | Não, só na instalação do Electron | `electron` (postinstall) | **saiu na etapa B** (substituído por `@electron-internal/extract-zip`) |
| Moderada | `minimatch@3.1.5, 5.1.9, 9.0.9, 10.2.6` | Não, só build | `electron-builder` / `@electron/asar` | só com `electron-builder@25.1.0` (downgrade major) |
| Moderada | `electron-builder@26.18.1`, `app-builder-lib`, `dmg-builder`, `electron-builder-squirrel-windows`, `@electron/universal` | Não, só build | cadeia de `minimatch` | só com `electron-builder@25.1.0` (downgrade major) |

**Corrigido sem mudar versões** (lockfile intacto):
- `build.npmRebuild: false`. O app não tem módulo nativo em produção (`electron-updater` e `yaml`), então `@electron/rebuild`, `node-gyp` e `tar` saem do caminho executado no build.
- `require-signing.js` valida `MAESTRO_PUBLISHER_NAME`: só letras, números, espaço e `. , ' ( ) -`, entre 2 e 128 caracteres. Isso bloqueia metacaracteres do `cmd` (defesa em profundidade para o `cross-spawn`). No build, o `electron-builder` chama `npm` (um `.cmd`) apenas com argumentos internos fixos; nenhuma entrada não confiável chega ao `cross-spawn` (verificado no código).
- `extract-zip` só roda na instalação do Electron, sobre o zip oficial cuja soma SHA-256 é conferida pelo `@electron/get`. Risco residual se as dependências forem reinstaladas.

**Aplicado com aprovação (2026-12-03): `npm audit fix --ignore-scripts`, sem `--force`.** O lockfile mudou exatamente na lista aprovada (13 alterações, nenhuma fora dela):
- `tar` 7.5.23 → 7.5.24;
- `cross-spawn` 7.0.6 → 7.1.2;
- `electron-builder`, `app-builder-lib`, `dmg-builder`, `electron-builder-squirrel-windows` e `electron-publish` 26.18.0 → 26.18.1;
- `builder-util` 26.16.0 → 26.18.1;
- `brace-expansion` 5.0.13 → 5.1.2;
- mais 4 cópias aninhadas de `builder-util-runtime@9.7.1`.

O que ficou intacto e o que foi verificado:
- `package.json` e Electron (39.8.10) intactos.
- O `builder-util-runtime` que vai no app continua em 9.7.0.
- Todos os pacotes alterados vêm de `registry.npmjs.org`, com integridade sha512, são `dev` e **não têm script de instalação**. Nenhum script de instalação rodou (`--ignore-scripts`).
- **Build de verificação** com `electron-builder` 26.18.1, fora de `dist/`: wire `01001101`, ASAR com as mesmas 17 bibliotecas, helper com hash conferido, repositório e `dist/` inalterados.

**`npm audit` antes e depois:**

| | Crítica | Alta | Moderada | Total |
|---|---|---|---|---|
| Antes | 1 | 3 | 6 | 10 |
| Depois | 0 | 3 | 6 | 9 |

**Etapa B (upgrade do Electron):**

| | Crítica | Alta | Moderada | Total |
|---|---|---|---|---|
| Antes | 0 | 3 | 6 | 9 |
| Depois | 0 | 1 | 6 | 7 |

Saíram o `electron` (12 advisories altos, o único achado que ia no app entregue) e o `extract-zip`, que foi substituído por `@electron-internal/extract-zip`. Restam só achados de build, nenhum no ASAR entregue: o `tar` (alto, fora do caminho executado com `npmRebuild: false`) e 6 moderados da cadeia `minimatch` / `electron-builder`.

Na etapa anterior, os 9 restantes eram o `electron` (entregue; fase própria), o `extract-zip` (só na instalação do Electron), o `tar` (só build, fora do caminho executado) e 6 moderados da cadeia `minimatch` do `electron-builder`, que só seriam corrigidos com downgrade major para a 25.1.0 (não recomendado).

`npm audit fix --force` continua **não recomendado**: 42 alterações, 138 adições e 111 remoções, com downgrade do `electron-builder`.

## Achados da revisão de segurança (spec-security-review, 2026-12-03)

**Revisão da etapa B (Electron 45):** nenhum achado crítico, alto ou médio. Três baixos, aceitos como risco residual (c, d e e na tabela de riscos aceitos). Informativos: `scripts/file-protocol-check.js` carrega com `require()` um caminho vindo de variável de ambiente (ferramenta de desenvolvimento, fora do ASAR), repassa o ambiente ao Electron e deixa a pasta temporária em caso de falha; `verify-package.js` não confere os índices 6 e 7 dos fuses; `package.json` usa `^45.6.0` (o lockfile fixa a versão). O falso positivo dos marcadores de teste (`threshold` contém `hold`) foi **corrigido** no fechamento.

**Revisão da atualização das ferramentas de build:** nenhum achado novo. A origem, a integridade, a ausência de script de instalação e a ausência no ASAR entregue foram verificadas para cada pacote alterado. Fuses e ASAR não regrediram. O ajuste do teste do executor não reduziu cobertura (27 asserções, antes 24).

**Revisão da etapa de quarentena e build:** nenhum achado crítico ou alto novo.
- **Exclusão de dados do usuário:** há um único caminho (`store.js:399`), alcançado só por `index.js:116` depois da confirmação no diálogo nativo. O renderer não envia caminhos nem opções.
- **Baixa:** pequena janela entre o `mkdtemp` e o registro "em análise". Uma prévia concorrente pode listar um artefato recém-criado como pasta vazia, mas a exclusão recalcula a lista e o exclui. Só causaria falha da importação, e apenas com confirmação explícita.
- **Baixa:** `status.json` é lido sem limite de tamanho, e o nome da skill no rótulo do diálogo não tem limite (exige adulteração local pelo mesmo usuário).
- **Baixa:** chamadas repetidas de restauração com a quota cheia reabrem o diálogo de confirmação (o padrão é Cancelar). É incômodo, não exclusão.
- **Informativo:** a allowlist do publicador aceita `( )`. Não há caminho conhecido desse valor até um `.cmd`.

**Corrigidos nesta etapa:** backups gerados por chamadas inválidas; recuperação a cada importação, que removia o lock de promoção ativa; restauração sem scanner; provedor de contenção religando `shell` e herdando o ambiente; quarentena e rollback sem quota; timeout que não cancelava o scanner; `remember()` sem `await`; `AuditLogger` sem uso.

**Abertos:**
- ~~**Alta:** Electron fora de suporte.~~ **Corrigido** na etapa B (45.6.0), na branch local `p0-electron-45`; vale quando a branch for integrada.
- **Média (build):** `tar` (alta, só build e fora do caminho executado) e a cadeia `minimatch` (6 moderadas, só build). O `extract-zip` saiu com o Electron 45; o `cross-spawn` foi corrigido antes.
- **Baixa (etapa B):** o teste via `file://` não executa o `Maestro.exe` empacotado (ver seção 7); fuses e integridade do ASAR são conferidos estaticamente.
- **Baixa (etapa B):** o `@electron/fuses` 1.8.0 não conhece o `WasmTrapHandlers`. O build não o configura, e o fuse fica no padrão do Electron (ligado), conferido pelo `verify-package.js`.
- ~~**Média:** a quarentena acumula artefatos recusados sem caminho de limpeza.~~ **Corrigido** nesta etapa (política de limpeza confirmada; teste de 200 tentativas).
- ~~**Baixa:** janela entre conferir o hash do helper e executá-lo.~~ **Risco residual aceito** (etapa A; justificativa em "Riscos residuais aceitos").
- ~~**Baixa:** a operação de teste `hold` está no binário de produção.~~ **Corrigido** na etapa A: só existe no build de teste, e `verify-package.js` reprova o pacote que a contenha.
- ~~**Baixa:** `mode()` ainda grava `SKILL.md` por caminho.~~ **Risco residual aceito** (etapa A; justificativa em "Riscos residuais aceitos").
- **Baixa (novo):** `build-helper.js` resolve o `csc` a partir de `SystemRoot` do ambiente de build.
- **Baixa (novo):** PID reutilizado por outro processo pode bloquear a recuperação (falha fechada).
- **Baixa:** a quota da auditoria pode ser esgotada por rejeições contínuas por cerca de 50 dias; a partir daí, a auditoria para de gravar.

## Status final

### 2.0.1 — revisão técnica: limites, retomada e classificação (2026-12-25)

Limites alterados: recursos 10.000 → 50.000; itens por pasta 500 → 100.000 (retomável); novo orçamento de 10.000 pastas por lote; leitura de inventário e checkpoint 64 → 256 MiB. Inalterados: 2.000 arquivos, 64 MiB e 8 MiB por arquivo por lote, 100.000 pastas, profundidade 16, 500 nomes por manifesto.

Endurecimento: a pasta é reconferida depois de listada; cada arquivo aberto precisa manter o mesmo caminho real; a descoberta automática confere de novo se a completa começou. O `installPath` do registro do Claude Code só é usado como comparação de prefixo dentro de `~/.claude/plugins` e nunca é aberto.

Revisão somente leitura do diff: achado um laço sem fim possível no estágio retomável quando a leitura de um lote inteiro falhava; corrigido e coberto por teste. Não houve mudança de dependências nem nova auditoria de dependências.

Riscos residuais:
- TOCTOU **não** foi eliminado. Uma pasta trocada por junction e restaurada entre a abertura e a conferência do caminho real ainda passa; fechar isso exige abertura por handle no módulo nativo.
- Um registro de plugins adulterado pode rotular como instalado algo dentro de `~/.claude/plugins`. O rótulo não autoriza execução nem instalação.
- O checkpoint é reescrito inteiro a cada lote; o custo cresce com o inventário.
- `readdir` carrega a listagem inteira em memória antes de qualquer teto.

### 2.0.1 — varredura completa contínua e interface (2026-12-25)

Mudanças que tocam limites: a completa continua os lotes sozinha após a confirmação única; profundidade subiu de 9 para 16; o checkpoint aceita essa profundidade; a lista de omitidos é limitada a 40.000 com contagem do excedente. Inalterados: 2.000 arquivos e 64 MiB por lote, 8 MiB por arquivo, 500 entradas por pasta, 100.000 pastas, 10.000 itens, recusa de links/hardlinks, exclusão de unidades de rede, revalidação de permissões a cada lote, leitura passiva, CSP, sandbox, `contextIsolation`, schemas IPC e canais do preload. Nenhum canal ou dependência nova. Importação, instalação, atualização e restauração de Skills seguem bloqueadas. Metadados continuam renderizados por `textContent`. TOCTOU não foi eliminado. Validação: `node --test` 166/166, lint, `git diff --check`, benchmark e Electron real em árvore controlada. Distribuição segue bloqueada sem Authenticode.

### Maestro V2 — Etapa 04 (interface), 2026-12-11

Busca, filtros, ordenação, detalhes e cópia de informações usam somente dados já expostos pelo IPC. A cópia usa o canal `copy-text` com validação existente; textos descobertos continuam renderizados por `textContent`. CSP, sandbox, contextIsolation, IPC e motor de descoberta não foram alterados. A interface distingue compatibilidade, presença em disco e avaliação de segurança. Resultado parcial e limite de 2.000 arquivos permanecem explícitos. `node --test` 147/147, lint, `git diff --check`, benchmark e Electron real passaram; nenhuma dependência, instalação, push, deploy ou distribuição. A execução inicial do Electron no AppContainer encontrou a ACL local conhecida; a validação passou fora desse isolamento sem alterar ACL.

### Maestro V2 — Etapa 03 (backend), fechamento 2026-12-10

Descrições, persistência, histórico, revogação persistente, identificação VS Code/Copilot e medição por fase foram implementados sem alterar o redesign. Não foi integrado Ollama nem virtualização, por ausência de Ollama instalado neste ambiente e ganho comprovado, respectivamente. `node --test` passou 147/147; lint, diff, benchmark e runtime real passaram. O runtime reiniciou o app, restaurou inventário/histórico e confirmou a opção automática. Nenhum commit, push, deploy ou distribuição foi feito.

### Maestro V2 — Etapa 02, fechamento (2026-12-09)

Redesign autorizado explicitamente pelo proprietário (Etapas do Maestro V2 são distintas das fases do roadmap). Nesta sessão só `renderer/style.css` e `renderer/discovery.js` mudaram (menu estreito, contraste, rodapé, plural). Backend, preload, IPC, schemas, CSP e dependências intactos; instalação, importação e atualização de Skills seguem bloqueadas. Pendências de backend (Etapa 03) e medições de desempenho em `MAESTRO_V2_HANDOFF.md`.

### Maestro V2 — Etapa 02, redesign (2026-12-08)

Só a interface (`renderer/`) mudou. CSP, preload, canais IPC, schemas e o processo principal ficaram iguais; a UI continua usando apenas `textContent` para dados de disco e não ganhou dependências. Varredura continua manual; a completa ainda pede confirmação. Instalação, importação e atualização de Skills seguem bloqueadas. Electron real validado nesta sessão (`scripts/discovery-runtime-check.js` aprovado): a ACL de `node_modules/electron/dist` não tem entrada para `ALL APPLICATION PACKAGES`, o que só bloqueia processos em AppContainer (sandbox do Codex); nenhuma permissão foi alterada. Regressão: 141/141.

### Maestro V2 — Etapa 01 (2026-12-08)

Descoberta global passiva adicionada sobre o motor P1 existente, sem execução de conteúdo, rede, instalação, push ou deploy. Varredura completa só por confirmação explícita. Resultados parciais, links, acesso negado e limites são expostos em `skipped`; cache cancelado não é publicado. A classificação e as descrições são evidenciadas como metadados, inferência ou correção manual. Contratos, testes, benchmark e limites estão em `MAESTRO_V2_HANDOFF.md`.

Regressão `node --test`: 140/140. A verificação com Electron real não iniciou por ACL local do diretório `node_modules/electron/dist` para AppContainer; nenhuma permissão foi alterada. A limitação de assinatura Authenticode para distribuição continua valendo. As skills locais `verification-before-completion` e `spec-security-review` citadas em `CLAUDE.md` não estavam instaladas nesta sessão; a revisão foi feita pelos testes, inspeção do diff e verificações registradas no handoff.

**P0 fechada para desenvolvimento**, com os riscos aceitos registrados acima. Etapas A e B, revisões e correções da auditoria estão num commit local na branch `p0-electron-45` (sem push).

Condições que continuam valendo:
1. **Releases públicas bloqueadas até haver certificado Authenticode válido**, com assinatura `Valid` no app, no helper e no instalador. Builds locais são sem assinatura e não devem ser distribuídos (seção 7).
2. **Hashes de `origens-skills.json`:** quando a atualização de skills voltar, os valores `sha256`/`baseline` gravados precisam ser recalculados com o hash atual do inventário (caminho, tamanho e conteúdo delimitados).
3. Integrar a branch `p0-electron-45` ao `main` depende de decisão própria.

### Maestro V2 — Etapa 05 (2026-12-11)

Checkpoint da interface da Etapa 04 no commit local `1b0340c`; capturas com caminho pessoal excluídas. Neste registro inicial, a Etapa 05 ainda estava sem commit, push ou distribuição.

Achados corrigidos: a varredura completa anterior terminava no limite de 2.000 arquivos sem retomada; agora persiste cursor/filas em lotes e exige confirmação nativa inicial. Na retomada, revalida raízes e projetos; a revogação ativa cancela e descarta o checkpoint. Resultados parciais e omissões permanecem visíveis. A classificação de duplicatas/compartilhados por nome isolado gerava falso positivo; agora requer SHA-256 e identidade do tipo. O filtro de descrição descartava textos inocentes que mencionavam `token`/`secret`; agora bloqueia padrões de valor sensível e URL, preservando texto seguro. Persistência de checkpoint e histórico ganhou limites, recusa de links/hardlinks e substituição atômica no mesmo diretório com `fsync`; histórico limitado a 4 MiB/10.000 entradas.

CSP, `sandbox`, `contextIsolation`, validação de IPC e caminhos, operações de instalação/restauração/perfis e bloqueios de publicação permanecem ativos. Nenhuma Skill descoberta é executada. O checkpoint malformado ou apontando para fora das raízes é recusado. Restam limitações: a enumeração atual de unidades não distingue com prova unidade local de mapeada; filtro de segredos em texto descritivo é heurístico; `lstat` seguido de leitura conserva janela de corrida local; crescimento de memória privada do renderer após varreduras repetidas não teve causa isolada. Não há alegação de varredura exaustiva quando há exclusões, erro de permissão ou limite de segurança.

Validação: `node --test` 152/152 (exit 0), lint (exit 0), `git diff --check` (exit 0), benchmark com 4.100 recursos (exit 0) e Electron real com checkpoint e retomada após reinício (exit 0). O teste do Electron foi executado fora do AppContainer do Codex por ACL local conhecida, sem alterar permissões. `package.json` corrigiu `allowScripts` para `electron@45.6.0`, versão presente no lockfile. `dist/` não foi alterado. Distribuição segue bloqueada até assinatura Authenticode válida do app, helper e instalador; não houve build de distribuição. As skills locais `verification-before-completion` e `spec-security-review` citadas em `CLAUDE.md` não estavam disponíveis, e as verificações foram executadas diretamente.

### Finalização técnica da Etapa 05

A enumeração de unidades agora usa `DriveInfo` do Windows. Fixa e removível entram na varredura global; rede mapeada, óptica e tipo desconhecido são omitidos e registrados. Nenhum compartilhamento real foi usado nos testes. O processo de enumeração executa apenas comando constante do sistema, isolado em `main/windows-drives.js`, sem executar conteúdo encontrado. Falha de enumeração é tratada de forma conservadora; na retomada, raízes e permissões são revalidadas. Persistem as exclusões por links, profundidade, acesso, quantidade e revogação, com resultado parcial explícito.

A sonda de 24 varreduras e três intervalos ociosos encontrou queda de 566 para 427 MiB após o primeiro intervalo. Leitura repetida do inventário pelo IPC, sem varrer, elevou a memória do renderer; houve queda parcial no intervalo seguinte. Após as 24 varreduras, 10 s ociosos não reduziram o total de 547 para menos de 546 MiB. Heap JS/DOM estáveis e GPU/auxiliar sem crescimento. Não há causa comprovada para a retenção final; o risco permanece para perfilamento nativo futuro, sem desativar segurança ou forçar GC.

Regressão final: 154/154 testes, lint de 32 arquivos, diff, benchmark e Electron real, todos exit 0. As duas descrições com URL continuam filtradas. Distribuição pública ainda exige certificado Authenticode válido, configuração do publicador/credenciais de assinatura e verificação `Valid` do aplicativo, helper e instalador; atualizações assinadas também precisam ser validadas. Nenhum artefato em `dist/` foi alterado.
