# Prompt de início — Fase A do mapa (colar no Claude Code)
Modelo recomendado: **Opus, esforço alto** (planejamento). Na execução das etapas aprovadas: **Sonnet, esforço médio**.

```
Você vai planejar a Fase A do mapa do ISP_Auxiliar. NESTA TAREFA NÃO ALTERE CÓDIGO NEM BANCO.

CONTEXTO
Leia, nesta ordem, os arquivos em /var/www/html/_isp_auxiliar_unificacao/docs/mapa_fase_a/:
00_LEIA_PRIMEIRO.md, 01_handoff_v4.md, 02_levantamento_servidor_2026-11-24.md,
03_visao_equipamentos.md, 04_fases_mvp.md. O 00 tem o objetivo e as regras; siga as regras.

PASSO 0 (só se existir mapa_fase_a.zip nessa pasta)
Descompacte o zip na própria pasta, confira que os 6 arquivos .md estão lá e apague só o zip.

O QUE FAZER
1. Rode `git worktree list` e `git status` em _isp_auxiliar_unificacao. Confirme que está em main e
   diga se há alterações pendentes (não mexa nelas).
2. Entenda o /mapa atual: modules/isp_map/isp-network-map.html, diagram.js, MapController e rotas.
   Leia por partes; não despeje o HTML inteiro. Faça um mapa das funções: criar/editar/mover nó,
   criar cabo e traçado, splitter/DIO, potência, permissões (gestor × técnico), celular.
3. Para cada um dos 6 itens do "Objetivo da Fase A" (arquivo 00), classifique:
   JÁ FUNCIONA (como verificou) · FUNCIONA COM AJUSTE (qual) · NÃO EXISTE (o que falta).
   Para verificar no navegador, use testes.ievo.com.br com o login que eu fornecer na hora.
   Não crie usuário de teste. Se não puder testar algo, diga que não testou.
4. Compare com as decisões firmes do 01_handoff_v4.md §2 (árvore no painel direito, navegar é
   leitura, marcador claro com contorno escuro etc.) e com o mockup v3
   (/var/www/html/_isp_auxiliar_mockup_mapa/mockups/mapa-v3.html, só leitura). Aponte onde o /mapa
   atual diverge e se a divergência ATRAPALHA O CADASTRO MANUAL ou é só visual.
5. Eu vou mostrar capturas do que me confunde no mapa. Se eu ainda não tiver mostrado quando chegar
   aqui, pare e me peça antes de fechar o plano.
6. Caminho até a produção (.86), só descrevendo, sem executar: quais migrations o mapa precisa,
   como fica a permissão, backup do banco antes, como reverter, e o que confirmar no .86 que não
   dá para ver daqui.

ENTREGA
Escreva docs/mapa_fase_a/PLANO_FASE_A.md com:
- diagnóstico dos 6 itens (FATO / HIPÓTESE / NÃO TESTADO);
- etapas pequenas, em ordem, cada uma com: objetivo, arquivos tocados, risco, como testar,
  como reverter, modelo e esforço recomendados;
- o que fica fora da Fase A;
- perguntas que só eu posso responder.
Critério: menos superfície, reaproveitar o que já funciona, não reescrever o mapa.
Não faça commit. No fim, me mostre um resumo de até 15 linhas e aguarde minha aprovação.
```
