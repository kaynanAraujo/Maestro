# Novidades do Maestro

## 2.0.1 — 25/12/2026

- Novo visual, com menos texto e hierarquia mais clara. Cada ferramenta tem sua cor.
- "Skills e agentes" reúne a antiga Biblioteca e a tela de Skills do Claude Code, em cards ou lista. Os detalhes abrem num painel lateral.
- "Escanear todo o computador" continua sozinho pelos lotes de 2.000 arquivos, com pausa, cancelamento e retomada.
- A Descoberta mostra progresso estimado, discos, lotes e um relatório pesquisável do que ficou de fora e por quê.
- "Instalado" agora vale só para recursos em caminhos da própria ferramenta; o que é achado pelo disco aparece como "Descoberto".

## 2.0.0 — 13/12/2026

- Biblioteca unificada de Skills, agentes, MCPs, plugins e comandos de Claude Code, Codex, VS Code/Copilot, Cursor, Gemini CLI e OpenCode, com busca, filtros, ordenação, detalhes e indicação de duplicatas.
- Varreduras rápida, incremental, personalizada e completa. A completa examina unidades locais acessíveis em lotes, mostra progresso e resultado parcial e pode ser retomada após reiniciar.
- Inventário, histórico, cache e correções manuais persistentes; descoberta automática e monitoramento opcionais.
- Novo painel e identidade visual para Maestro, Claude Code e Codex, com layout responsivo e suporte a movimento reduzido.
- Descrições e orientações de uso locais em português quando geradas pelo aplicativo; metadados originais são preservados sem tradução integral.
- Inicialização local corrigida para `ELECTRON_RUN_AS_NODE`; pastas auxiliares `.trash`, `learned` e `synced` sem manifesto deixam de gerar avisos indevidos.
- Descoberta passiva e proteções de Electron mantidas. Instalação, importação, atualização e restauração de Skills seguem bloqueadas sem scanner aprovado. A distribuição do EXE 2.0.0 depende de assinatura Authenticode válida.

## 1.6.3 — 23/11/2026

- Primeiro instalador preparado para distribuição pública pelo GitHub Releases.
- Instaladores sem configuração de atualização automática agora mostram instruções para atualizar manualmente, em vez de um erro de arquivo ausente.
- A verificação de atualizações de Skills distingue instalações antigas sem versão de referência de arquivos modificados localmente.

## 1.6.2 — 22/11/2026

- O botão Atualizar de uma Skill aparece somente quando há uma atualização confirmada.
- Falhas na verificação das Skills agora são mostradas no painel.

## 1.6.1 — 22/11/2026

- Corrigido o menu de modo das Skills e preparado novo instalador para Windows.

## 1.6.0 — 22/11/2026

- Verificação automática de atualizações ao iniciar e seção Atualizações em Configurações.
- Download e instalação de novas versões somente após confirmação do usuário.
- Publicação de instaladores assinados pelo GitHub Releases.

## 1.5.0 — 22/11/2026

- Interface redesenhada com grade responsiva de até cinco colunas, controles alinhados e descrições em português em destaque.
- Tipografia IBM Plex Sans local, contraste e foco de teclado aprimorados em todas as telas.
- Janela maximizada ao abrir e rodapé sempre visível fora da área de rolagem.

## 1.4.0 — 22/11/2026

- Categorias automáticas e editáveis para skills, com filtro no painel.
- Preenchimento local de finalidade e momento de uso a partir do SKILL.md, preservando anotações manuais.
- Migração do catálogo com backup e indicação de campos que precisam de revisão.

## 1.3.0 — 22/11/2026

- Corrigido o botão Cancelar da janela Adicionar skill: fecha sem validar os campos.
- Instalação de skills de repositórios HTTPS confiáveis direto no aplicativo, com prévia, log, cancelamento e histórico.
- Domínios confiáveis configuráveis e lista de instalações recentes.

## 1.2.1 — 22/11/2026

- Corrigido o painel vazio causado por declarações repetidas no JavaScript da interface.
- Versão e data do build visíveis no rodapé e em Configurações.
- Diagnóstico copiável e migração versionada dos dados com backup.
- Instalador passa a incluir o número da versão no nome.

## 1.2.0 — 22/11/2026

- Detecção automática de skills instaladas com o aplicativo aberto ou fechado.
- Etiqueta NOVA, avisos para pastas incompletas e cards para skills removidas por fora.

## 1.1.0 — 22/11/2026

- Novo ícone com monograma M.
- Comandos de chamada nos cards e detalhes, com cópia e Guia de comandos.

## 1.0.0 — 22/11/2026

- Primeira versão do aplicativo de desktop para Windows.
- Catálogo, modos, anotações, perfis, backups e instalador.
