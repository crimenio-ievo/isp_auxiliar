# Rodada 4 do /mapa: ajustes do teste manual

Data: 2026-12-10. Servidor .89 (teste), `main` local em `/var/www/html/_isp_auxiliar_unificacao`, base `855fb78`. O commit `7afed54` (cadastro) é do usuário e não faz parte da rodada.
Nada foi enviado por push ou deploy. Nenhuma migration.

Legenda: **FATO** = verificado por teste automático ou por inspeção. **HIPÓTESE** = esperado, mas não verificado.

## Incidente: uma suíte rodou no banco real do .89 (violação da regra)

- **O que houve:** durante o item 1, rodei `php tests/map/suite_fase_a.php` direto, fora do `run_all.sh`. Rodada assim, a suíte usa o banco do app (`isp_auxiliar` do .89), e não o descartável.
- **Verificado depois (FATO):**
  - a suíte criou e removeu sozinha as fixtures "ZZ TESTE": restam 0 nós e 0 ligações ZZ;
  - nenhuma linha do mapa foi alterada depois das 18:00;
  - `map_code_sequences` está intacta;
  - os ids máximos não mudaram: nós 1866, ligações 686, histórico 2902;
  - CTOs e cabos de teste do usuário intactos.
- **Resíduo:** só buracos de auto_increment:
  - `map_nodes` AI 1887;
  - `map_history` AI 3138;
  - `audit_logs` AI 7660, com máximo 7587. As linhas de auditoria das sessões fictícias foram apagadas pela própria suíte.
- **Medida:**
  - daqui em diante, suíte PHP do mapa só via `bash tests/map/run_all.sh` ou com o env do banco descartável (`DB_DATABASE=isp_auxiliar_mapa_sim`);
  - regra registrada na memória do agente.
  - Recomendação: `tests/map/common.php` deveria recusar rodar fora do banco descartável sem `MAP_TESTS_REAL_DB=1`. Não alterei nesta rodada.

## Como foi testado (vale para todos os itens)

- **Bateria completa antes de cada commit** (≈ 10 min), em que tudo passa:
  - `bash tests/map/run_all.sh`: 14 suítes, inclusive a nova `suite_plug.php`;
  - os testes de navegador `mapa_diagrama_jornada` (63 verificações), `mapa_fase_a` (46), `mapa_rodada3` (137) e `mapa_rodada4` (teste novo, 87 ao final);
  - os smokes `Map*` e `FeatureFlags`;
  - nos itens 5 e 8, também `NetBindingSmoke` (110), `NetCtoSmoke` (109) e `NetFichaOnuSmoke` (35).
- **Mouse real em `tests/browser/mapa_rodada4.js`, em todos os fluxos de interação:**
  - `page.mouse.move/down/up` com passos;
  - duplo clique com 150 ms entre os cliques;
  - coordenadas tiradas da tela;
  - ferramentas escolhidas pela barra;
  - `evaluate` só para conferir o resultado ou preparar a vista (centrar e zoom) e os dados (criar CTO/cabo pela API quando não são a ação testada).
- **Capturas:**
  - `/tmp/capturas/rodada4/antes/`: `ANTES_REF=855fb78`, que serve o JS e o CSS da base;
  - `/tmp/capturas/rodada4/depois/`;
  - `/tmp/capturas/rodada4/dev/`: desenvolvimento.
  - Nas capturas `antes`, as seções de funções que não existiam na base falham por definição.
  - Resultado final: `depois` TUDO OK (87 verificações, 31 capturas); `antes` 27 OK e 25 falhas, todas em funções novas desta rodada (24 capturas).
  - `/tmp/capturas/rodada4/tiles-antes/` e `tiles-depois/`: item 10 com `TILES=1` (sem imagem de satélite neste servidor).
- **Todo teste usa o banco descartável `isp_auxiliar_mapa_sim`**, exceto o incidente acima.

## NÃO TESTADO (geral)

- Dados reais do .89: CTO-026, CB-023 e CB-024 foram só lidos, para o diagnóstico do item 1.
- Celular e toque.
- Navegadores além do Chromium.
- Tiles reais: este servidor não alcança `server.arcgisonline.com` (as capturas com `TILES=1` saem sem imagem). O item 10 foi verificado pela pilha CSS e pela opacidade, não pela imagem.
- O túnel Cloudflare/Apache do .89 com o iframe do item 8. Não há `X-Frame-Options` no app (FATO, por grep), mas não verifiquei headers do proxy (HIPÓTESE: sem bloqueio, porque é o mesmo domínio).

## Itens

### 1. Ligar caixas com o mouse: `e5876f6`
- **Causas encontradas (FATO, pelos dados do .89, só leitura):**
  - CTO-026 ficou a 3,9 m da ponta solta do CB-024 e virou sangria. O clique na CTO perto da ponta "?" era tratado como sangria.
  - A ponta do CB-023 parou a ~270 m da CTO-025: o clique errou o marcador pequeno em zoom baixo.
- **Mudou:**
  - O ímã no marcador agora pega o círculo + 9 px e o rótulo do código. Vale na ferramenta de ligação, no arraste de ponta e no arraste de "?".
  - Arrastar o "?" sobre a CTO encaixa a ponta e só pergunta a porta quando há escolha.
  - CTO/CEO a até ~30 px (ou 20 m) de uma ponta solta vira ponta, não sangria.
  - No caso ambíguo, o formulário oferece "Encaixar como ponta" ou "Sangria".
  - O menu de contexto perto da ponta solta mostra "CTO/CEO na ponta solta".
- **Testado (mouse real):** rodada4 §1 a, b, c; capturas m01a/b/c. O teste da rodada 3 (itens 8 e 9) foi ajustado: sem pergunta de porta quando não há escolha.
- **Decisões:**
  - limite `max(30 px, min(60 px, 20 m))`;
  - ambíguo = há ponta solta perto E o clique está sobre a linha de um cabo.
- **Reverter:** `git revert e5876f6`.

### 2. Duplo clique de verdade: `64cd276`
- **Causa (FATO):** o 1º clique redesenha marcadores e linhas; o Chromium então descarta o `dblclick` nativo.
- **Mudou:** o duplo clique é detectado no `mousedown`, por tempo (450 ms) e posição (8 px):
  - na CTO, abre o diagrama;
  - no cabo, entra na edição de traçado;
  - na linha em edição, cria vértice.
- **Testado (mouse real, 150 ms entre cliques):** rodada4 §2.
- **Observação:** 1 falha intermitente em 5 execuções durante o desenvolvimento. Não reproduziu depois: 3 execuções isoladas e todas as baterias verdes.
- **Reverter:** `git revert 64cd276`.

### 3. Sangria sem perda inventada: `5bc79ba`
- **Mudou:**
  - Ao inserir a sangria, o backend marca `attrs_json.sangria_to` no trecho A e `sangria_from` no trecho B. O desfazer leva junto.
  - Na potência, cada ponta real conta metade das fusões do cabo; a ponta de sangria do passante conta 0.
  - O balanço e a trilha usam o mesmo `arrival()`.
- **Testado:**
  - `suite_fase_a.php`, 3 verificações novas: marcas, desfazer e sangria de um trecho B;
  - rodada4 §3 com sangria feita pela barra: a caixa seguinte mantém o mesmo sinal de antes (−0,513 / −18,013), 1 fusão por trecho e soma = previsto;
  - `power_fase_a.js`: a rede demo, sem sangria, tem o mesmo previsto.
- **Decisão:** sangria antiga, sem marca, é reconhecida pela fibra a fibra "passante" na caixa.
- **Reverter:** `git revert 5bc79ba`. As marcas em `attrs_json` ficam inofensivas.

### 4. Disposição padrão limpa do diagrama: `aef8b52`
- **Mudou:**
  - Faixa de cabos no alto: o que chega fica à esquerda; o que sai fica à direita, na mesma altura, com a fibra n na linha da fibra n (passante = reta horizontal).
  - Abaixo da faixa: splitters e bloco de portas, com a saída n na altura da porta n.
  - A descida até o splitter usa um corredor próprio junto ao cabo.
  - Vale ao abrir sem layout e em "Reorganizar"; layout salvo não muda.
- **Testado:** rodada4 §4, geometria ao abrir e após Reorganizar (arraste real do splitter antes).
- **Observações:**
  - o texto da legenda foi alterado depois da bateria daquele commit; foi coberto pelas baterias seguintes;
  - "corredor próprio" foi interpretado como: uma única descida até +120 px do bloco, sem outra linha nessa vertical.
- **Reverter:** `git revert aef8b52`.

### 5. Splitter conectorizado plugado na porta: `8f9be6f` (+ correção `4c984f1`)
- **Investigação (FATO):**
  - `client_network_bindings.cto_port_id` é FK para `map_ports`, qualquer porta (RESTRICT, inclusive histórico);
  - as telas de vínculo exigiam porta `fo` da CTO sem nenhuma ligação do mapa.
  - Consequência: desde a rodada 3 (saídas do splitter ligadas às portas por cordão), **porta alimentada pelo splitter da caixa não aceitava cliente**. Bug corrigido aqui.
- **Decisão (menos mudança, sem migration):**
  - o splitter plugado é um nó `splitter` filho da CTO com `attrs_json {conectorizado: true, porta_id}`; o encaixe não vira ligação no mapa;
  - as saídas `spl_out` dele são pontos de cliente "P16·S1";
  - as regras ficam em `backend/Infrastructure/Net/CtoClientPorts.php`, usadas na ficha, no seletor "Definir CTO", na contagem da lista de CTOs e na validação do vínculo;
  - o cordão interno (saída de splitter da própria caixa → porta) não ocupa a porta.
- **Potência:** entrada do splitter plugado = sinal na porta − 1 conector (`connector_db`). O balanço mostra a linha "adaptador do splitter conectorizado"; a trilha passa por ela.
- **Diagrama:**
  - botão direito na porta → "lado externo" → razão (1x2…1x64, desbalanceados) → "Plugar splitter conectorizado";
  - o bloco aparece do lado externo, ligado à porta por uma linha com marca de conector, com saídas "P8·S1…" e dBm;
  - "Desplugar" no mesmo menu.
- **Troca de razão:** sem refazer. As saídas 1..n mantêm o mesmo id e os clientes; as excedentes só saem se nunca tiveram vínculo; o percentual é atualizado no desbalanceado.
- **Testado:**
  - `tests/map/suite_plug.php`, 18 verificações: attrs, regras, seletor, contagem, 1x2→1x4 mantendo ids, recusa ao reduzir/remover com cliente, recusa de plug em porta com cliente direto ou duplicado, entrada plugada não aceita fibra;
  - `NetBindingSmoke`, +9: vínculo pela API na saída P3·S1, recusa na porta plugada e em saída não plugada, e o bug do cordão interno;
  - rodada4 §5 (mouse real: botão direito na porta, plugar, salvar, trocar 1x2→1x4 pelo painel): dBm na tela = porta − 0,5 − 3,5.
- **Achados corrigidos no caminho:**
  - menu de contexto perto da borda deixava botões fora da tela (agora sobe/recua);
  - bloco novo nascia fora da vista (agora reenquadra);
  - **`4c984f1`:** o rascunho automático recriava o cabeçalho e podia engolir o clique em "Salvar"; agora atualiza só o selo de status.
- **NÃO TESTADO:**
  - vínculo pela tela `/rede-vinculos` com MkAuth real (só pela API com diretório falso);
  - desenhar um cabo do mapa até uma porta plugada (o mapa não bloqueia; pendência).
- **Reverter:** `git revert 4c984f1 8f9be6f`. Splitters plugados já gravados ficam como splitters comuns com attrs extras. Saídas com cliente impedem apagar (FK).

### 6. Ímã ao soltar bloco no diagrama: `62fc712` (+ `4c984f1`)
- **Mudou:**
  - grade de 10 px durante o arraste e ao soltar;
  - se um pino ligado ficar a até 12 px (coordenadas do diagrama) do nível do pino do outro lado, o bloco encaixa nesse nível;
  - o splitter plugado encaixa na altura da porta;
  - só o bloco solto se move;
  - quando empurrado para um lugar livre, continua na grade (`4c984f1`).
- **Testado (arraste real pelo cabeçalho):** rodada4 §6: 7 px encaixa (linhas retas), 45 px não encaixa e fica na grade, nenhum outro bloco se move.
- **Decisão:** a diferença é medida do ponto exato onde o mouse soltou, antes da grade; o encaixe tem prioridade sobre a grade no eixo y.
- **Reverter:** `git revert 62fc712`.

### 7. Distância no cabo estilo Google Maps: `4eaa780`
- **Mudou:**
  - **Passar o mouse:** ponto azul que segue a linha + balão de um valor ("4,57 km da OLT" = comprimento de cabo).
  - **Clicar:** fixa o ponto e abre um cartão com mini-diagrama SVG: [OLT-01 PON 2] —3,18 km— [CTO-001] —2,09 km— (ponto) —1,39 km— [CTO-010]. Mostra o total da origem abaixo do ponto, a chave em cima até a próxima caixa, a alternância cabo (padrão)/traçado, Copiar e Fechar.
  - **Sem sentido:** origem na ponta A, com aviso de uma linha. Com sentido mas sem caminho até a PON: origem na caixa de origem, com aviso.
- **Testado (mouse real):** rodada4 §7 (hover em 2 posições, clique, alternância, Copiar, Fechar, cabo sem sentido). O teste do item 11 da rodada 3 foi adaptado: o detalhe é lido do texto copiado; o balão confere com o cabo desde a OLT.
- **Reverter:** `git revert 4eaa780`.

### 8. /mapa dentro do layout do ISP Auxiliar: `cb5d738`
- **Investigação (FATO):**
  - `/rede-fibra` e a telemetria usam `layouts/app.php` (barra lateral de ícones com 72 px + conteúdo);
  - o `/mapa` era um HTML próprio, com CSS global e atalhos de teclado.
- **Decisão:** o layout do sistema com o mapa num **iframe do mesmo domínio** (`/mapa?embed=1`), em vez de injetar o HTML do mapa:
  - isola o CSS do mapa e do sistema;
  - os atalhos V/C/E/R/F/P/A, Esc e Ctrl+Z/Y funcionam dentro do mapa sem disparar o Ctrl+K do sistema;
  - o diagrama em tela cheia cobre a área do mapa.
  - Links de dentro do mapa abrem na janela de cima (`<base target="_top">`). `?no=` e `?lat=&lng=` passam para o iframe.
  - O plano B (botão "← ISP Auxiliar") não foi necessário.
- **Barra:**
  - já era só de ícones no sistema (FATO); "Mapa" fica ativo;
  - novo botão "»" embaixo expande e recolhe com nomes, só nesta página (lembrado no navegador);
  - a página não rola.
- **Testado (mouse real):** rodada4 §8: barra/ativo, área inteira sem rolagem, ?no=, expandir/recolher, atalhos C/Esc com Ctrl+K, duplo clique + tela cheia no diagrama, ?lat=&lng=, técnico só leitura no shell. `NetFichaOnuSmoke` (+1).
- **Mudança de teste:**
  - os testes de navegador abrem `/mapa?embed=1`;
  - `tests/browser/router.php` agora serve `public/` de verdade (antes o CSS do sistema dava 404 no servidor de teste).
- **NÃO TESTADO / limitações:**
  - a URL do topo não acompanha a navegação interna do mapa (foco/zoom); o link profundo funciona na entrada;
  - mobile (o botão "»" some abaixo de 760 px).
- **Reverter:** `git revert cb5d738`. `/mapa` volta a ser o HTML próprio.

### 9. Destaque de foco mais leve: `dfe4869`
- **Mudou:**
  - contorno branco de 1,75 px de cada lado (antes 3 px), mais um fio escuro de 1 px por fora só no satélite (antes 5 px a 35 %);
  - o esmaecimento do resto não mudou (0,22).
- **Testado (clique real no cabo):** rodada4 §9: largura do contorno e opacidade do resto.
- **Reverter:** `git revert dfe4869`.

### 10. Camadas de fundo abaixo da rede: `f414aa1`
- **Causa (FATO, pela CSS):** `#tiles` não tinha `z-index`. As imagens das camadas (z-index 1 e 2) entravam na pilha do `#vp`, acima dos cabos, marcadores e rótulos, que têm `z-index: auto`.
- **Mudou:**
  - `#tiles{z-index:0}` cria o contexto próprio das camadas de fundo;
  - a camada de ruas (Esri Transportation) fica com opacidade 0,45 até o z13, 0,6 no z14, 0,8 no z15 e 1 a partir do z16;
  - a camada de nomes (Boundaries and Places) fica inteira.
- **Testado (troca de fundo pela tela):** rodada4 §10, empilhamento e opacidade no z13 e no z17. O mesmo teste com `ANTES_REF=855fb78` falha nas duas verificações, ou seja, detecta o defeito.
- **NÃO TESTADO:** a imagem real dos tiles (sem acesso à Esri daqui).
- **Reverter:** `git revert f414aa1`.

## Pendências abertas pela rodada

- `tests/map/common.php`: recusar banco real por padrão (ver incidente).
- Cabo do mapa desenhado até porta com splitter plugado: hoje não é bloqueado (deveria ser recusado como "lado externo ocupado").
- URL do topo sincronizada com o foco do mapa no iframe (`postMessage` + `history.replaceState`), se fizer falta.
- Teste `mapa_diagrama_jornada.js` "reabrir B": falhou 1 vez em ~10 baterias (1 splitter em vez de 3) e passou em 3 reexecuções isoladas e na bateria seguinte. HIPÓTESE: o diagrama abre com o `S.data` do mapa, que só recarrega depois de fechar; reabrir antes de o recarregamento terminar mostra dados antigos. É corrida do teste (espera fixa de 1,8 s), anterior a esta rodada. Correção sugerida: o teste esperar o recarregamento, ou o diagrama buscar dados frescos ao abrir.
- Commits dos itens 9 e 10: a bateria rodou com os dois juntos. O commit do item 9 sozinho (`dfe4869`) não teve bateria própria; o estado final é idêntico ao testado.
- Validação manual do usuário com a rede real do .89 (CTO-026/CB-024: a sangria já gravada continua sangria; para virar ponta, desfazer e refazer com o fluxo novo).

## Ajuste de folga (pós-rodada 4, 2026-12-11)

Pedido: o cartão de distância mostrava "cabo" ~10 % acima de "traçado" (ex.: 4,98 → 5,51 km).

**FATO (confirmado no código e, só leitura, no banco do .89):** o padrão da rede (`map.cable.slack_pct`) **não estava definido** em `provider_settings` e o padrão do código era **0 %**. Os 10 % vinham de `folga_pct = 10` gravado **em cada cabo**: 24 dos 30 cabos do .89 (os do seed); os outros 6 (CB-022, CB-023, CB-024-A/B, CB-025, ET-001) não têm folga própria e valiam 0 %. A hipótese do pedido ("folga padrão de 10 %") estava só meio certa: a folga de 10 % era do cabo, não do padrão.

### Item 1. Padrão 5 %: `8acebff`
- `MapController::DEFAULT_SLACK_PCT = 5.0` (era 0). É o valor usado quando o provedor não tem `map.cable.slack_pct`; quem tiver a chave continua mandando.
- Seed: grava `map.cable.slack_pct = 5` e **deixa de gravar** `folga_pct` nos cabos (seguem o padrão). O seed não foi executado no .89.
- Folga continua só sobre o traçado; reservas somadas à parte (sem mudança de fórmula).
- Testes ajustados, com o motivo no commit: `suite_tx` e `MapTracadoSmoke` (padrão 0 → 5); `mapa_fase_a`: previsto da CTO-014 −18,6 → −18,5 dBm (a folga menor encurta a fibra) e o CB-011 editado fica sem `folga_pct` (segue o padrão).
- **Efeito no .89 (decisão minha, avisar):** como não gravei nada em `provider_settings`, o padrão efetivo passa de 0 % para 5 % **assim que este código entrar**. Os 6 cabos sem folga própria **ganham** 5 % de comprimento; os 24 com folga própria de 10 % só mudam se você aplicar o item 2. Para fixar o 5 % também no banco: `php scripts/map_config.php --slack-pct=5 --apply`.
- **Reverter:** `git revert 8acebff` (volta o padrão 0 % e o seed antigo).

### Item 2. `scripts/map_folga_padrao.php`: `a73b6b6` (+ correção das pontas `ffb6fd0`)
- Simulação por padrão. Lista cabos (não cordões) com folga própria igual a `--antigo` (10). `--aplicar` apaga só `folga_pct` do `path_json` (volta a NULL se não sobrar nada), `revision + 1`, **um grupo** no histórico do mapa (`link.update:folga`, ator `script:folga_padrao`). `--desfazer` reverte o grupo (usa o desfazer normal, que recusa se algum cabo mudou depois). Se o padrão do provedor já é igual ao antigo, não faz nada.
- A coluna "Efeito" é traçado × (padrão − antigo); cabo com comprimento manual aparece marcado (sem efeito).
- Testado: `tests/map/suite_folga.php` (banco descartável; recusa rodar fora dele): simulação não grava, aplicar, histórico, desfazer, folga 7 % e cabo sem folga intactos, comprimento manual, padrão = antigo.
- **Simulação rodada no .89 (NÃO aplicada):** 24 cabos, efeito somado −668,0 m. Lista no chat e abaixo.
- **Reverter:** `git revert ffb6fd0 a73b6b6` (o script não grava nada sozinho).

<details><summary>Simulação no .89 (2026-12-11)</summary>

```
CB-001-A-A POP-001→CTO-024 536,0 m −26,8 · CB-001-A-B CTO-024→CTO-020 1327,8 −66,4 · CB-001-B CTO-020→CTO-001 2057,3 −102,9
CB-002 CTO-001→CTO-002 257,5 −12,9 · CB-003 CTO-002→CTO-005 1048,9 −52,4 · CB-004 CTO-002→CTO-003 431,0 −21,5 · CB-005 CTO-002→CTO-004 168,2 −8,4
CB-006 CTO-004→TOR-002 92,4 −4,6 · CB-007 CTO-005→CTO-006 96,6 −4,8 · CB-008 CTO-006→CTO-007 150,5 −7,5 · CB-009 CTO-005→CTO-008 199,7 −10,0
CB-010 CTO-008→CTO-009 461,4 −23,1 · CB-011-A CTO-001→CTO-023 1059,6 −53,0 · CB-011-B CTO-023→CTO-010 2307,1 −115,4 · CB-012 CTO-010→CTO-011 565,1 −28,3
CB-013 CTO-010→CTO-012 399,3 −20,0 · CB-014 CTO-012→CTO-013 533,8 −26,7 · CB-015 CTO-013→CTO-014 283,0 −14,1 · CB-016 CTO-014→CTO-015 479,6 −24,0
CB-017 CTO-015→CTO-016 311,9 −15,6 · CB-018 CTO-015→CTO-017 169,9 −8,5 · CB-019 CTO-017→CTO-018 248,8 −12,4 · CB-020 CTO-018→CTO-019 80,5 −4,0
CB-021 CTO-020→(solta) 94,8 −4,7
Fora: CB-022, CB-023, CB-024-A, CB-024-B, CB-025, ET-001 (sem folga própria).
```
</details>

- Correção na própria simulação (`fix`): a 1ª versão calculava as pontas em (0,0) para cabos ligados a splitter/DIO (sem lat/lng) e mostrava milhões de metros; agora sobe até a caixa/site pai.

### Item 3. Tela de parâmetros: `4fe9a42`
- Engrenagem no topo (só gestor) abre um modal com 6 campos: folga padrão %, dB/km, perda de fusão, de conector, ONU mínima, margem de observação. Valida a faixa no navegador e de novo no servidor (`POST /api/mapa/parametros`, gestor + CSRF, tudo-ou-nada, vírgula decimal aceita): folga 0–100, atenuação 0,1–1, fusão 0–1, conector 0–2, ONU −40 a −10, margem 0–20. Grava em `provider_settings`; depois do salvar o mapa recarrega e já usa os valores.
- Menos que "uma tela pequena": 1 endpoint, 1 modal, sem migration.
- **Decisão minha:** o "histórico" é a **auditoria** (`audit_logs`, ação `map.settings.update`, com antes/depois só do que mudou). O histórico com desfazer do mapa (`map_history`) só conhece entidades do mapa (nó, cabo, rota…), e incluir `provider_settings` exigiria mexer nele. Logo, essa alteração **não aparece no Ctrl+Z**; para voltar, reabra a tela.
- Testado: `suite_params.php` (403 técnico, 419, faixas, tudo-ou-nada, auditoria, parcial, "Nada mudou"); `mapa_rodada5.js` **com mouse real** (clicar na engrenagem, digitar, Salvar/Fechar; valor inválido; salvar 7,5 % e conferir o cartão de distância ≈ 1,075; restaurar pela tela; técnico sem engrenagem). O cartão de distância mostra valores arredondados (≈10 m), por isso a razão cabo/traçado é conferida com tolerância de 2 pontos.
- **NÃO TESTADO:** celular; os 6 campos com a rede real do .89 (nenhum valor foi gravado lá).
- **Reverter:** `git revert `4fe9a42`` (os valores já gravados em `provider_settings` ficam; apague as chaves `map.*` se quiser voltar ao padrão do código).
