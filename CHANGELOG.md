# Histórico de mudanças

## 2.0.1 — 25/12/2026

### Revisão técnica (limites, retomada e classificação)

- O teto de 10.000 recursos passou a 50.000 e continua relatado como omissão quando atingido. Pastas com mais de 500 itens deixam de ser descartadas: o teto por pasta é 100.000 e o processamento é retomável. Cada lote também para em 10.000 pastas, para gravar o progresso.
- O estágio dos caminhos declarados retoma no lote seguinte em vez de ser cortado em 2.000 arquivos.
- Ao reiniciar com uma completa pausada, a biblioteca mostra o que já foi descoberto sem sobrescrever o inventário válido. O inventário final é gravado antes de apagar o checkpoint. Cada lote envia à interface só os recursos novos.
- Instalação: o registro do Claude Code prova o que está instalado; catálogo de marketplace, cache, pasta temporária, lixeira e backup aparecem como armazenados. Nas cópias idênticas, o original é a cópia declarada ou instalada.
- `package.json` interno de plugin deixou de contar como plugin.

### Interface

- Menu reduzido a sete telas. A tela "Skills do Claude Code" foi incorporada a "Skills e agentes"; modo, anotações, categoria e remoção ficam no painel lateral, só para skills gerenciadas.
- Grade de cards paginada em 60, com visualização em lista, filtros por ferramenta, tipo, categoria, escopo e status, filtros recolhíveis e busca por várias palavras.
- Animações em CSS (transform e opacity), sem dependência nova; `prefers-reduced-motion` respeitado.

### Descoberta

- A varredura completa continua os lotes no processo principal até esgotar a fila, o usuário pausar ou cancelar, ou um lote não avançar. O checkpoint é relido e revalidado a cada lote; o histórico recebe um resumo por execução.
- Omissões além de 40.000 viram contagem por motivo, para não invalidar o checkpoint.
- Recursos achados só pela caminhada no disco são marcados como tal. A categoria passa a ser inferida pelo catálogo local em vez de repetir o tipo.

## 2.0.0 — 13/12/2026

### Empacotamento pessoal

- `dist:local` gera EXE e instalador Windows sem assinatura em `dist-local/`, identificados como locais e sem publicação ou feed de atualização. O helper nativo é excluído, bloqueando operações de arquivo que dependem dele no Windows. `dist` continua exigindo Authenticode e verificação de assinatura do aplicativo, helper e instalador.

### Descoberta e classificação

- Biblioteca unificada de Skills, agentes, MCPs, plugins e comandos para Claude Code, Codex, VS Code/Copilot, Cursor, Gemini CLI e OpenCode.
- Varreduras rápida, incremental, personalizada e completa. A completa considera unidades fixas e removíveis acessíveis, omite rede e tipos desconhecidos, trabalha em lotes de até 2.000 arquivos e permite pausa, cancelamento e retomada por checkpoint após reiniciar.
- Progresso, inventário parcial e motivos de omissão visíveis. Cache, inventário, histórico e correções manuais persistentes.
- Separação entre origem, compatibilidade, estado no disco e instalação efetiva. Identificação de duplicatas, compartilhamentos, backups e escopos.
- Resumos e descrições extraídos de metadados ou inferidos localmente; finalidade, orientação de uso e categorias. Orientações geradas em português brasileiro e filtro de indícios de segredos.

### Experiência visual

- Painel de métricas e alertas, busca e filtros combináveis, ordenação, modos compacto e detalhado, painel de procedência e cópia de informações.
- Identidade visual azul metálico do Maestro, laranja e cobre de Claude Code, grafite e prata de Codex. Layout validado entre 360 e 1440 px, acessibilidade por teclado e suporte a movimento reduzido.

### Segurança e estabilidade

- Descoberta passiva, sem executar conteúdo encontrado. CSP, sandbox, `contextIsolation`, validação de IPC, limites de leitura e revogação de projetos mantidos.
- Inicialização local corrigida quando a sessão herda `ELECTRON_RUN_AS_NODE`; `.trash`, `learned` e `synced` sem manifesto na raiz deixam de gerar avisos indevidos.
- Harness Electron prolongado instrumentado e com prazo global calculado dos limites das operações, sem ampliar os limites do scanner.

### Validação e limites

- 157/157 testes; lint em 33 arquivos; Electron real aprovado, com 24 varreduras em 207 s e retomada da varredura completa de 2.000 para 2.212 arquivos. Na revalidação final, oito varreduras e a retomada passaram novamente. Benchmark final: 2.000 recursos em 1.184/90 ms e 4.100 em 2.306/214 ms, frio/quente, em árvores controladas; tempos variam entre execuções.
- Cobertura parcial é possível. Tradução integral dos metadados não está disponível. O consumo de memória em varreduras repetidas permanece em observação.
- **Distribuição bloqueada:** faltam certificado e configuração Authenticode para assinar e validar aplicativo, helper e instalador. Nenhum EXE 2.0.0 é publicado por este registro.

## 1.6.3 — 23/11/2026

- Preparação do instalador NSIS e tratamento de atualização manual quando não há feed configurado.
