# Relatório — diagrama da caixa, rodada 2 (servidor de testes .89)

Executado em 2026-12-10 no `main` de `/var/www/html/_isp_auxiliar_unificacao`, a partir de `f71b1cb`. Commits locais, sem push.
Marcação: **FATO** (visto no código, no banco ou no teste) · **HIPÓTESE** · **NÃO TESTADO** · **DECISÃO** (tomada sozinho).

## Resumo

- Todos os itens (1 a 8) foram corrigidos no front (`modules/isp_map/mapa/diagrama.js`, `app.js`, `app.css`, `mapa.html`, `power.js`). Sem biblioteca nova: o roteamento é próprio.
- Houve uma única mudança de backend: o layout de splitter recém-criado era gravado com a chave provisória e se perdia ao reabrir (ver "Bugs extras").
- O banco do .89 foi só **lido**: `map_history`, contagens de rascunho e trava, e `/api/mapa` por `tests/map/dump_api.php`. Nenhum seed rodou nele e nada foi apagado.
- FATO: no .89 **não havia rascunho nem trava** em nenhuma caixa (`map_diagram_drafts` = 0, `map_diagram_locks` = 0). O rascunho que você esperava na CTO-001 não estava gravado no servidor. Hipótese provável: o rascunho é guardado 1,5 s depois da última mudança, e o diagrama foi fechado ou descartado antes disso.
- Os testes rodaram só no schema descartável `isp_auxiliar_mapa_sim`, criado e removido pelos próprios testes.

## O que mudou, por item

| Item | Commit | O que mudou |
|---|---|---|
| teste | `13caece` | `tests/browser/mapa_diagrama_jornada.js`: jornada do usuário com verificação geométrica automática |
| 6 | `d2dd30e` | Pinos voltam a receber clique: a classe `.pin` do diagrama colidia com a regra global `.pin{pointer-events:none}` do marcador de busca (`app.css:68`). A classe passou a ser `.dgpin`. "Pino ocupado" agora diz qual ligação ocupa o pino. |
| 8 | `6449773` | O "z15,5" saiu; o nível de zoom fica só no tooltip da caixa de zoom. A barra de escala continua. |
| (backend) | `c2e4df4` | Posição de splitter criado persiste: o salvar troca `s:newN` por `s:<id>` no layout (`MapController`), e `suite_diagrama` confere. |
| 1 | `c923cb7` | Disposição em colunas: cabos que chegam à esquerda; splitters no meio, uma coluna por nível de cascata e alinhados à fonte; cabos que saem e portas à direita. Nenhum bloco nasce sobre outro. Soltar ou criar um bloco sobre outro afasta até a posição livre mais próxima. "Reorganizar" aplica a disposição. Junto: o mousedown do canvas engolia os cliques nos botões de zoom, Enquadrar e no menu de emenda, e o canvas não rola mais sozinho. |
| 2 | `132e0f6` | O lado dos pinos acompanha a posição (metade esquerda: borda direita; metade direita: borda esquerda), recalculado ao soltar e gravado no layout. Botão direito no cabo ou nas portas abre "Inverter lado". O selo CHEGA/SAI vem do sentido calculado do sinal; sem sentido determinado, mostra "?". |
| 3 | `33d27cf` | Roteamento ortogonal próprio (detalhes abaixo). |
| 4 | `0d36172` | Número da saída visível no pino, entrada marcada "E". No desbalanceado, as saídas mostram "1 · 20 %" e "2 · 80 %", com derivação/passagem no tooltip. dBm acima da linha e rótulo do destino com bolinha da cor da fibra ("● CB-011 F6"). |
| 5 | `8a5cfbd` | Splitter balanceado em verde-petróleo `#0f766e`, desbalanceado em oliva `#65741a`; nenhuma das duas é cor ABNT. Cordão splitter→splitter em cinza ardósia, contínuo e mais fino. Legenda atualizada. |
| 7 | `05ef083` | Mensagem "CB-001 chega no POP-001 sem porta definida (escolha a porta do DIO ou da PON)" no motor de potência e no painel do diagrama. |
| teste | `9124440` | O teste da fase A segue os rótulos novos de saída do splitter. |
| (corrida) | `9af8eef` | O salvar espera o rascunho automático em voo. Antes, o rascunho chegava ao servidor depois do salvamento e, ao reabrir, aparecia "Alterações não salvas". |

### Roteamento (item 3)

- A* numa grade ortogonal: passo de 10 px, mais as linhas exatas de cada pino, para a linha terminar no centro do pino.
- Cada linha sai do pino por um trecho reto para fora do bloco (no splitter, atravessa a faixa de rótulos) e contorna cartões e splitters com folga de 12 px.
- O custo penaliza curva, trecho já usado por outra linha (o que gera faixas separadas) e cruzamento.
- Marcador de emenda no trecho interno mais longo, sem encostar em outro marcador. A linha selecionada ou recém-criada é desenhada por cima.
- Cache por geometria. Durante o arraste de um bloco, aparece uma prévia simples; o roteamento completo roda ao soltar.
- Se o A* não acha caminho, cai na linha simples antiga. O teste mostraria isso como "atravessa".

### Item 7: potência na CTO-001 do .89

- FATO (`map_history` id 2566): em 2026-12-09 20:36, uma edição de traçado do CB-001 (ator `crimenio`) mudou a ponta A do **DIO-01 porta 6** para o **POP-001 sem porta**.
- Sem porta, não há caminho até a PON. O cálculo devolve "não determinado", o painel dizia "nenhum cabo com sinal chegando" e as saídas mostravam "—".
- **É dado, não bug do cálculo.** O bug era só de explicação: a mensagem dizia "POP-001 não é fonte óptica" e o diagrama não mostrava o motivo.
- Para voltar a ter potência no .89: no mapa, cabo CB-001 › Ponta A · porta › escolher `DIO-01 · DIO 6`. Pode ser também "Desfazer" no Registro, se ainda for o grupo mais recente seu. **Não alterei esse dado.**
- O estimado do editor já seguia o rascunho não salvo. O teste confere: splitter novo ligado numa saída livre do SP-3 mostra dBm antes de salvar.

### Item 6: causa da fusão F9 → F3

FATO: nenhum pino do diagrama recebia eventos de mouse, por causa da regra global `.pin{pointer-events:none}`.
- Arrastar a partir de um pino de cabo movia o cartão.
- A partir de um pino de splitter, fazia pan.
- Por isso a fusão nunca era criada.

O teste antigo (`mapa_fase_a.js`) dava falso positivo: conferia só o cabeçalho "Alterações não salvas", que já aparecia por causa do splitter criado. Agora ele confere que a ligação entrou.

## Bugs extras achados e corrigidos

1. Zoom +/−, Enquadrar e o menu de emenda (botão direito) não respondiam a clique real. O `render()` no mousedown recriava o botão antes do `click` (em `c923cb7`).
2. A posição de splitter recém-criado se perdia ao reabrir (backend, `c2e4df4`).
3. Uma corrida entre o rascunho automático e o salvar deixava um rascunho fantasma (commit final).
4. Um erro de JS (`draftAt` de diagrama já fechado) acontecia quando o rascunho respondia depois de fechar (commit final).

## Teste "antes" × "depois"

Jornada (`tests/browser/mapa_diagrama_jornada.js`):
- cria CTOs A, B e C e cabos 12FO A→B e B→C;
- abre o diagrama de B;
- insere splitters 1x8 e 20/80;
- faz a entrada do 20/80 pela F1 do A→B e a cascata 20 % → 1x8;
- funde F9 (A→B) em F3 (B→C) e liga a saída 80 % na F1 (B→C);
- inverte o lado de um cabo e volta;
- move o cabo A→B para o outro lado;
- salva, fecha, reabre e roda Reorganizar.

Também verifica a CTO-001 da demonstração (selos, potência, rascunho, e o caso "CB-001 no POP sem porta" reproduzido no banco descartável) e o zoom do mapa.

- **Antes** (código de `f71b1cb` + teste): 61 verificações, **22 falhas**. Lista em `/tmp/capturas/antes/resultado.txt`, capturas em `/tmp/capturas/antes/`. As principais:
  - "z14,6" visível;
  - linhas atravessando splitters na CTO-001;
  - dBm do rascunho em "—";
  - CB-001 sem sentido marcado SAI;
  - splitters e cabos sobrepostos;
  - pinos do lado errado;
  - sem "1 · 20 %", sem "E" e sem rótulo de destino;
  - **cascata, fusão F9→F3 e 80 % → F1 não criadas** (0 ligações);
  - o cabo não mudou de lado;
  - nada persistido.
- **Depois**: 63 verificações, **0 falhas** (`/tmp/capturas/depois/resultado.txt`), sem erro de console, em 3 execuções seguidas.
- Também depois:
  - `tests/browser/mapa_fase_a.js`: 46 verificações ok (`/tmp/capturas/depois/fase_a/`);
  - `bash tests/map/run_all.sh`: 13 execuções ok, incluindo `suite_diagrama` com a verificação nova de layout;
  - smokes `tests/Feature/Map*`, `Net*` e `FeatureFlagsSmoke`: todos ok.

Verificação geométrica automática, em cada etapa:
- nenhum par de blocos sobreposto;
- nenhum segmento de linha atravessando o interior de bloco ou do retângulo do triângulo do splitter;
- só segmentos ortogonais;
- cada linha começa e termina a menos de 0,6 px do centro dos pinos da ligação;
- os pinos de cada cabo estão na borda que corresponde à metade do diagrama em que o cabo está.

## NÃO TESTADO

- Login real e o vhost Apache com usuário logado. Os testes usam sessões fictícias de gestor com `php -S`, como na fase A.
- Caixas grandes: cabos de 144FO ou muitos splitters. O desempenho do roteamento (A* por linha) só foi exercitado com até ~10 ligações e cabos de 12FO. HIPÓTESE: em caixas muito cheias pode pesar ao soltar um bloco.
- Rascunhos de diagrama gravados antes desta rodada: não existe nenhum no .89. Um rascunho com layout antigo abre normalmente; blocos sem posição gravada entram na disposição automática.
- Impressão da planilha de fusão, celular e Firefox/Safari (só Chromium headless).
- `overflow: clip` exige navegador recente (Chrome 90+, Firefox 81+, Safari 16+). Em navegador antigo vale o `overflow: hidden` de antes.

## Decisões tomadas sozinho

- D14: a jornada usa uma **terceira CTO** e um **segundo cabo** (B→C). Com só um cabo entre duas CTOs não há "outro cabo" para a fusão F9→F3.
- D15: um cabo sem sentido de sinal fica na coluna pelo sentido do cadastro: ponta B na caixa vai à esquerda, senão à direita. O selo é "?".
- D16: "metade do diagrama" = meio entre o x mínimo e o x máximo de todos os blocos (o triângulo do splitter conta pela largura dele). O lado é recalculado ao soltar e gravado; "Inverter lado" sobrepõe até o próximo arraste.
- D17: folga mínima de 44 px entre blocos (trecho reto do pino + corredor). Com menos, a linha não tem por onde sair.
- D18: as cores dos splitters (petróleo e oliva) foram escolhidas fora das 12 tonalidades ABNT. O cordão é cinza ardósia `#64748b`, diferente do cinza da F10 (`#9ca3af`), e mais fino.
- D19: uma única mudança de backend, para a posição dos splitters criados persistir. Só no front, exigiria um segundo salvamento.
- D20: o item 7 não alterou dados do .89, só a explicação. A correção do CB-001 fica a seu critério.

## Como reverter

Tudo local, sem push e sem migration. Para desfazer a rodada inteira:

```sh
cd /var/www/html/_isp_auxiliar_unificacao
git log --oneline f71b1cb..HEAD        # conferir a lista
git revert --no-edit f71b1cb..HEAD     # reverte cada commit, do mais novo ao mais antigo
```

Para reverter só um item, use `git revert <commit>` da tabela acima. Os itens 2 a 5 dependem do item 1 (geometria em colunas): reverta na ordem inversa. A mudança de backend (`c2e4df4`) é independente.

## Arquivos de captura

- `/tmp/capturas/antes/`: resultado.txt, 01…10 e erro-*.png (fora do repositório).
- `/tmp/capturas/depois/`: resultado.txt e 01…10 (fora do repositório).
- `/tmp/capturas/depois/fase_a/`: teste da fase A.
