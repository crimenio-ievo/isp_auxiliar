# Mapa — Fase A: ponto de partida para o Claude Code (2026-11-24)

Esta pasta traz para o servidor o que foi decidido no chat de concepção (claude.ai, projeto "iEvo / Provedor").
Marcação: **FATO** (visto no código, no banco ou dito pelo usuário) · **OPINIÃO** (recomendação) · **HIPÓTESE** (validar).

## Ordem de leitura
1. Este arquivo.
2. `01_handoff_v4.md`: decisões do mapa e do editor da caixa (§2 decisões firmes; §7 e §8 editor aprovado e correções de modelo).
3. `02_levantamento_servidor_2026-11-24.md`: o que existe hoje no .89 (código e banco).
4. `03_visao_equipamentos.md`: site com vários diagramas, catálogo e splitter desbalanceado.
5. `04_fases_mvp.md`: fases A/B/C e o que **não** fazer agora.

## Situação (FATO, 2026-11-24)
- **Produção (.86) não tem mapa.** A telemetria já está em produção. A do .89 ficou parada **de propósito** (temporária, para reativar se precisar): **não investigar**.
- O `main`, em `/var/www/html/_isp_auxiliar_unificacao` (testes.ievo.com.br), já tem `/mapa`:
  - `modules/isp_map/isp-network-map.html` (3514 linhas) e `modules/isp_map/diagram.js`;
  - `MapController`, com nós, links, portas, import KML/KMZ, splitter balanceado e desbalanceado, e DIO;
  - migrations 019, 020 e 021.
- O banco do .89 só tem dado de teste e recebe as suítes `tests/map/`. **Não é lugar para cadastrar a rede real.**
- **A rede da IEVO não existe em KMZ/Google Earth.** O usuário vai cadastrar caixas e ligações **à mão, no mapa já funcionando, direto na produção**. Por isso o mapa precisa ser bom para cadastro manual antes de qualquer outra coisa.
- Os mockups v0 a v3 estão em `/var/www/html/_isp_auxiliar_mockup_mapa/mockups` (http://192.168.23.89:8090/mapa-v3.html). São especificação, não código a copiar. O usuário acha o mapa v3 confuso.
- O **editor da caixa** (fibra a fibra) foi aprovado como especificação da **Fase C**: **não implementar agora**.

## Objetivo da Fase A (ajustado ao cadastro manual)
Mapa em produção que permita ao usuário cadastrar a rede real sozinho:
1. Criar, editar e mover POP, CTO e CEO sobre o satélite, com nome/código e capacidade.
2. Criar cabo entre caixas desenhando o traçado no mapa, com tipo (nº de fibras), comprimento calculado pelo traçado e situação projeto/ativo.
3. Ao clicar no site (POP), listar os itens dele (OLT, DIO, splitters, CTO no mesmo ponto).
4. Splitters dentro da caixa (balanceado e desbalanceado) e **potência estimada por caixa** ao longo da cascata. É pedido do usuário: entra se o plano mostrar que cabe; senão, logo depois.
5. Técnico: só leitura. Celular: só consulta.
6. Backup do mapa em produção e forma de reverter o deploy.

**Fora da Fase A:** emendas fibra a fibra, editor da caixa, tubos, rack, CEO com bandejas.

## Regras (não mudam)
- Trabalhe em `_isp_auxiliar_unificacao` (`main`). Confira com `git worktree list` antes de orientar caminhos.
- **Nunca** crie worktree, branch, pasta de projeto ou cópia do sistema sem ordem explícita do usuário.
- Nunca `git add -A`. Adicione arquivo por arquivo. Sem push, merge ou force sem ordem dele.
- Não crie usuário de teste. Não imprima segredos.
- Nunca `rm -rf` em worktree.
- Promover à produção (.86) **só com confirmação explícita** dele, com backup e rollback descritos antes.
- Antes de mudar código existente, entenda o que já funciona e preserve. Prefira passos pequenos, testáveis e reversíveis. Não reescreva o mapa do zero.
- Avise antes de execução custosa e recomende modelo e esforço.
- Relatórios curtos, em português, separando FATO, HIPÓTESE e NÃO ENCONTRADO.
- Critério de aceite: **menos superfície**, não mais.

## Primeira tarefa: plano, sem código
Ver o prompt de início, que o usuário vai colar. Resumo: ler os docs e o `/mapa` atual, testar no site de testes o que já atende aos 6 itens acima, juntar os pontos de confusão que o usuário mostrar, e propor o **plano mínimo da Fase A** em `docs/mapa_fase_a/PLANO_FASE_A.md`, com o caminho até a produção. Nenhuma alteração de código até ele aprovar.
