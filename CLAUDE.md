# Maestro — regras do projeto

Este arquivo é lido automaticamente em toda sessão. O estado atual da segurança fica em `SECURITY-P0.md`, que deve ser atualizado a cada etapa concluída.

## Roadmap (ordem obrigatória)

1. Auditoria inicial — concluída. Use o relatório existente; não refaça.
2. Security Foundation (P0) e estabilização P0.1 — concluídas para desenvolvimento. Distribuição bloqueada até assinatura Authenticode válida. Estado em `SECURITY-P0.md`.
3. Discovery Engine — P1.1–P1.4 implementadas; P1.5 validada para desenvolvimento, com bloqueios de pacote em `SECURITY-P0.md`.
4. Varredura completa do computador
5. Descoberta de agentes e plugins
6. Maestro Shield — P2.1 (núcleo fail-closed, sem scanner de produção) implementada para desenvolvimento; P2.2/P2.3 pendentes.
7. Integração Cisco e NVIDIA
8. Quarentena e monitoramento
9. Redesign e animações
10. MCP Manager
11. Agent Builder
12. Workspaces
13. Analytics
14. Auditoria independente
15. Testes finais e publicação

Trabalhe só na fase indicada no pedido. Ao terminar, pare e pergunte se pode seguir. Não avance sem aprovação explícita.

## Restrições permanentes

- Não reabilite instalação, importação ou atualização de Skills sem análise obrigatória aprovada.
- Não execute conteúdo de Skills ou agentes.
- Não instale dependências sem perguntar antes.
- Não implemente fases posteriores à atual. Não integre Cisco, NVIDIA ou outros fornecedores externos antes da fase própria.
- Não faça push, release, publicação nem alteração de design sem pedido explícito.
- Preserve dados e alterações locais. Não apague nada sem autorização explícita, nem dados existentes sem política de retenção aprovada.
- Não substitua os artefatos em `dist/`, que estão sem assinatura.
- Não remova testes nem reduza assertions para obter aprovação.

## Verificação

- Não declare nada concluído sem rodar os comandos e mostrar a saída real.
- Antes de declarar concluído, use a skill `verification-before-completion`.
- Ao revisar mudanças de segurança, use a skill `spec-security-review` (somente leitura).
- Não diga que TOCTOU foi eliminado, nem que uma transação é segura no Windows, sem evidência nativa.
- Se algo exigir módulo nativo ou dependência nova, pare e pergunte.

## Fase P0 — histórico das pendências tratadas

1. Windows: handles reais, junctions/reparse points, hardlinks e TOCTOU em cópia, movimentação, exclusão e promoção. Documente o que não pode ser garantido.
2. Transações: staging, journal durável, promoção atômica, recovery e rollback. Teste falhas em cada fase. No Windows, sem promoção sem primitivo nativo confiável.
3. IPC: schema por canal com allowlist de propriedades, tipos e limites. Teste entradas inválidas em cada canal. Mantenha sandbox, contextIsolation e CSP.
4. Processos: encerramento da árvore após timeout ou cancelamento. Teste descendentes sem executar Skills reais.
5. Recursos: quota global em bytes para backups e retenção limitada e segura de logs, sem exclusão automática.
6. Electron: teste verificável do app empacotado (Fuses e ASAR). Guarda de Authenticode sem certificados fictícios.
7. Scanner: estados pending, approved, rejected e inconclusive. Falha, timeout, resposta inválida ou scanner ausente bloqueiam. Se já existir `main/scanner.js` ou `test/scanner.test.js`, revise antes de criar outro.
8. Atualize `SECURITY-P0.md` e rode a suíte completa e o lint.

## Entrega ao fim de cada fase

- Arquivos alterados.
- Saída real dos testes e do lint.
- O que está concluído, o que está pendente e o que não pode ser garantido no Windows.
- Pergunta objetiva: posso seguir para a próxima fase?
