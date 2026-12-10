# Rodada 3 do /mapa: cadastro da rede real e acabamento visual

Data: 2026-12-10. Servidor .89 (teste), `main` local em `/var/www/html/_isp_auxiliar_unificacao`, base `13c244b`.
Nada foi enviado por push ou deploy. Nenhuma migration nova. Os dados do mapa do .89 não foram tocados: todos os testes rodam no banco descartável `isp_auxiliar_mapa_sim`.

Legenda: **FATO** = verificado por teste automático ou por inspeção. **HIPÓTESE** = esperado, mas não verificado.

## Como foi testado (vale para todos os itens)

- Antes de cada commit rodou a bateria completa (≈ 5 min): `bash tests/map/run_all.sh` (13 suítes), `tests/map/suite_fase_a.php`, `node tests/browser/mapa_diagrama_jornada.js` (63 verificações), `node tests/browser/mapa_fase_a.js` (46) e `node tests/browser/mapa_rodada3.js` (teste novo, 135 verificações ao final), mais os smokes de rota.
- Os testes de navegador usam Playwright/Chromium sem interface gráfica, no banco descartável.
- Capturas:
  - antes, em `/tmp/capturas/rodada3/antes/`, geradas com `ANTES_REF=13c244b node tests/browser/mapa_rodada3.js`, que serve o JS e o CSS da base;
  - depois, em `/tmp/capturas/rodada3/depois/`;
  - desenvolvimento, em `/tmp/capturas/rodada3/dev/`.

## NÃO TESTADO (geral)

- Uso real com os dados do .89 (CTO-020/021/022, CB-001-A/B, CB-022…). Só o banco descartável foi usado.
- Celular e toque: duplo clique, arrastar ponta e Ctrl+Z foram testados só com mouse e teclado.
- Navegadores além do Chromium.
- Desempenho com rede grande (centenas de caixas e cabos).
- Visual sobre o OSM claro e o escuro. As capturas são sobre satélite e "sem fundo".
- Copiar para a área de transferência pelo HTTP do .89. Existe fallback para `execCommand`, testado só em headless.

## Itens

### 1. Sangria passante e "Passar fibras livres": `856d199`
- **Mudou:**
  - sangria sem fibra escolhida = passante pura;
  - botão no diagrama que passa todas as fibras livres de uma ponta para a outra.
- **Testado:** rodada3 §1 (fibras passadas, contagem, salvar e reler). Captura d01/d02.
- **Decisões:**
  - passante pura quando nenhuma fibra é escolhida;
  - continuam 2 fusões por trecho; a sangria soma 0,2 dB (ver pendência).
- **Reverter:** `git revert 856d199`.

### 2. Saídas do splitter nas portas de atendimento: `9e1005c`
- **Mudou:** as saídas do splitter balanceado ligam nas portas da CTO.
- **Testado:** rodada3 §2. Captura d03.
- **Decisões:**
  - splitter desbalanceado não liga em porta;
  - spl_out sem fibra informada é tratado como F1;
  - cordão não ocupa porta.
- **Reverter:** `git revert 9e1005c`.

### 3. Fusão fibra-fibra em duas cores com marcador no meio: `466f2b6`
- **Mudou:** a fusão aparece com a cor de cada fibra e um marcador no meio.
- **Testado:** rodada3 §3. Captura d04.
- **Reverter:** `git revert 466f2b6`.

### 4. dBm só nas fibras que levam sinal: `db1aeec`
- **Mudou:** o valor em dBm aparece só nas fibras que levam sinal.
- **Testado:** rodada3 §4 (fibra sem caminho até a PON não mostra dBm). Captura d05.
- **Decisões:** no DIO, a porta n é a fibra n por padrão.
- **Reverter:** `git revert db1aeec`.

### 5. Layout estável e roteamento incremental: `4759788`
- **Mudou:** os blocos do diagrama não trocam de lugar ao ligar uma fibra.
- **Testado:** rodada3 §5 (posições iguais antes e depois de ligar). Captura d06-layout-estavel.
- **Reverter:** `git revert 4759788`.

### 6. Tubos no diagrama e no painel do cabo: `2aea447`
- **Mudou:**
  - cabo com mais de 12 fibras é agrupado em tubos de 6 ou 12 fibras;
  - campo "Fibras por tubo" (`attrs_json.tubo_fibras`; o valor 12 remove a chave);
  - rótulos T2·F3 e (F15);
  - tubo recolhível; um tubo usado fica aberto.
- **Testado:** rodada3 §6. Captura d06-tubos.
- **Decisões:** aberto/fechado é só visualização, não é gravado.
- **NÃO TESTADO:** sobreposição ao abrir um tubo sobre o bloco de baixo. O bloco não é empurrado (ver pendência).
- **Reverter:** `git revert 2aea447`. Uma chave `tubo_fibras` já gravada fica no `attrs_json`, sem efeito.

### 7. Desfazer/refazer local no diagrama antes de salvar: `694e865`
- **Mudou:** Ctrl+Z / Ctrl+Y no rascunho do diagrama.
- **Testado:** rodada3 §7.
- **Decisões:** feito antes do item 2, porque os itens seguintes dependiam dele.
- **Reverter:** `git revert 694e865`.

### 8. Edição de traçado: `73c4ad0`
- **Mudou:**
  - duplo clique no cabo entra na edição;
  - duplo clique na linha adiciona um vértice;
  - a ponta só troca quando é solta sobre um marcador, e então abre o formulário de portas;
  - solta no vazio, a ponta volta ao lugar; com Shift, vira ponta solta.
- **Testado:** rodada3 §8. Captura m08.
- **Decisões:** soltar no vazio volta a ponta (e não cria ponta solta) para evitar acidentes.
- **Reverter:** `git revert 73c4ad0`.

### 9. Ponta solta: `d7a33f4`
- **Mudou:** a ponta solta pode virar caixa (formulário) ou ser arrastada até um marcador, onde encaixa.
- **Testado:** rodada3 §9. Captura m09.
- **Decisões:** só frontend; criar a caixa e prender a ponta são 2 passos de desfazer.
- **Reverter:** `git revert d7a33f4`.

### 10. Refazer no mapa e botões flutuantes: `c5fb40d`
- **Mudou:**
  - backend: `MapHistory::redo()`, `redoableGroup()` e a rota `POST /api/mapa/refazer`;
  - backend: `undo_label` e `redo_label` em `GET /api/mapa`;
  - front: botões no canto inferior esquerdo com o texto da ação ("mover CTO-020");
  - atalhos Ctrl+Z, Ctrl+Y e Ctrl+Shift+Z.
- **Testado:**
  - PHP em `tests/map/suite_fase_a.php`: refazer, encadear, edição nova descarta o refazer, conflito;
  - navegador: rodada3 §10. Captura m10.
- **Decisões:** uma edição nova descarta o refazer, como num editor de texto.
- **Reverter:** `git revert c5fb40d`. Os grupos 'redo' já gravados continuam válidos para o desfazer existente.

### 11. Distâncias no cabo sob o cursor: `63508a4`
- **Mudou:**
  - dica com a distância até cada ponta e até a OLT;
  - clique fixa a dica, com botão copiar; Esc apaga.
- **Testado:** rodada3 §11. Captura m11.
- **Decisões:**
  - reserva sem posição conta no trecho depois do ponto;
  - com comprimento manual, a divisão é proporcional.
- **Reverter:** `git revert 63508a4`.

### 12. Balanço de perdas: `6f21fc4`
- **Mudou:**
  - painel da caixa e do cabo com a conta passo a passo (Tx − distância − fusões − splitters = potência);
  - usa o mesmo caminho do cálculo já existente.
- **Testado:** rodada3 §12: a soma do balanço é igual à potência mostrada. Captura m12.
- **Reverter:** `git revert 6f21fc4`.

### 13. "+ Nova área" no campo Área: `8dd47ab`
- **Mudou:** cria a área pelo painel do elemento e já a associa.
- **Testado:** rodada3 §13.
- **Decisões:** a área é criada sem polígono; o desenho fica para depois.
- **Reverter:** `git revert 8dd47ab`.

### 14. Marcadores no estilo do mockup v1: `92e3262`
- **Mudou:**
  - caixa = círculo de 26 px; site = 32 px com cantos arredondados;
  - borda #17324d e código em pílula;
  - reserva em âmbar; ponta solta tracejada com "?".
- **Testado:** rodada3 §14 (tamanhos e classes). Capturas v14, antes e depois.
- **Reverter:** `git revert 92e3262`.

### 15. Rótulo do cabo em pílula "12F · 319 m": `cd8385f`
- **Mudou:**
  - a pílula fica no meio do cabo, na cor da rota, a partir do zoom 16,2;
  - pílulas que colidem são escondidas (marcadores primeiro);
  - o comprimento atualiza ao vivo na edição.
- **Testado:** rodada3 §15. Capturas v15.
- **Decisões:** pílula só em cabo de fibra.
- **Observação:** o commit original passou com um teste falhando (a cadeia `&&` ignorou o resultado). Foi corrigido e emendado localmente antes de seguir; a bateria depois ficou verde.
- **Reverter:** `git revert cd8385f`.

### 16. Foco em linha dupla: `57b82e2`
- **Mudou:**
  - foco com linha escura e halo branco (sobre satélite) ou azul-escuro (sem fundo);
  - sem brilho colorido; o resto da rede fica a 0,22.
- **Testado:** rodada3 §16. Capturas v16, satélite e sem fundo.
- **Reverter:** `git revert 57b82e2`.

### 17. Área com halo, contorno forte e cor salva: `6dafb7e`
- **Mudou:**
  - nova camada `<svg id="areas">` abaixo das linhas: halo branco, linha de 3 px, preenchimento a 0,14;
  - campo de cor no painel e nos formulários de área.
- **Backend sem migration:**
  - a cor vai dentro de `geometry_json` (`{"pontos":[...],"cor":"#rrggbb"}`) só quando existe cor;
  - o formato antigo (lista) continua aceito;
  - criar e editar preservam um ao outro.
- **Testado:** PHP em `suite_fase_a.php` (gravar e ler cor, preservar polígono) e rodada3 §17. Capturas v17.
- **Decisões:** guardar a cor no `geometry_json` em vez de criar uma coluna.
- **Reverter:** `git revert 6dafb7e`. Áreas já gravadas com cor ficam com `geometry_json` em objeto: o código antigo espera uma lista e mostraria a área sem polígono. Antes de reverter, regravar sem cor ou converter com SQL (HIPÓTESE: não testado).

### Teste e documentação: commit final
- `tests/browser/mapa_rodada3.js`: modo `ANTES_REF` (capturas "antes") e a captura do diagrama d00.
- Este relatório e o ROADMAP.

## Pendências abertas pela rodada

- Sangria: hoje conta 2 fusões por trecho (+0,2 dB). Confirmar com a prática de campo.
- Tubo aberto pode sobrepor o bloco de baixo no diagrama.
- Cor da área dentro de `geometry_json`: se crescer, considerar uma coluna própria (migration aditiva).
- Validação manual pelo dono com a rede real no .89 (ver NÃO TESTADO).
