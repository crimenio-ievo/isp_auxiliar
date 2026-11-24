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
