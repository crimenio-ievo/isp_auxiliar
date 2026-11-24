# Relatório de execução — Fase A do novo /mapa (servidor de testes .89)

Execução autônoma iniciada em 2026-11-24, no `main` de `/var/www/html/_isp_auxiliar_unificacao` (commit inicial `4f5d8b8`).
Marcação: **FATO** (observado/testado) · **NÃO TESTADO** · **DECISÃO** (tomada sozinho; ver também PLANO §12.2).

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
