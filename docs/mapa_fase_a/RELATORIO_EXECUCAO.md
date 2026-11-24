# Relatório de execução — Fase A do novo /mapa (servidor de testes .89)

Execução autônoma iniciada em 2026-11-24, no `main` de `/var/www/html/_isp_auxiliar_unificacao` (commit inicial `4f5d8b8`).
Marcação: **FATO** (observado/testado) · **NÃO TESTADO** · **DECISÃO** (tomada sozinho; ver também PLANO §12.2).

## Resumo

- O `/mapa` do .89 agora é o front novo (ESPEC rev. 4): foco com trilha até a OLT, edição inline com autosave e desfazer, sangria, reservas presas ao cabo, ponta solta, consulta, modo técnico e diagrama da caixa persistido (trava, rascunho e "Salvar alterações?").
- Backend com código automático, rotas, áreas, histórico com desfazer, medição, pendência e leitura do técnico; migrations 049–051 aplicadas **só no .89**, com DOWN testado.
- A potência prevista bate com a do protótipo nas 19 CTOs da demonstração (diferença < 0,01 dB).
- Não houve push, deploy, mudança no .86/.88, na OLT ou na coleta, nem usuário de sistema ou de banco criado. Nenhuma tabela de clientes, financeiro, usuários ou telemetria foi alterada (`net_devices` só foi lida; o seed preserva os nós referenciados por ela).

## A1 — Baseline

- FATO: `git worktree list` confirmou o `main` neste caminho; `git status` só mostrava `docs/mapa_fase_a/` não rastreado.
- FATO: o dump antes de qualquer mudança no banco ficou em `/root/backup_mapa_20261124_2058.sql.gz`, com `audit_logs`, `map_links`, `map_nodes` e `map_ports` (verificado com `gzip -t` e `-- Dump completed`).
- FATO: banco `isp_auxiliar` com migrations até a 048 aplicadas. Mapa com 8 nós (1 POP, 3 CTO, 1 CEO, 3 OLT), 49 portas e 4 links; 572 linhas em `audit_logs`; nenhuma chave `map.*` em `provider_settings`.
- FATO: `GET /api/mapa` responde 200 para gestor (chaves `nodes, ports, links, defaults, routing`), **403 para técnico** e 302 sem sessão.
- FATO: `bash tests/map/run_all.sh` deu 28 suítes ok e 1 falha antiga: `suite_tx.php` espera `data.defaults` sem a chave `map.cable.slack_pct`, que entrou depois. É expectativa desatualizada, não regressão; corrigida na A3.
- DECISÃO D1: não criei banco de teste separado, porque exigiria GRANT. As suítes rodam no banco do .89 após o dump.
- DECISÃO D2: o /mapa atual não usa Leaflet (FATO); o novo front usa o mesmo renderizador próprio de tiles.

## A2 — Migrations aditivas (049, 050, 051)

- `049_map_fase_a_modelo.sql`: `map_routes` (código, nome, cor) + `map_links.route_id`; `map_areas` hierárquica (`parent_area_id`) + `map_nodes.area_id`; `map_links.code/description`; pontas anuláveis (`from_node_id`/`to_node_id` NULL) + `from_lat/lng`, `to_lat/lng`; `revision` em nós, portas e links; código único por provedor+tipo (`map_nodes.code_key` gerada, sem splitter) e por provedor no link; `map_code_sequences`; `map_link_reserves` (t 0..1, metros, rótulo, `legacy_json`); parâmetros do mapa em `provider_settings` (decisão 6 e máscaras de código).
- `050_map_fase_a_historico_campo.sql`: `map_history` (grupo, seq, ator, ação, entidade, before/after, `undo_of`, `undone_by`); `map_measurements` (valor, data, caixa, porta do splitter); `map_field_issues`.
- `051_map_fase_a_diagrama.sql`: `map_fiber_connections`, `map_diagrams` (layout publicado + revisão), `map_diagram_drafts` (único por provedor+caixa+ator), `map_diagram_locks` (uma por caixa).
- DOWN: `scripts/rollback_051…`, `rollback_050…` e `rollback_049…`, nessa ordem. O 049 tem pré-condição (nenhum cabo com ponta solta) e devolve as reservas para `path_json.reservas` (usa `legacy_json` quando existe).
- FATO testado: UP → DOWN (051, 050, 049) → UP no banco do .89, sem erro. No DOWN, a reserva voltou a `path_json`, as tabelas novas sumiram e `from/to` voltaram a NOT NULL.
- Conversão das reservas: `scripts/map_convert_reserves.php` (simulação por padrão; grava com `--aplicar`; idempotente). No .89 havia 1 cabo (#427) com 2 reservas: a que tinha `pos` virou t=0,6113 (a 0 m da linha); a antiga sem `pos` ficou com t NULL (vale no total, sem posição). Uma segunda execução encontrou 0 cabos.
- FATO: as suítes PHP antigas seguem passando, exceto a expectativa já desatualizada de `suite_tx` (agora também com 0,35 dB/km); corrigida na A3.
- Entre A2 e A4, o front antigo deixa de desenhar reservas, porque elas saíram do `path_json`. É aceitável: ele é substituído na A4.

## A3 — Backend

- Novos: `MapHistory` + `MapChangeGroup` (histórico com antes/depois completos e desfazer), `MapCodes` (código sequencial por tipo e provedor, em transação, com máscara de `map.code.masks`), `MapOpsController` (rotas, áreas, reservas, registro, desfazer, medição, pendência).
- Alterados: `MapController`, para leitura do técnico, código automático, revisão (409), histórico em toda escrita, ponta solta, troca de ponta para qualquer caixa/site, duplicidade por porta, CTO/CEO dentro de POP, "remover e soltar cabos", sangria `POST /api/mapa/links/dividir`, tipo `cordao`, DIO com cordão + cabo e catálogo completo de desbalanceados. Também `MapRepository` (colunas novas e `revision = revision + 1` em toda atualização), `LocalRepository` (flag aditiva `is_technician` no perfil de acesso) e `routes.php` (15 rotas novas).
- Desfazer: só o grupo mais recente do próprio ator; recusa (409) se o estado atual da entidade difere do "depois" gravado ou se há alteração posterior não desfeita. A aplicação segue uma ordem que respeita as FKs: apagar folhas criadas → recriar pais → recriar folhas → restaurar alterados → apagar pais criados. Edições seguidas do mesmo campo de texto, pelo mesmo ator, em até 90 s, viram uma entrada só.
- Regras novas registradas no PLANO §12.2 (D3–D9). A duplicidade só conflita quando os dois cabos do mesmo par/tipo estão sem porta nenhuma.
- Testes: `tests/map/suite_fase_a.php` (78 verificações) cobre código, ponta solta, troca de ponta, duplicidade por porta, CTO no POP, técnico (GET 200; 13 comandos de topologia → 403; medição/pendência 200; sem CSRF 419), revisão 409, registro e desfazer (inclusive bloqueio quando outro gestor alterou depois), remover e soltar cabos com desfazer, reservas com t e inversão (t → 1 − t), sangria (tudo-ou-nada com falha simulada no meio, -A/-B, traçado, rateio do manual, reservas, desfazer, encaixar caixa existente), DIO, cordão, cascata, rotas e áreas.
- Suítes antigas atualizadas onde a regra mudou de propósito: `suite_links.php` (troca de ponta e tipo de fibra), `suite_links_1d.php` (idem), `suite_passive.php` (25/75 passou a ser válido; portas do splitter externas), `suite_site.php` (CTO dentro de POP) e `suite_tx.php` (expectativa antiga). `tests/map/safety.php` também limpa histórico, medições e pendências das sessões fictícias e restaura `map_code_sequences`.
- FATO: as 9 suítes PHP passam (305 verificações) e não sobra fixture.

## A4 — Novo front do /mapa

- `GET /mapa` agora serve `modules/isp_map/mapa.html` (decisão 1: mesma rota e mesmas permissões base, com leitura também para o técnico). Os assets saem de `GET /mapa/js/{arquivo}`, só para quem lê o mapa, com lista fechada de arquivos: `modules/isp_map/mapa/app.js`, `app.css`, `power.js` e `diagrama.js`. O front antigo (`isp-network-map.html`, `diagram.js`) ficou fora do caminho; a remoção do código morto ficou para a A8.
- Sem dependência nova (D2): renderizador Web Mercator próprio, com os mesmos tiles do /mapa antigo (satélite Esri, satélite + ruas, OSM, sem fundo) e overzoom.
- Implementado conforme a ESPEC rev. 4 e o protótipo:
  - topo com busca única (CTO/CEO/POP/torre/OLT/PON/cabo/rota/área/coordenada decimal, DMS ou link do Google), "↶ Desfazer (n)", Consulta e selo do técnico;
  - barra esquerda com 5 grupos e submenus (Selecionar · Ponto ▸ CTO/CEO/Reserva · Ligação ▸ Fibra/Ethernet/Rádio · Site ▸ POP/Torre · Área), Esc volta e atalhos V/C/E/R/F/P/A;
  - foco com o resto esmaecido, chip "Só o foco / Mapa inteiro" e camadas;
  - painel de foco: cabeçalho com Diagrama e Como chegar, edição inline com autosave (código, nome, descrição, situação, área, capacidade; no cabo também tipo, fibras, rota, "+ Nova rota", cor e nome da rota, folga e comprimento manual), aviso só em alerta, trilha "Daqui até a OLT", cabos que saem, splitters, medições, pendências, grade de fibras ABNT com tubos, reservas, "Encaixar no cabo (sangria)", Mover/Remover e Registro com ↶ Desfazer;
  - consulta lateral (área, OLT/PON, rota, ocupação, situação, sinal) destacando no mapa;
  - sangria por clique perto do cabo e pelo botão direito; reserva como rolo presa ao cabo (arrastar move o t); edição de traçado (dobras, remover ponto, arrastar ponta para outra caixa ou deixar solta); ponta solta "?";
  - menu de botão direito em caixa e cabo; Ctrl+Z; modo técnico (só leitura + medição/pendência); importação KML/KMZ como ação secundária (com prévia); deep links `?no=` e `?lat=&lng=` preservados.
- FATO (bug achado e corrigido no teste de navegador): `#modal-wrap` com `display:flex` ignorava o atributo `hidden` e bloqueava todos os cliques. A regra `[hidden]{display:none!important}` resolveu.
- Testes:
  - `tests/browser/mapa_fase_a.js` (Chromium headless; banco descartável + seed; o arquivo chegou a 46 verificações na A6): sem erro de console nos perfis gestor e técnico. Cobre carga, foco, trilha, autosave, Ctrl+Z, busca, grade de fibras, rolo, consulta, criar CTO, sangria pelo menu e desfazer, editar traçado, mover, remover e soltar cabos com desfazer, e o técnico (só leitura, pendência, 403 na API).
  - `bash tests/map/run_all.sh`: 30 suítes ok, num schema descartável removido no fim. O banco do app não foi tocado.
- NÃO TESTADO: tiles reais (sem internet no teste, os pedidos de tile responderam 204); celular (fora do escopo da ESPEC); OSRM "seguir rua" no front novo (não reimplementado: segue a ESPEC, "próximo passo").

## A5 — Potência prevista, observação e média dos clientes

- `modules/isp_map/mapa/power.js` calcula no navegador, sobre o grafo: PON (Tx da porta ou padrão da OLT) → cordão → DIO (2 × 0,5 dB) → cabos (km × 0,35 + 2 × 0,1) → splitters em cascata por porta (catálogo balanceado/desbalanceado de `provider_settings`) → caixa. O sentido é calculado a partir das PONs (D10). Quando falta dado, devolve "não determinado" com o motivo (PON sem Tx, ponta solta, entrada sem ligação…), e o painel mostra esse motivo. Previsto da CTO = pior saída de cliente (mesma regra do protótipo); medição em porta de splitter usa o previsto daquela porta.
- Observação: medida do técnico (ou média dos clientes, que tem prioridade) ≤ previsto − 3 dB → caixa em observação. Se a caixa anterior está normal, o cabo de chegada fica suspeito (halo âmbar no mapa e aviso no painel).
- Média dos clientes por CTO: `GET /api/mapa` → `client_rx`, com vínculo ativo (`cto_node_id` ou `cto_port_id`) + `net_onu_power.onu_rx_dbm` dos últimos 7 dias. **Somente leitura**; a coleta não foi tocada. FATO: no .89 hoje nenhum vínculo tem CTO + RX, então a média não aparece em nenhuma caixa.
- FATO, verificado contra o protótipo executado em Node (`tests/map/power_fase_a.js`, funções do próprio `MapaV3.dc.html`): as 19 CTOs da demonstração dão o mesmo previsto (diferença < 0,01 dB; tolerância pedida ±1 dB). Também conferem o previsto no SP-1 da CTO-015, a trilha CTO-014 → … → DIO-01 F6 → OLT-01 PON 2, a fibra ativa F6 do CB-001 e a observação por média de clientes (CTO-011 com −25 → caixa em observação e CB-012 suspeito, igual ao protótipo).
- `tests/map/suite_client_rx.php` testa a média por CTO e por porta (ignora medida com mais de 7 dias). Só roda no banco descartável; em outro banco, pula sem escrever.
- `scripts/seed_mapa_demo.php` (usado na validação; executado no .89 na A7) e `tests/browser/mapa_fase_a.js` entram neste commit.
- FATO: `bash tests/map/run_all.sh` → 33 suítes ok (banco descartável; seed + teste de potência incluídos).

## A6 — Diagrama da caixa

- Backend (`MapController`):
  - `GET /api/mapa/diagrama?caixa=`: layout publicado, revisão, trava atual, meu rascunho; limpa rascunhos com mais de 30 dias.
  - `POST /api/mapa/diagrama/trava`: adquirir/renovar/liberar; 5 min; token só como hash; outra pessoa → 409 "Fulano está editando desde hh:mm".
  - `POST …/rascunho` e `…/rascunho/descartar`: só o rascunho do próprio usuário.
  - `POST …/salvar`: trava válida + revisão-base atual, senão 409.
- O salvar, numa transação e num grupo de histórico (desfazível):
  - splitters criados, com razão trocada ou removidos;
  - cascata porta a porta como cordão;
  - fibra a fibra em `map_fiber_connections`;
  - layout em `map_diagrams`;
  - a ponta do cabo no mapa passa a ser a porta do splitter em que a fibra foi ligada, para o previsto do mapa seguir o diagrama. Cabo ligado a uma porta sem fibra identificada fica como "fibra a definir" (linha tracejada); não se inventa número de fibra.
- Front (`modules/isp_map/mapa/diagrama.js`): janela flutuante + "Tela cheia"; abas Editor | Planilha de fusão (agrupada por par de cabos, com bolinha de cor e Imprimir); barra esquerda (Selecionar, Splitter, Remover, Reorganizar); blocos de cabo com pinos por fibra nas cores ABNT; splitter em triângulo; ligar arrastando de pino a pino; marcador de emenda na linha (fusão ▢, conector ][, passante •) com menu de botão direito; painel de propriedades; dBm estimado na entrada e nas saídas; zoom, Enquadrar e arrastar blocos.
- Rascunho automático 1,5 s depois de cada mudança. Ao reabrir: "Existem alterações não salvas de <data/hora>: continuar ou descartar". "Salvar alterações?" (Salvar/Descartar/Continuar editando) ao fechar, ao sair da tela cheia e no Esc. A trava renova a cada 30 s; se for perdida, o diagrama fica só leitura e o rascunho continua guardado. Técnico: só leitura.
- DECISÃO D12: no diagrama, numa ligação com fibra de cabo, só entra a perda que passa da fusão já contada no cabo (2 × 0,1 dB). Assim o diagrama bate com a trilha (FATO: saída do SP-2 da CTO-014 = −18,6 nos dois).
- Testes:
  - `tests/map/suite_diagrama.php`: 28 verificações. Trava com dois gestores, token só em hash, rascunho por usuário, "Descartar" só o próprio, salvar sem token ou sem trava 409, pino duplicado 422 sem gravar nada, splitters, cordões, fibra a fibra, porta do cabo seguindo o diagrama, revisão velha 409, desfazer do salvamento, troca de razão, remover o splitter que recebe o cabo (volta a passante), liberar e outro gestor travar.
  - Navegador: abrir por duplo clique, dBm nas saídas, splitter novo, ligar pino a pino, rascunho no servidor, "Salvar alterações?", segundo gestor em só leitura, salvar publica, técnico só leitura.
- FATO: `run_all.sh` → 34 suítes ok; navegador → 46 verificações ok, sem erro de console.
- Ficou de fora (registrado em Pendências): roteador ortogonal com desvio de blocos e vértices editáveis nas ligações (o roteamento é H-V-H simples; o handoff sugere JointJS, não introduzido sem autorização); criar cabo novo dentro da caixa; aviso de "duas fontes na mesma fibra"; desfazer local dentro do diagrama antes de salvar; planilha com perda acumulada por caminho.

## A7 — Dados de demonstração no .89

- Dump antes de apagar: `/root/backup_mapa_20261124_2207_antes_seed.sql.gz` (as 14 tabelas `map_*` + `audit_logs`, verificado). O dump do início (`/root/backup_mapa_20261124_2058.sql.gz`) é o estado anterior às migrations.
- `php scripts/seed_mapa_demo.php --apagar-mapa-atual` no banco do .89: apagou o mapa do provedor 1 e recriou a rede do protótipo (`fresh()` do MapaV3):
  - POP-001 Loja iEvo na coordenada informada, com TOR-001, OLT-01 (4 PON, Tx 7, 192.168.0.87 só como atributo de cadastro), DIO-01, SW-01 e RD-01;
  - CTO-001…CTO-019 com nomes, splitters e cascata por porta (cordões); TOR-002 Antena Lade com RD-02;
  - CB-001…CB-020 com fibras, folga 10% e traçado reto do protótipo;
  - rotas R-01 "Lade / Russo" #2563eb e R-02 "Patricia / Sô Renato" #c2410c; áreas "Sede" e "Lade / Patricia";
  - reserva de 30 m no CB-001 (t = 0,48); fibra ativa F6 no CB-001 e no CB-011;
  - medições CTO-010 −11, CTO-011 −21 (22/06/2026), CTO-012 −16,5 e CTO-015 −10 (no SP-1). As medições sem data na planilha ficaram com a data de execução e a observação "data real não informada".
- Coordenadas: fórmula do próprio arquivo (`lat = −20,850 − y·4/110600`, `lng = −42,862 + x·4/104030`); o POP-001 usa a coordenada exata informada.
- DECISÃO D13 (FATO que motivou: `net_devices.map_node_id` → `map_nodes` com RESTRICT; a primeira execução falhou nisso, sem alterar nada). Os dois nós de OLT ligados à telemetria (ids 42 "OLT-001" e 1331 "OLT HIOSO .87 (provisorio)") foram **preservados**, sem tocar em `net_devices`, e movidos para dentro do POP-001 (mesmo lugar físico: a Loja). Por isso o mapa do .89 tem 57 nós (55 da demonstração + 2 preservados). `net_devices` continua apontando para os mesmos ids.
- O script recusa APP_ENV=production, recusa se houver vínculo de cliente apontando para o mapa e é idempotente (FATO: duas execuções seguidas deram o mesmo resultado).
- FATO: `node tests/map/power_fase_a.js` no banco do .89 → as 19 CTOs com o mesmo previsto do protótipo (< 0,01 dB), observação e trilha conferidas.

## A8 — Verificação final

- FATO: `php -l` em todos os 27 arquivos PHP alterados ou criados desde `4f5d8b8` sem erro; `node --check` nos JS novos.
- FATO: `bash tests/map/run_all.sh` → 13 execuções ok (11 suítes PHP, seed e teste de potência), 361 verificações, num schema descartável removido no fim.
- FATO: smokes `tests/Feature` de mapa e rede (Map*, Net*, FeatureFlags) → todos ok. `MapMapeamentoFlowSmoke` (regra de duplicidade nova) e `NetBindingSmoke` (o cenário "sem a 045" passa a aplicar 049–051, exigidas pelo código do mapa) foram ajustados.
- FATO (banco REAL do .89, só leitura, `php -S` com sessões fictícias): sem sessão, `/mapa`, assets e `/api/mapa` vão para o login. Gestor: `/mapa` 200 com o front novo, assets 200, asset fora da lista 404, `/api/mapa` 200 (57 nós, 33 ligações), histórico e diagrama 200. Técnico: `/mapa` e `/api/mapa` 200 com perfil técnico; POST de topologia 403. Chromium nos dois perfis, com tiles reais de satélite, sem erro de console. Depois da verificação: 0 travas e 0 histórico das sessões de teste.
- FATO: `tests/browser/mapa_fase_a.js` → 46 verificações ok (banco descartável).
- Código morto removido depois de confirmar (grep) que nenhuma rota o servia: `modules/isp_map/isp-network-map.html`, `modules/isp_map/diagram.js`, a rota `/mapa/diagram.js`, os testes jsdom do front antigo, `tests/map/package*.json` e os testes de navegador antigos (`mapa_tracado.js`, `seguir_rua.js`, `scratch_up.php`). `tests/map/node_modules/` (jsdom, não versionado) ficou no disco.
- Correção encontrada na A8: 11 smokes construíam `MapController` à mão com 2 argumentos. O construtor aceita de novo essa forma (as dependências novas são criadas a partir do repositório); em produção, o container injeta tudo.
- Menu: o item "Mapa" passa a aparecer também para o técnico (`is_technician`), para consulta. Antes o técnico só chegava pela URL.

## Commits (todos locais, no `main`, sem push)

| Etapa | Commit | O quê |
|---|---|---|
| A1 | `1022e10` | fontes da fase A no repositório, PLANO §12 (decisões), baseline |
| A2 | `a2790f5` | migrations 049–051 + rollbacks + conversão das reservas para t |
| A3 | `ace4d72` | backend (códigos, rotas/áreas, ponta solta, sangria, histórico/desfazer, medição, pendência, técnico) + `suite_fase_a.php` |
| A4 | `23ba1f8` | front novo do /mapa + motor de potência + testes em banco descartável |
| A5 | `27af7b0` | média dos clientes (só leitura), teste de potência × protótipo, seed, teste de navegador |
| A6 | `f53b00f` | diagrama da caixa (trava, rascunho, salvar, fibra a fibra) + `suite_diagrama.php` |
| A7 | `657ac94` | demonstração recriada no .89 (seed idempotente, preserva nós da telemetria) |
| A8 | `cd390bd` + commit final deste relatório | remoção do front antigo, compatibilidade do construtor, menu do técnico, relatório e roadmap |

## Como testar de novo

```sh
cd /var/www/html/_isp_auxiliar_unificacao
bash tests/map/run_all.sh                                   # suítes PHP + seed + potência, em banco descartável
for f in tests/Feature/Map*.php tests/Feature/Net*.php tests/Feature/FeatureFlagsSmoke.php; do php "$f" | tail -1; done
PLAYWRIGHT_PATH=<node_modules/playwright> CAPTURAS_DIR=/tmp/capturas node tests/browser/mapa_fase_a.js
php scripts/seed_mapa_demo.php                              # simulação; --apagar-mapa-atual recria a demonstração no .89
```

Playwright não está instalado no repositório. Usei uma cópia de `playwright@1.48.2` no meu diretório temporário, com o Chromium de `~/.cache/ms-playwright`.

## NÃO TESTADO

- Login real (não há usuário de teste com senha conhecida; não criei usuário). Os testes usaram sessões fictícias de gestor e técnico, pelo mesmo caminho de sessão do app.
- O vhost Apache do .89 (testes.ievo.com.br) com usuário logado. O código é o mesmo `main`, mas a conferência foi com `php -S`.
- Celular/telas estreitas (fora do escopo da ESPEC; o CSS só tem um ajuste mínimo).
- Duas pessoas editando o **mapa** ao mesmo tempo além do teste de revisão (409) e de desfazer bloqueado; o diagrama foi testado com dois gestores.
- Desempenho com rede grande (só a demonstração: 57 nós).
- Impressão real da planilha de fusão (só o CSS de impressão).
- O caminho até a produção (.86): nada foi feito lá.

## Decisões tomadas sozinho

Ver PLANO §12.2 (D1–D13). Em resumo:

- D1: testes em schema descartável, sem GRANT.
- D2: sem Leaflet; renderizador próprio.
- D3: portas do splitter externas.
- D4: porta de DIO com cordão + cabo.
- D5: tipo `cordao`.
- D6: descrição do nó = `notes`.
- D7: código editável com unicidade.
- D8: cascata = cordão.
- D9: catálogo completo de desbalanceados.
- D10: sentido do sinal calculado.
- D11: reservas em tabela.
- D12: sem contar a fusão duas vezes no diagrama.
- D13: seed preserva nós ligados à telemetria.

Fora isso:

- Duplicidade de cabo: só conflita quando os dois cabos do par estão sem porta.
- Tipo do cabo troca entre backbone, distribuição e drop.
- A troca de ponta vale para qualquer caixa ou site.
- Medições da planilha sem data ficaram com a data do seed e a observação "data real não informada".
- Seed: `client_network_bindings` só é lida; se houver vínculo apontando para o mapa, o script se recusa a rodar.

## Pendências

1. **Produção (.86):** não feita, por regra. Exige aplicar 049–051 junto com o código, conferir antes o schema do .86, fazer backup e não rodar o seed. Ver o caminho no PLANO §10.
2. **Diagrama:**
   - roteamento ortogonal com desvio de blocos e vértices editáveis (o handoff sugere JointJS; não introduzi biblioteca sem autorização);
   - criar cabo novo dentro da caixa;
   - aviso de "duas fontes na mesma fibra";
   - desfazer dentro do diagrama antes de salvar (depois de salvar, o desfazer geral funciona).
3. **Potência fibra a fibra:** o mapa calcula pela porta em que o cabo termina. Com fibras do mesmo cabo indo para destinos diferentes na mesma caixa, só uma é seguida no cálculo do mapa. O diagrama mostra o valor por pino.
4. **"Seguir rua" (OSRM)** não foi refeito no front novo. O endpoint `/api/mapa/rota` continua; na ESPEC é o "próximo passo".
5. **Sem tela** para os parâmetros de potência e as máscaras de código (só `provider_settings`).
6. **Catálogo de modelos passivos** (`net_equipment_models` para CTO/CEO/DIO) não foi estendido.
7. **Cabos com reserva antiga sem posição** (t vazio) aparecem só na lista do cabo, sem rolo no mapa. No .89 não há mais nenhum, porque a demonstração substituiu os dados.
8. **Média dos clientes:** com a coleta do .89 parada, nenhuma CTO tem vínculo + RX recente. A regra está testada só com dados fictícios.
9. **Medições da planilha** CTO-010, 012 e 015: confirmar a data real.
10. **`tests/map/node_modules/`** (jsdom) sem uso no disco: pode ser apagado à mão (não apaguei).

## Como reverter

1. **Código** (local, sem push). Desfazer tudo, mantendo os docs da A1:
   `git revert --no-edit HEAD cd390bd 657ac94 f53b00f 27af7b0 23ba1f8 ace4d72 a2790f5`.
   Também dá para voltar ao início com `git reset --hard 4f5d8b8`, que descarta todos os commits locais.
2. **Banco**, nesta ordem, com o código antigo de volta:
   - `mysql isp_auxiliar < scripts/rollback_051_map_fase_a_diagrama.sql`
   - `mysql isp_auxiliar < scripts/rollback_050_map_fase_a_historico_campo.sql`
   - `mysql isp_auxiliar < scripts/rollback_049_map_fase_a_modelo.sql`

   Pré-condição do 049: nenhum cabo com ponta solta (a demonstração não tem nenhum). Ele devolve as reservas para `path_json` e remove as chaves `map.*` que a 049 criou.
3. **Dados de antes da fase A** (8 nós de teste): `zcat /root/backup_mapa_20261124_2058.sql.gz | mysql isp_auxiliar`, depois do passo 2. Esse dump recria `map_nodes`, `map_ports`, `map_links` e `audit_logs` com o schema antigo; a auditoria gerada depois dele se perde.
4. **Só os dados** (mantendo a fase A): `/root/backup_mapa_20261124_2207_antes_seed.sql.gz` é o mapa logo antes da demonstração (já com as tabelas novas).

## Roteiro de validação manual (testes.ievo.com.br/mapa)

1. Entre como **gestor** e abra **Mapa** no menu. Esperado: satélite com POP-001 e as 19 CTOs na região de Coimbra; painel "REDE".
2. Clique na **CTO-014**. Esperado: o resto esmaece e aparece a trilha **Daqui até a OLT** (CTO-014 −18,6 → CB-015 → … → CB-001 → DIO-01 DIO 6 +6,0 → OLT-01 PON 2 +7,0).
3. No painel, escreva algo em **Descrição** e clique fora. Esperado: o campo fica verde e o topo mostra "Desfazer (1)". Aperte **Ctrl+Z**: a descrição volta.
4. Busque "patricia" e tecle **Enter**. Busque também uma coordenada (ex.: `-20.8601, -42.8571`) ou um link do Google Maps: aparece o pino vermelho.
5. Abra **Consulta** e escolha **Rota R-02**. Esperado: 10 caixas, destacadas no mapa.
6. **Ponto ▸ CTO** e clique num espaço vazio. Preencha o nome e **Salvar**. Esperado: CTO-020 com splitter 1x8. Esc volta a Selecionar.
7. Botão direito sobre o **CB-011** → "Sangria: inserir CTO aqui" → Salvar. Esperado: CB-011-A e CB-011-B com a caixa no meio. Depois clique em **↶ Desfazer**: o cabo volta inteiro.
8. Clique no **CB-001**. Esperado: grade de fibras com F6 (violeta) ativa e "Reserva 30 m", e o rolo no mapa (arraste-o ao longo do cabo).
9. No CB-011, clique em **Editar traçado**, arraste o "+" do meio e clique em **Concluir**. Teste também **Inverter sentido**.
10. **CTO-016** → **Remover**. Esperado: o botão diz "Remover e soltar cabos"; ao confirmar, o CB-017 fica com "?". Desfaça.
11. **Duplo clique na CTO-014**: abre o diagrama.
    - Clique em **Splitter**, depois num espaço; arraste da saída 2 do SP-2 até a entrada do splitter novo.
    - Espere "rascunho guardado" e clique em **×**. Esperado: "Salvar alterações?" → Salvar.
    - Teste **Tela cheia** e a aba **Planilha de fusão** → Imprimir.
12. Com o diagrama aberto, entre com **outro gestor** em outro navegador e abra a mesma caixa. Esperado: "Fulano está editando desde hh:mm" e só leitura.
13. Faça uma alteração no diagrama e recarregue a página sem salvar. Reabra: aparece "Existem alterações não salvas de … continuar ou descartar".
14. Entre como **técnico** e abra Mapa → CTO-011. Esperado: só leitura, trilha com −21,0 do técnico (22/06/2026).
    - Em **Lançar medição**, lance −25: a caixa fica "em observação" (halo âmbar e "!") e o CB-012 suspeito.
    - Em **Registrar pendência**, registre uma; o gestor a vê em "PENDÊNCIAS DE CAMPO" e clica em Resolver.
15. **Camadas**: troque Satélite, Satélite + ruas e Mapa de ruas, e desligue Potência ou Reservas.
16. No painel REDE (sem foco), teste **Importar cabos (KML/KMZ)** com um arquivo de teste: só prévia, e grava apenas ao confirmar.
