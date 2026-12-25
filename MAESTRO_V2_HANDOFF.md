# Maestro V2 — Etapa 01: handoff para Claude Code

## 2.0.1: biblioteca unificada e varredura completa contínua (2026-12-25)

- Interface: `renderer/discovery.js` cuida de visão geral, "Skills e agentes" e Descoberta; `renderer/app.js` expõe `managedPanel` (controles das skills gerenciadas no painel lateral) e não desenha mais cards. A tela `#skills` foi removida. CSS/WAAPI nativos; Motion não foi instalado (seria dependência nova e exigiria bundler sob a CSP atual).
- Lotes: `runBatches` (`main/discovery.js`) roda no processo principal; `discovery-progress` ganha `{ batch, snapshot }` por lote e `queued`, `visited`, `drives`, `skipped` durante a caminhada. Pausa/cancelamento valem também entre lotes. Outras varreduras são recusadas enquanto a completa roda.
- Itens da caminhada trazem `tree: true`. Inventários antigos não têm a marca e aparecem como "Instalado" até nova varredura.
- Completa: profundidade 16 (era 9); `skipped` limitado a 40.000, excedente em `omitted`.
- Varredura real nesta máquina (motor, sem tocar em `%APPDATA%`): 4 lotes, 24 s, 2 unidades, 52.427 pastas, 7.018 arquivos, 7.008 recursos (4.183 skills, 1.079 agentes, 1.013 comandos, 594 plugins, 139 MCPs), 2.790 cópias; omitidos: 2.173 exclusões intencionais, 392 por profundidade, 149 links, 34 pastas com mais de 500 itens, 4 sem permissão.
- Pendências: pastas com mais de 500 itens são omitidas; o teto de 10.000 recursos está a cerca de 3.000 do volume atual; o inventário só é gravado quando a fila termina (pausado, o checkpoint guarda o progresso e a tela reabre com o inventário anterior); busca e filtros não foram medidos com 7.000 recursos.

## Build local sem assinatura (2026-12-13)

- `npm run dist:local` gera `dist-local/win-unpacked/Maestro-Local-UNSIGNED.exe` e `dist-local/Maestro-Local-Setup-2.0.0-UNSIGNED.exe`, sem feed de atualização nem publicação automática. O instalador local não cria atalhos; um atalho pessoal separado aponta para o EXE desempacotado. A saída oficial `dist/` não foi alterada.
- O pacote local exclui o manifesto e o binário do helper nativo. `createFsOps()` falha fechado no Windows e impede mover/excluir Skills ou promover artefatos. O verificador local exige ausência do helper, fuses exigidos e ASAR completo; o oficial ainda exige helper e assinaturas Authenticode válidas. CSP, sandbox, `contextIsolation` e esquemas IPC permanecem no mesmo código.
- EXE local iniciado de verdade, janela exibiu 2.0.0 e restaurou o inventário existente de `%APPDATA%\Maestro`. EXE e instalador retornaram `NotSigned`; `resources/app-update.yml` e `native/` não constam no pacote local. `deleteAppDataOnUninstall: false` preservado. O build usou o Electron 45.6.0 já instalado e não baixou dependências novas.

## Documentação e distribuição (2026-12-13)

- `README.md`, `CHANGELOG.md` e `NOVIDADES.md` descrevem a V2, seus limites e as validações observadas. `.gitignore` exclui `evidence/` com capturas locais.
- A configuração NSIS mantém instalação por usuário, atalho de desktop e `deleteAppDataOnUninstall: false`; os arquivos em `%APPDATA%\Maestro` não são parte do build. O helper local está `NotSigned` e `CSC_LINK`, `CSC_KEY_PASSWORD` e `MAESTRO_PUBLISHER_NAME` não estão configurados nesta sessão. A guarda de build recusa a geração do EXE/instalador 2.0.0; nenhum atalho novo foi criado e `dist/` permanece intacto.
- O código-fonte pode ser publicado sem release de distribuição. Qualquer publicação deve excluir dados pessoais, caches, evidências locais, dependências e artefatos de build. Assinatura válida do app, helper e instalador continua condição para uma release binária.
- Revalidação desta etapa, comandos separados: `node --test` 157/157, lint 33 arquivos, `git diff --check` sem erros, benchmark (2.000 arquivos: 1.184/90 ms frio/quente; 4.100: 2.306 ms em três lotes/214 ms quente), `node scripts/discovery-runtime-check.js` exit 0. O Electron real concluiu oito varreduras rápidas, checkpoint em 2.000 arquivos e retomada até 2.212 após reiniciar. Tempos de benchmark variam entre execuções.

## Revalidação de fechamento (2026-12-13)

- Diagnóstico conclusivo: o timeout de 180 s era do harness, não do motor. No perfil real, 24 varreduras rápidas percorrem 6.075 diretórios cada e reutilizam 1.292 arquivos do cache; a caminhada da árvore levou aproximadamente 3,8–7,4 s por ciclo, contra dezenas de milissegundos nos adapters. As esperas explícitas somam 30 s e ainda há uma varredura completa. O prazo global anterior era menor que a soma legítima dessas fases. A instrumentação registra início/fim de cada fase, estado de cancelamento e tempos internos sem guardar caminhos pessoais. O orçamento global agora deriva dos limites existentes do motor: 15 s por varredura rápida, 120 s para a completa, esperas explícitas e 20 s de inicialização/checagens. Os limites do motor não mudaram.
- Reprodução isolada com 2.200 Skills temporárias: 24 varreduras, checkpoint em 2.000 e retomada até 2.200, exit 0; 16 ciclos prolongados em aproximadamente 8,6 s. Perfil real: 24 varreduras sem cancelamento, checkpoint em 2.000 e retomada até 2.212, exit 0 em 207 s. Working set total 431 MiB na primeira amostra, 517 MiB após oito ciclos, 512 MiB após ociosidade, 536 MiB após 24 ciclos e 534 MiB após ociosidade; a série não prova vazamento. Monitor foi ligado/desligado e o IPC de controle concluiu; não houve bloqueio de eventos ou IPC.
- Fechamento: `node --test` 157/157, lint 33 arquivos, benchmark controlado aprovado (2.000: 1.072/72 ms frio/quente; 4.100: 2.220 ms em três lotes/168 ms quente), `git diff --check` limpo. `npm start` abriu a janela real; Configurações e Atualizações exibiram 2.0.0. `dist/` não foi alterado.

- Harness prolongado repetido isoladamente, fora do AppContainer por ACL local preexistente, sem alterar permissões. A sonda `MAESTRO_MEMORY_PROBE=1` atingiu seu prazo interno de 180 s durante as 16 varreduras rápidas adicionais: oito varreduras anteriores concluíram; a última registrada retornou `files: 0`, `cached: 1292`. O encerramento da janela gerou `Render frame was disposed`. O relatório não alcançou a amostra de 24 ciclos nem a varredura completa. O status da interface indicava varredura cancelada e inventário anterior preservado; portanto o harness **não passou**.
- Evidência diagnóstica: após oito varreduras, o working set total era 502 MiB; após 10 s ociosos, 413 MiB. O processo principal caiu de 211 para 136 MiB. A etapa de IPC sem varredura chegou a 433 MiB e voltou a 419 MiB após ociosidade. Esses dados não isolam vazamento de memória. A duração do perfil real (1292 arquivos em cache mais caminhada de diretórios a cada ciclo) domina o prazo do harness; não se aumentou o limite.
- `node --test`: 157/157; `node scripts/lint.js`: 33 arquivos; `git diff --check`: sem erros; `node scripts/discovery-benchmark.js`: aprovado, 2.000 arquivos em 1.011 ms frio/65 ms quente e 4.100 em três lotes/2.140 ms. O benchmark usa árvores controladas e não substitui o harness de Electron.

## Ajustes finais V2 (2026-12-11, baseline c323ad7)

- Versão do código-fonte 2.0.0 em `package.json`, lockfile e novidades. A interface usa a versão do pacote no desenvolvimento e a do aplicativo no executável empacotado; a data de `dados/build.json` só aparece se pertencer à mesma versão. O build anterior não foi refeito.
- `ELECTRON_RUN_AS_NODE=1` foi encontrado no ambiente da sessão, ausente dos escopos User e Machine do Windows. `npm start` agora remove a variável somente do processo Electron filho. Os harnesses de runtime já faziam essa limpeza. Nenhuma variável global foi alterada.
- Na biblioteca gerenciada, `.trash`, `learned` e `synced` sem manifesto na própria raiz são diretórios auxiliares e não geram alerta. Um manifesto válido na raiz continua reconhecido; a descoberta global continua percorrendo subdiretórios desses diretórios, sujeita aos limites e às verificações de segurança habituais. Nada foi removido.
- Validação: `node --test` 157/157; `node scripts/lint.js` 33 arquivos; `git diff --check` sem erros. Smoke no Electron real fora do AppContainer: janela carregada, IPC `about` respondeu 2.0.0, sandbox ativo e `appData` temporário; data do build antigo não exibida. O harness prolongado `scripts/discovery-runtime-check.js` abriu o Electron, mas falhou por timeout da varredura neste host e descartou o inventário parcial; não foi usado como prova de regressão aprovada.

## Escopo entregue

- O núcleo de descoberta existente foi estendido; instalação, execução, Shield e layout atual permanecem nos seus fluxos anteriores.
- A interface atual expõe modos **rápido**, **incremental**, **personalizado** e **completo**. O completo exige confirmação explícita e sonda as letras de unidade acessíveis no Windows. Rápido e incremental percorrem pasta pessoal, projetos autorizados e pastas personalizadas; o incremental reutiliza o cache do mesmo modo que o rápido. Personalizado percorre apenas as pastas escolhidas no diálogo nativo.
- Reconhecimento passivo por `SKILL.md`, documentos nas pastas `agents`, `commands` e `prompts`, manifestos `plugin.json`/`package.json` sob `plugins` e configurações `mcp.json`/`.mcp.json`. Os adapters existentes continuam reconhecendo as fontes oficiais.
- Origem, compatibilidade, status, confiança, data de alteração e descrição são adicionados a Skills, agentes, MCPs, plugins e comandos dos modos V2. Correções manuais são persistidas no arquivo de configuração e identificadas como manuais.
- O monitor opcional mantém `fs.watch` para fontes conhecidas e reconcilia periodicamente a pasta pessoal, projetos e pastas personalizadas. Não inicia automaticamente quando desativado.

## Contratos para a interface

`window.maestro.discoveryGlobalScan({ mode, tools, scopes })` retorna `{ scannedAt, cancelled, partial, items, skipped, stats }`. `mode`: `fast | incremental | custom | complete`. `tools`: IDs dos seis adapters existentes. `scopes`: `global | project`. `partial` indica qualquer caminho ignorado; a interface deve mostrar o motivo em `skipped`. `stats`: `files` (lidos nesta execução), `bytes`, `cached`, `directories`. Resultado cancelado é parcial e não substitui o cache ou o inventário anterior.

Cada `item` mantém `id`, `tool`, `type`, `scope`, `project`, `name`, `path`, `version`, `sha256` e `size`. Recursos V2 acrescentam `origin`, `compatibility` (`proven | probable | unknown`), `status` (`installed | active | stored | duplicate | incompatible`), `confidence` (`high | medium | low`), `modifiedAt` (ISO ou `null`) e `description: { purpose, whenToUse, category, features, source }`. `source` é `metadata`, `inferred` ou `manual`. `duplicateOf` e `duplicateBasis` (`hash | identity`) aparecem em cópias; caminhos repetidos não criam uma segunda linha. `active` e `incompatible` só são selecionados por correção manual nesta etapa, pois o disco não fornece prova geral desses estados. Itens antigos de tipo `config` e `tool` continuam no inventário, sem os novos campos.

`window.maestro.onDiscoveryProgress(callback)` entrega `{ directories, files, cached, items, current?, done? }`. O canal só informa progresso; não é inventário definitivo. `discoveryCancel()` cancela a operação corrente. `discoveryRootAdd()` abre seletor nativo e retorna a lista de pastas; `discoveryRootRemove(path)` remove uma pasta dessa lista. `discoveryClassify(id, correction)` exige um ID da última varredura e `{ type, origin, compatibility, status, purpose, whenToUse, category }`; o schema IPC limita valores e tamanhos. A UI usa `textContent` para todo texto encontrado em disco. Os canais `discoveryScan` e de projetos/monitor anteriores continuam disponíveis.

Dados persistentes: `descoberta-cache.json` versão 3 guarda SHA-256, metadados extraídos e carimbos de arquivo, indexados por caminho; cache de versão anterior é refeito. `configuracoes.json` recebe `discoveryRoots` e `discoveryOverrides`, sem alterar as chaves anteriores. As correções são indexadas por ID estável da descoberta. `descoberta-monitor.json` mantém o contrato anterior de baseline e histórico; o monitor reconcilia os recursos novos sem persistir descrições.

## Segurança e limites reais

- O scanner não executa conteúdo encontrado, não chama rede e não abre arquivos de credenciais deliberadamente. Lê somente arquivos candidatos, sem seguir links/junctions; hardlinks são recusados. Falhas de acesso e arquivos inválidos geram `skipped`.
- Limites padrão: 2.000 arquivos, 64 MiB lidos, 8 MiB por arquivo, 500 entradas por pasta, 10.000 itens e 15 s; modo completo permite até 120 s. Caminhada V2: profundidade 6 em rápido/incremental/personalizado ou 9 em completo, até 12.000 ou 100.000 pastas. Diretórios de sistema, build, dependências e cache genérico são evitados. Esses limites e permissões podem tornar uma varredura parcial; **completo não garante inventário exaustivo do disco**.
- Descrições são extraídas apenas de metadados curtos ou inferidas de tipo/nome. Metadados com sinais comuns de credenciais ou URL são descartados, mas texto arbitrário em manifestos não tem prova absoluta de ausência de segredos. A opção de IA externa não foi ativada; nenhum conteúdo local é transmitido.
- A compatibilidade `proven` indica formato em pasta reconhecida, não segurança ou aprovação pelo Shield. Recurso fora da pasta reconhecida pode ser `probable` por estrutura. Cópias por nome podem ser variantes legítimas; `duplicateBasis` permite distinguir identidade de hash.
- O monitor falha fechado se uma reconciliação tiver caminhos ignorados; a baseline anterior é preservada. Pastas personalizadas novas dependem da reconciliação periódica para detecção, pois `fs.watch` cobre somente fontes conhecidas.
- A verificação real do Electron ficou bloqueada pela ACL local de `node_modules/electron/dist`: o AppContainer não tem leitura para `ALL APPLICATION PACKAGES`. Não alteramos a ACL. Distribuição continua sujeita à assinatura Authenticode documentada em `SECURITY-P0.md`.

## Validação executada em 2026-12-08

- `node --test`: **140 testes, 140 passaram, 0 falharam**. Inclui múltiplos caminhos, duplicatas, permissões negadas, link/junction, manifestos inválidos, alteração/cache, cancelamento e regressão do monitor.
- `node scripts/lint.js`: **Sintaxe verificada em 30 arquivos JavaScript**. `npm run lint` foi impedido pela política PowerShell que bloqueia `npm.ps1`; o script de lint foi executado diretamente.
- `git diff --check`: sem erros após normalização dos arquivos.
- `node scripts/discovery-runtime-check.js`: bloqueado pela ACL de Electron acima, antes de carregar a interface.
- Benchmark isolado do fluxo legado, 2.000 itens: antes **1.295 ms / 875 ms CPU / 74 MiB RSS** frio e **81 ms / 94 ms CPU / 74 MiB RSS** quente; depois **1.167 ms / 796 ms CPU / 74 MiB RSS** frio e **67 ms / 78 ms CPU / 74 MiB RSS** quente. Uma execução intermediária pós-mudança foi mais lenta (1.668 ms frio, 196 ms quente), indicando variação do ambiente. Modo V2 em árvore com 500 itens: **450 ms / 376 ms CPU / 77 MiB RSS** frio e **208 ms / 218 ms CPU / 78 MiB RSS** quente. Topologias diferentes não permitem atribuir a diferença só ao código.

## Para o redesign

Consuma os contratos acima sem acoplar o layout ao mecanismo de varredura. Preserve indicação de resultado parcial, confirmação explícita do modo completo, origem da descrição e correção manual. Nenhum redesign foi feito nesta etapa.

# Etapa 03 — backend, persistência e validação (2026-12-10)

## Descrições

- Metadados YAML multilinha são normalizados em texto seguro e preservados em `description.original` até 2.000 caracteres.
- `description.summary` contém até 180 caracteres para uso compacto na Biblioteca.
- `description.purpose` e `description.whenToUse` são separados; Skills e agentes recebem explicações em português brasileiro.
- O filtro de segredos permanece ativo para URL, password, secret, token, api key, credential, bearer e prefixos `sk-`.
- A cache passou para versão 5, invalidando entradas com o formato anterior.
- Teste real no runtime: 457 Skills, 443 com descrição de metadado e 14 inferidas. Em relação ao baseline registrado de 416/457 Skills com descrição genérica, 402 descrições genéricas deixaram de ser genéricas nesta amostra.
- Tradução por Ollama não foi ativada. Ollama não está instalado neste ambiente (`OLLAMA_NOT_INSTALLED`); a avaliação concluiu que exigiria uma opção opt-in explícita, endpoint local apenas 127.0.0.1/localhost, modelo instalado pelo usuário e ausência de envio externo. Não houve download, instalação, início de serviço ou envio de dados.

## Descoberta e classificação

- Claude Code, Codex e VS Code/Copilot são identificados pelos adapters existentes; o rótulo público de VS Code agora inclui Copilot.
- Origem, compatibilidade, estado no disco e instalação efetiva são campos separados. `installation` distingue detecção no disco, backup, cache ou indeterminado.
- Compartilhados continuam definidos por tipo e nome presentes em mais de uma ferramenta; duplicatas por caminho/hash/identidade permanecem distintas.
- Correções manuais continuam indexadas por ID estável e não são perdidas pelo inventário persistente.
- Novos recursos detectados entram no inventário e no histórico; cancelamento não publica nem persiste o resultado parcial.
- Auditoria completa real em discos acessíveis terminou em 3.404 ms como parcial segura: 10.439 pastas, 2.000 arquivos lidos, 12.656.821 bytes, 2.057 itens e 187 caminhos omitidos. Claude 1.500, Codex 214, OpenCode 38, VS Code 14, Cursor 13 e desconhecida 275; 1.802 descrições vieram de metadados e 186 ficaram inferidas. O limite restante agora retorna resultado parcial, não lança erro bruto.

## Persistência

- Inventário: `<userData>/descoberta-inventario.json`, versão 1.
- Histórico: `<userData>/descoberta-historico.json`, versão 1, até 10.000 entradas em memória; sem exclusão automática.
- A revogação de projeto remove imediatamente itens desse projeto do arquivo persistido e evita restauração tardia.
- Inventário/histórico malformados ou de versão incompatível falham para vazio/nulo, sem executar conteúdo ou transmitir dados.
- Os quatro canais novos são validados por schema: `discovery-inventory-load`, `discovery-history-load`, `discovery-auto-scan-state` e `discovery-auto-scan-set`.
- Reinício real do Electron confirmou leitura do inventário, do histórico e da opção automática.

## Performance

- Benchmark frio/quente isolado final:
  - 100 recursos: 114 ms frio / 11 ms quente; 110 / 16 ms CPU; RSS 68 MiB.
  - 500 recursos: 483 ms frio / 31 ms quente; 422 / 31 ms CPU; RSS 73–74 MiB.
  - 2.000 recursos: 1.559 ms frio / 86 ms quente; 765 / 110 ms CPU; RSS 82 MiB.
- V2 com 500 itens em árvore: 522 ms frio, com 519,70 ms na caminhada e 2,21 ms em descrição; 145 ms quente, com 142,45 ms na caminhada e 1,98 ms em descrição.
- Electron real final: 1.184 arquivos lidos, 81 caminhos ignorados, 5.456 pastas. Caminhada 2.078,70 ms; adaptadores 25,55 ms; descrição 8,59 ms; cache 0,02 ms.
- Working set total final: 539 MiB. Processos medidos: Browser 213 MiB, GPU 137 MiB, Utility 52 MiB e Tab 134 MiB.
- O processo principal ficou em 213 MiB RSS antes/depois. Monitor ligado e varredura ativa mediram 0 ms de CPU; janela ociosa após desligar o monitor mediu 0 ms de CPU em 3 s.
- Vazamento não foi observado nesta janela, mas 466–474 MiB é o patamar do processo Electron completo. A causa dominante observada é o processo Tab/Browser mais GPU/Utility, não o heap da Biblioteca.
- Virtualização real não foi implementada: a Biblioteca já limita a página inicial a 150 nós e usa "Mostrar mais" paginado, com ganho não comprovado para substituir o mecanismo atual. Nenhuma virtualização arriscada foi introduzida sem benchmark específico de ganho.

## Validação executada

- `node --test`: 147/147.
- `node scripts/lint.js`: sintaxe verificada em 31 arquivos.
- `git diff --check`: sem erros.
- `node scripts/discovery-benchmark.js`: aprovado, incluindo 2.000 recursos frio/quente.
- `node scripts/discovery-runtime-check.js`: aprovado no Electron real, com appData isolado, sandbox ativo, monitor liga/desliga, varredura, detalhe por teclado, persistência após reinício e varredura automática opt-in.

# Etapa 02 — redesign premium (Claude Code, 2026-12-08)

## Autorização de escopo

O redesign da Etapa 02 foi **solicitado explicitamente pelo proprietário do projeto** (registrado em 2026-12-09). As **Etapas do Maestro V2** (01 = descoberta global, 02 = redesign, 03 = backend pendente) são uma numeração própria, distinta das **fases do roadmap** em `CLAUDE.md`. O fato de “Redesign e animações” ser a fase 9 do roadmap não invalida esta etapa. Nenhuma outra fase do roadmap foi alterada por essa autorização.

## O que mudou

Somente `renderer/` (HTML, CSS, `discovery.js` e pequenas ligações em `app.js`), `test/discovery-ui.test.js` e uma linha de `scripts/discovery-runtime-check.js`. Processo principal, preload, IPC, schemas e CSP intactos; nenhuma dependência nova.

- **Identidade:** fundo `#080808`, superfícies `#131313`, texto `#F2F2ED`. Cada elemento recebe `data-ident` (`claude`, `codex`, `shared`, `other`) e herda o gradiente metálico correspondente: trilho vertical nas linhas, chips, filtros, painel de detalhes, botão primário. Compartilhado = mesmo tipo e nome em mais de uma ferramenta (azul Maestro). Cursor, Gemini CLI, OpenCode e VS Code usam azul-aço neutro (`other`). A tela de Skills e o diálogo de adicionar usam a identidade do Claude Code.
- **Navegação:** barra lateral com ícones SVG; vira barra superior abaixo de 760 px. Novas telas **Visão geral** (padrão) e **Biblioteca**; a Descoberta virou central de varredura.
- **Visão geral:** total, Skills, agentes, Claude Code, Codex e compartilhados; barra proporcional por ferramenta; estado do escaneamento e do monitor; alertas (erros de leitura de skills, varredura parcial, incompatíveis, duplicatas, baixa confiança, bloqueio de instalação); últimas descobertas (novos da sessão + histórico do monitor); últimas instalações (`installHistory`); atalhos.
- **Biblioteca:** busca instantânea (nome, finalidade, caminho); filtros por ferramenta, tipo, categoria, origem, estado, escopo e projeto; visualização compacta ou detalhada; painel de detalhes com finalidade, quando utilizar, compatibilidade (com o texto “indica formato reconhecido, não instalação efetiva”), estado no disco, confiança, origem da descrição, caminho, versão e correção manual com rótulos em português. Paginação de 150 linhas em vez de virtualização (DOM limitado; ver `shortcut:` em `discovery.js`).
- **Descoberta:** quatro modos como opções explicadas; personalizada exige pasta; completa pede confirmação. Progresso real (pastas, arquivos, cache, itens, caminho atual), cancelamento, novos recursos desde a varredura anterior, caminhos inacessíveis, histórico de varreduras da sessão e monitor. Aviso de inventário parcial aparece na Descoberta, Biblioteca e Visão geral. Cancelamento mantém o inventário anterior.
- **Movimento:** 150–300 ms, só `transform`/`opacity` nas transições; troca de tela, painel, diálogo, formulário de correção, toast e hover metálico. A única animação contínua é a barra de progresso, visível só durante varredura ou instalação. `prefers-reduced-motion` desliga tudo.

## Validação

- `node --test`: **141/141** (140 anteriores + 1 novo cobrindo parcial, cancelamento, novos, identidade compartilhada, paginação e o texto de compatibilidade).
- `node scripts/lint.js`: sintaxe verificada em 30 arquivos. `git diff --check`: limpo.
- `node scripts/discovery-runtime-check.js`: **aprovado com Electron real** (sandbox ativo, monitor liga/desliga, varredura, detalhe por teclado, foco devolvido, controles dentro de 444 px).
- Electron real com dados reais (appData isolado, pasta real de skills só leitura, varredura rápida da pasta pessoal; 1.213 itens, 81 caminhos ignorados), antes × depois: DOM 9.456 → 2.644 nós; seis filtragens 79–80 ms → 28–33 ms; conjunto de trabalho após varredura 601–647 → 488–546 MiB; CPU ociosa ≈0% nos dois; heap do renderer 10 MiB nos dois; varredura (clique até status final, inclui o motor no processo principal) 1,82–2,12 s antes e 1,70–4,13 s depois em execuções seguidas; a variação não foi isolada e a animação de progresso já usa só `transform`. Capturas em 1440, 1024, 900 e 460 px sem overflow horizontal.

## Pendências reais

- Descrições: `label()` em `main/discovery.js` descarta descrições com mais de 200 caracteres, então a maioria das skills reais aparece com descrição inferida (“Skill nome.”). Metadados aproveitados ficam no idioma original; não há tradução sem serviço externo autorizado.
- Histórico de varreduras e “novos recursos” valem para a sessão; persistência exige canal novo no processo principal.
- A Visão geral só mostra o inventário depois de uma varredura manual; não há varredura automática ao abrir.
- Build de distribuição não executado: `npm run dist` exige assinatura Authenticode (bloqueio em `SECURITY-P0.md`).

# Etapa 02 — fechamento e validação (Claude Code, 2026-12-09)

## Correções de interface (só `renderer/`)

- Abaixo de 760 px o menu rolava na horizontal com a barra oculta: só 294 de 848 px visíveis. Agora quebra em linhas; os 8 itens ficam visíveis.
- `--faint` de `#7c7c76` para `#82827c` (texto auxiliar dos cards tinha contraste 4,43:1).
- Rodapé: faltava o espaço antes de “· vX.Y.Z” (`footer` é flex).
- Status da varredura dizia “1 arquivos lidos”.

## Verificado em Electron real com dados reais

appData isolado; pasta real de skills somente leitura; 1.229 itens e 81 caminhos ignorados. Sem erros de console. Atalhos da Visão geral, diálogo Adicionar (abrir/fechar), progresso, busca, os sete filtros (linhas conferem com o valor escolhido; o de projeto não tinha opções), chip de ferramenta, paginação, densidade, detalhe por Enter/Escape/clique fora, correção manual, varreduras rápida, incremental e personalizada, cancelamento (inventário mantido), recusa da completa, adicionar/remover pasta e projeto (seletor nativo simulado), busca e detalhe em Skills. Oito telas em 1440, 1024, 900, 760, 460 e 360 px sem overflow horizontal. Contraste de texto sobre fundo sólido sem falhas após a correção (texto sobre gradiente não é medido pelo roteiro). Transições até 200 ms, animações de entrada até 260 ms; com `prefers-reduced-motion`, zero. Identidade: Claude Code laranja, Codex grafite/prata, compartilhado azul, demais azul-aço.

Não exercitado: varredura completa de fato (só a confirmação recusada), alteração de modo de skill, perfis, restauração, atualização e instalação (não alterar dados reais).

## Desempenho do escaneamento (variação 1,7–5,1 s)

Motor (`DiscoveryEngine.scan`, modo rápido) chamado direto no Node, 20 CPUs: 1.232 itens, 1.175 arquivos, ~5.355 pastas, 81 ignorados. “Frio/quente” é o cache do Maestro; o cache de disco do Windows não foi esvaziado (exige reboot/administrador).

| Cenário | Tempo |
| --- | --- |
| Frio, 8 execuções seguidas | 1,22–1,48 s (mediana 1,30) |
| Quente, 8 execuções | 0,99–1,11 s (mediana 1,06) |
| Frio com segunda varredura simultânea | 1,57–3,18 s |
| Frio com `node --test` em paralelo | 3,03–3,68 s |
| Patamar lento sem concorrência minha (após alguns segundos de varreduras seguidas) | frio 2,6–2,8 s; quente 2,1–2,4 s |

Na interface (clique até o status final): 1,84 s.

**O que está estabelecido:** a variação está no motor/ambiente, não no renderer. O número de itens é constante entre execuções. A leitura de arquivos é ~12% do tempo; no patamar lento o tempo de CPU do processo também dobra (~1,5 s → ~2,7 s), enquanto uma sonda de CPU pura no mesmo processo quase não muda (~120–150 ms). Concorrência por CPU/disco reproduz 3 s ou mais.

**Não estabelecido:** a causa do patamar lento (hipóteses: antivírus nas chamadas de arquivo, escalonamento em núcleos de eficiência, gerenciamento de energia) e os 5,1 s, que não reproduzi (máximo 3,7 s).

## Pendências para a Etapa 03 (Codex, backend — nada disto foi implementado)

1. **Descrições genéricas e descarte de longas:** `label()` em `main/discovery.js:14` recusa texto com mais de 200 caracteres ou com quebra de linha, e `safeDescription` (linha 15) descarta o que contém URL ou palavras como `token`/`secret`. Nos dados reais, 416 de 457 skills (679 de 1.163 recursos com descrição) saem como “Skill nome.”. Sugestão: truncar e normalizar espaços em vez de descartar, com limite próprio para descrição, mantendo o filtro de segredos.
2. **Tradução para português:** metadados ficam no idioma original. Não enviar conteúdo a serviço externo sem autorização.
3. **Persistência do inventário:** a Visão geral e a Biblioteca ficam vazias até uma varredura manual a cada abertura. Precisa de canal IPC novo com schema.
4. **Histórico permanente:** “Varreduras nesta sessão” e “novos recursos” se perdem ao fechar. Definir retenção (sem exclusão automática).
5. **Descoberta automática:** não há varredura ao abrir; o monitor é opcional e desligado por padrão. Com ele ligado, o CPU do processo principal em uma janela de 3 s variou entre 1,7 s e 0 s em duas execuções (provavelmente conforme a reconciliação inicial cai ou não dentro da janela; não confirmado).
6. **Virtualização:** a Biblioteca pagina de 150 em 150 (`shortcut:` em `renderer/discovery.js`); depois de muitos “Mostrar mais” o DOM volta a crescer.
7. **Consumo de memória:** conjunto de trabalho de ~367 MiB ocioso e ~500 MiB após varrer; heap do renderer 10 MiB; processo principal ~200 MiB RSS. O grosso não está no heap JS do renderer; falta perfil por processo.
8. **Variação no tempo de escaneamento:** ver acima. Medir por fase (caminhada de pastas × `lstat`/`realpath` × leitura × `describe`), repetir com exclusão temporária do antivírus (decisão do usuário) e fora de bateria/economia de energia. `safeDir` faz `lstat` + `realpath` em cada uma das ~5.355 pastas; é o primeiro candidato a otimizar, sem enfraquecer a recusa de junctions.

Observação menor: o alerta de duplicatas conta `duplicateOf` e o filtro “Duplicata” conta `status`; os totais diferiram em 1 (150 × 149).

# Etapa 04 — experiência premium (2026-12-11)

Checkpoint local da Etapa 03: `0df8c2a feat(maestro): persistent discovery intelligence and resource descriptions`. Os arquivos de código e documentação da Etapa 04 serão incluídos no checkpoint local solicitado no início da Etapa 05; as capturas permanecem fora do Git por conterem caminhos pessoais.

- Identidade existente preservada; chrome visual mais contido, sem brilho contínuo ou gradiente no texto. Motion.dev não foi adicionado porque o renderer é JavaScript puro e o pacote não está instalado; transições CSS curtas e `prefers-reduced-motion` já atendem ao caso.
- Visão geral: totais reais de Skills, agentes, ferramentas presentes, instalações registradas e recursos compartilhados; indicadores abrem a Biblioteca com filtros ou levam ao histórico de instalações. Na primeira varredura, a lista mostra recursos modificados recentemente, identificados como tal.
- Biblioteca: busca também por descrição original/resumo, categoria e ferramenta; ordenação por nome, data de modificação e ferramenta; filtro de compartilhados; paginação de 150 linhas e correções manuais mantidas.
- Ficha: finalidade com proveniência, indicação de uso, funcionalidades declaradas, descrição original expansível, idioma não declarado quando ausente, origem, compatibilidade, instalação efetiva, versão, confiança, segurança não avaliada e cópia de nome/caminho/SHA-256 pelo IPC existente.
- Descoberta: duração real, progresso e histórico persistido visíveis; limite de 2.000 arquivos explicitado no aviso parcial quando atingido. Cancelamento mantém o inventário anterior. Não há porcentagem inventada para varredura sem total conhecido.
- `renderer/` continua sem `innerHTML` para metadados locais. CSP, sandbox, contextIsolation, schemas IPC e backend não mudaram. Nenhuma dependência foi instalada.

Validação: `node --test` 147/147; lint 31 arquivos; `git diff --check` limpo; benchmark e Electron real passaram. Electron: busca, compartilhados, ordenação, detalhe por teclado/foco, persistência após reinício, monitor liga/desliga, opção automática, sandbox e ausência de overflow horizontal nas larguras internas 344, 444, 752, 884, 1008 e 1424 px (janelas solicitadas 360, 460, 768, 900, 1024 e 1440 px). Capturas em `evidence/etapa-04/`.

Benchmark 2.000 recursos sob o mesmo script: antes 1.147/67 ms (frio/quente), depois 1.394/66 ms; o backend não mudou e o tempo frio variou com o ambiente. Electron nesta execução: 1.307 recursos, 1.251 arquivos lidos, 82 caminhos ignorados, inventário parcial; filtro 5,4 ms; 2.448 nós DOM; CPU principal 0 ms com monitor ligado e 15 ms ocioso em janelas de 3 s; conjunto de trabalho total 605 MiB. O registro anterior de 539 MiB usou outra amostra e topologia, então não estabelece regressão. Não há baseline comparável de DOM e latência do filtro da Etapa 03.

Para a Etapa 05, sem implementação nesta etapa: varredura global retomável além do limite de 2.000 arquivos; política de retenção do histórico em disco; classificação de compartilhados por identidade semântica; revogação durante escaneamentos concorrentes; tradução local opt-in; otimização de RAM com perfis equivalentes; assinatura Authenticode para distribuição.

# Etapa 05 — engenharia e segurança (2026-12-11)

Checkpoint local da Etapa 04: `1b0340c feat(maestro): refine discovery experience and resource library`, baseado em `0df8c2a`. As capturas em `evidence/etapa-04/` mostram caminho pessoal e ficaram fora do Git. Neste registro inicial, a Etapa 05 ainda estava sem commit.

- Varredura completa confirmada em diálogo nativo, em lotes de até 2.000 arquivos e 64 MiB, com fila, índice, diretórios visitados e arquivos lidos em checkpoint persistido. A interface pausa, retoma e descarta; o Electron retomou após reinício. Cancelamento não publica o lote. O inventário final só é gravado quando a travessia termina. Projetos são revalidados na retomada; revogação ativa cancela e remove o checkpoint. Conteúdo encontrado não é executado.
- Cobertura: raízes de discos retornadas pelo sistema e caminhos reconhecidos pelos adapters, sob exclusões de segurança, profundidade, limites de itens/diretórios, acesso e links. O resultado registra `skipped`, cobertura e estado parcial; não promete exaustividade. A API atual de enumeração de letras não comprova se uma unidade é local ou mapeada; essa distinção ainda precisa ser endurecida antes de afirmar cobertura de todos e somente os discos locais.
- Duplicata e compartilhado passam a exigir tipo, nome e SHA-256, evitando coincidência nominal. Corrigido o descarte de descrições que apenas citavam “token” ou “secret”: 14 descrições inferidas em 468 Skills reais caíram para 2, ambas contendo URL e mantidas fora por prudência. Correções manuais continuam aplicadas. Ollama local não foi ativado: endpoint/modelo e privacidade exigem configuração opt-in; o app continua funcional sem IA, sem instalação nem APIs externas.
- Checkpoints e histórico têm leitura limitada, recusa de links/hardlinks e gravação por arquivo temporário exclusivo, `fsync` e renomeação. Histórico limitado a 10.000 entradas e 4 MiB. Arquivo malformado ou checkpoint com caminho fora das raízes é recusado. Persistem riscos normais de corrida entre validação e leitura e de durabilidade em queda de energia no Windows; não há alegação de transação perfeita.
- CSP, sandbox, contextIsolation, esquemas IPC e bloqueios de instalação/restauração/perfis foram revisados e testados; não houve relaxamento. `package.json` agora permite o Electron 45.6.0 efetivamente fixado no lockfile. Versão 1.6.3, ASAR, fuses, NSIS, validação de assinatura de atualização e `forceCodeSigning` mantidos; `dist/` intacto.

Validação final, cada comando isolado: `node --test` **152/152, exit 0**; `node scripts/lint.js` **31 arquivos, exit 0**; `git diff --check` **exit 0**; `node scripts/discovery-benchmark.js` **exit 0**; `node scripts/discovery-runtime-check.js` **exit 0**. O último usou Electron real fora do AppContainer do Codex por ACL local preexistente, sem modificar a ACL. Validou sandbox, busca/filtros, foco por teclado, monitor, opção automática, persistência, seis larguras internas de 344 a 1424 px sem overflow, checkpoint de 2.000 arquivos e retomada até 2.178. Operações que modificam Skills foram cobertas por fixtures isoladas nos testes, não em dados reais.

Benchmark sintético desta execução: 2.000 recursos, frio 1.046 ms/quente 67 ms; 4.100 recursos, frio 2.881 ms em três lotes/quente 310 ms em um lote. Cache quente conta zero leituras de arquivos. Frio/quente referem-se ao cache do Maestro, sem limpeza do cache do Windows. A Etapa 04 mediu 1.147/67 ms em 2.000 recursos sob outra execução; isso não estabelece ganho. No Electron real, filtro 9,4 ms para 1.310 itens (Etapa 04: 5,4 ms em outra amostra); heap do renderer 14 MiB e DOM 2.442 nós estáveis. Processos após varredura: principal 209 MiB de working set/170 MiB privados, renderer 165/105, GPU 104/135, auxiliar 52/12; total 532 MiB. Oito varreduras quentes repetidas elevaram o total de 530 para 555 MiB e o renderer de 165/105 para 192/131 MiB, enquanto heap e DOM permaneceram estáveis. A causa não foi isolada; nenhuma otimização de RAM ou virtualização é reivindicada.

Pendências: diferenciar unidades locais de mapeadas na enumeração, investigar crescimento nativo do renderer com perfilamento mais longo e condições equivalentes, configurar tradução local apenas mediante escolha explícita, e obter certificado Authenticode válido para qualquer distribuição. As skills locais `verification-before-completion` e `spec-security-review` citadas em `CLAUDE.md` não estavam disponíveis; a revisão foi feita por inspeção, testes, benchmark e Electron real.

## Finalização técnica da Etapa 05 (2026-12-11)

- No Windows, a classificação vem de `System.IO.DriveInfo` (tipo do sistema operacional) por comando fixo, sem conteúdo descoberto como argumento. Unidades fixas (3) e removíveis (2) são candidatas; unidades de rede (4), ópticas e tipos desconhecidos são omitidos e registrados. Acesso à raiz é testado depois da classificação. Uma falha de enumeração interrompe a varredura em vez de adivinhar. A retomada reconsulta as unidades; checkpoint com raiz que deixou de ser elegível é recusado. Fixture cobre fixa, removível, rede, desconhecida, duplicata e resposta inválida, sem acesso a compartilhamento real. No host de validação, retornaram C: e D:.
- Sonda prolongada no Electron real: após 8 varreduras, 566 MiB de working set total e 138 MiB privados no renderer; após 10 s ociosos, 427/67 MiB. Dezesseis leituras do inventário por IPC, sem nova varredura, elevaram para 478/113 MiB; após 10 s ociosos, 442/75 MiB. Após 16 varreduras adicionais (24 no total), 547/114 MiB; depois de mais 10 s, 546/115 MiB. Heap JS (14 MiB) e DOM (2.442 nós) ficaram estáveis; GPU e auxiliar não cresceram. Isso comprova alocação transitória associada também ao tráfego IPC, mas não prova vazamento nem a causa da retenção final. Nenhuma coleta forçada, virtualização ou ajuste de segurança foi introduzido.
- Verificação final separada: `node --test` **154/154, exit 0**; `node scripts/lint.js` **32 arquivos, exit 0**; `git diff --check` **exit 0**; `node scripts/discovery-benchmark.js` **exit 0** (2.000 recursos: 1.080/73 ms frio/quente; 4.100: 2.308 ms em três lotes / 156 ms quente); `node scripts/discovery-runtime-check.js` **exit 0** (sandbox, foco, seis larguras, persistência, checkpoint após 2.000 e retomada até 2.178 arquivos). Resultados de memória variam entre inicializações: a execução final de oito varreduras passou de 570 para 598 MiB com GPU em 137 MiB; não é uma comparação antes/depois da alteração de discos.
- Distribuição permanece bloqueada: obter certificado Authenticode válido para o publicador, configurar as credenciais de assinatura no ambiente de build, assinar e verificar app, helper e instalador, e validar assinatura das atualizações. Nenhum build de distribuição, alteração em `dist/`, push, deploy ou release foi feito. As duas descrições que contêm URL continuam bloqueadas.

## 2.0.1 — revisão técnica (2026-12-25)

Delta sobre `517fe1e`. Detalhes em `CHANGELOG.md` e `SECURITY-P0.md`.

- Varredura real (somente leitura) antes → depois: 52.428 → 62.413 pastas; 4 → 7 lotes; 19 → 33 s; 7.008 → 6.826 recursos; 2.790 → 2.713 cópias; instalados 2.878 → 1.910; plugins 594 → 412; omissões por "itens demais" 0.
- Interface (`node scripts/discovery-scale-check.js`, dados sintéticos): 7.000 / 10.000 / 20.000 itens carregam em 0,8 / 1,4 / 2,6 s; busca até 62 / 77 / 125 ms, filtro até 24 ms e paginação até 83 ms; cerca de 6 mil nós no DOM após dez páginas. Antes de desligar no script o cálculo de janela encoberta do Windows, as medições travavam esperando um quadro.
- Inventário e checkpoint gravados antes desta revisão mantêm os rótulos antigos até a próxima varredura completa.
- Continua aberto: um plugin com vários manifestos (`.claude-plugin`, `.codex-plugin`...) conta uma vez por manifesto; instalação só é comprovada pelo registro do Claude Code.
