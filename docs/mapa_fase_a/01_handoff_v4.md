# Mapa — handoff v4 (2026-11-24)
Cópia do doc `claude/mapa-handoff-v4.md` do projeto no claude.ai. Os caminhos `claude/...` citados abaixo correspondem aos arquivos desta pasta: `claude/mapa-repensar-mvp.md` = `04_fases_mvp.md`. O canvas do editor fica no claude.ai e não abre daqui; a especificação dele está nos §7 e §8.

## 1. Onde está
- Mockups v0, v1, v2 e v3 prontos na worktree `/var/www/html/_isp_auxiliar_mockup_mapa`, branch `docs/mockup-mapa`, commits locais até `e327bb3`. Sem push nem merge.
- Vistos em `http://192.168.23.89:8090/mapa-v3.html` (v1 e v2 nos endereços equivalentes). Publicação temporária só na rede interna; rollback em `docs/handoff-mockup-temp.md`.
- v3: 169 verificações, 0 falhas (v2 tinha 296). Jornada completa 101 cliques (hoje: 134).
- Nada do sistema real foi alterado. Banco e backend intactos.

## 2. Decisões que ficam de pé
1. **NODE → PORT → LINK** não muda. O banco já é isso (`map_nodes`, `map_ports`, `map_links` com `from_port_id`/`to_port_id`, traçado, lifecycle).
2. **Mapa = unifilar** (uma linha por cabo, com a geografia). **Diagrama da caixa = multifilar** (fibra a fibra). Vocabulário de projeto FTTH brasileiro; não inventar nomes.
3. **Painel direito é a árvore** (Busca · Camadas com olho · Árvore agrupável por Rede/Rota/Área · faixa de Propriedades). A árvore é a ficha: não existe painel de ficha separado. Isso funcionou e fica.
4. **Navegar é 100 % leitura.** Técnico vê tudo, não altera nada. Celular só consulta.
5. **Marcador claro com contorno escuro** sobre satélite. Nunca miolo escuro.
6. **Cores ABNT** (verde-amarelo) como padrão de fibra.
7. **Sem persistência do diagrama por enquanto**; quando houver, grava ligações **e** posições, compartilhadas.
8. Fases: **A** mapear e consultar · **B** conectar e operar · **C** emendar. Detalhe em `04_fases_mvp.md`.

## 3. O erro a corrigir (FATO, feedback do usuário com imagens, 2026-11-24)
**O diagrama v3 virou um desenho para ler e perdeu o editor.** O diagrama antigo (`modules/isp_map/diagram.js`, tema escuro) já tinha o modelo certo de interação:
- blocos de cabo como cartões arrastáveis, com os 12 pinos de fibra numerados e coloridos;
- **arrastar de um pino ao outro cria a ligação**, com roteamento ortogonal automático;
- o marcador de emenda fica **na linha**, com rótulo, e abre menu de botão direito (Fusão 0,2 dB · Conectorizado 0,35 dB · Passante 0 dB · Excluir conexão);
- painel direito com Função, Perda aplicada, Ponto A, Ponto B e o select "Como está emendado";
- splitter em triângulo com saídas numeradas; dBm estimado nas pontas; zoom e "← Voltar ao mapa".
Era cru em conteúdo, mas o jeito de mexer era melhor que o do v3.

Outros pontos do mesmo feedback:
- O diagrama abre dentro do mapa e confunde; devia ser **tela própria, com mais espaço**.
- **Ferramentas em barra lateral esquerda** (estilo Corel/Evotrix), não em barra no topo.
- **"Destacar caminho" ficou verde e some**; o antigo usava branco e lia muito melhor.
- Faltam ajustes de cor em geral; as imagens estão difíceis de ver.
- A árvore ficou boa, mas falta recurso para ficar realmente funcional.
- Referência que ele usa e gosta: **Evotrix** (editor de fluxo) — paleta lateral de componentes com "+", nós com portas, ligações curvas, tema claro limpo, zoom na barra.

## 4. Correção de rumo proposta (OPINIÃO)
### 4.1 Duas coisas, não três
- **Editor da caixa** (grafo, herdando a interação do diagrama antigo + acabamento do Evotrix): é onde se monta e se altera.
- **Planilha de fusão** (uma linha por emenda): é o que se confere e se imprime. Ver §8: precisa ser visual.
O "desenho em linhas retas" vira a **disposição automática padrão do editor**: fibras de passagem atravessam retas e só o que tem evento se destaca.

### 4.2 O editor da caixa
- **Tela própria**, com "← Voltar ao mapa". Não é sobreposição dentro do mapa.
- **Barra de ferramentas vertical à esquerda** (composição revista no §8).
- **Ligar arrastando de pino a pino**; a emenda nasce como Fusão e o tipo se troca no marcador.
- **Marcador de emenda na linha**, clicável, com menu de botão direito (trocar tipo, excluir).
- **Painel direito do editor**: propriedades do que está selecionado (Ponto A, Ponto B, tipo, perda, dBm estimado).
- **Arrastar blocos e splitters** (vários juntos); **Reorganizar** volta ao automático.
- Zoom e enquadrar no canto; roda do mouse.

### 4.3 Hipótese estrutural (OPINIÃO)
Mapa e diagrama são duas ferramentas com modelos de interação diferentes: o mapa é um visualizador geográfico com edição leve; o diagrama é um editor de grafo. **Separar os dois ambientes** (mapa com a árvore; editor da caixa com paleta lateral própria).

### 4.4 Destaque e cor
- Caminho destacado = **contorno por baixo da linha**, não troca de cor.
- Revisar o conjunto de cores do mapa com as capturas abertas, não no texto.

## 5. Próximos passos
1. ~~Propor o editor da caixa como referência visual aprovável~~ — **feito, ver §7 e §8.**
2. Não fazer rodada completa de mockup: **ajuste dirigido**.
3. Lembrar: o mockup é especificação, não código a copiar; a implementação reescreve no ISP_Auxiliar.
4. Backend da Fase A, quando chegar lá: `map_routes` + `map_links.route_id`; área/localidade no nó; leitura do mapa para o técnico; trocar a ponta do cabo entre caixas.

## 6. Regras de trabalho que não mudam
- **Nunca criar worktree, pasta ou branch nova sem ordem explícita.** A worktree `_isp_auxiliar_mockup_mapa` (branch `docs/mockup-mapa`) é só dos mockups.
- Nunca `git add -A`. Sem push, merge, force.
- Avisar antes de execução custosa; recomendar modelo e esforço.
- Prompts para o Claude Code em bloco de código.
- Critério de aceite: **menos superfície**, não mais. Se o verificador subir, a rodada errou.

## 7. Editor da caixa — referência aprovada (2026-11-24)
Referência interativa no claude.ai: canvas "Editor da caixa — referência v4", uma tela (CTO-014 de exemplo). É especificação, não código.

**Aprovado pelo usuário (FATO):** "extremamente melhor, mais funcional, mais didático"; a parte de splitagem "está dentro do que a gente imagina".
- **Tema claro** (sistema de design ISP Auxiliar: fundo #f6f3ee, cartões brancos, texto #1c2430, borda #e2e5ea, verde #127a5b). O escuro fica só como opção de comparação.
- **Destaque do caminho**: contorno por baixo da linha (escuro no tema claro, branco no escuro), resto esmaecido, cor da fibra preservada. Aprovado.
- Fibras claras (branco, amarelo, aqua) ganham contorno fino escuro no fundo claro.
- Potência estimada nas linhas dos cabos, nas portas e no splitter (entrada e cada saída) substitui o antigo indicador "fibra com sinal / sem sinal".
- Planilha de fusão como segunda aba da mesma tela.
- Layout: topo com "← Voltar ao mapa", caminho (Mapa › Rede › Rota), nome da caixa, abas Editor | Planilha de fusão, situação "Alterações não salvas" e Salvar; barra de ferramentas vertical à esquerda; área do diagrama com grade, zoom e Enquadrar; painel de propriedades à direita (300 px).
- Perdas de catálogo usadas: fusão 0,2 dB; conectorizado 0,35 dB; passante 0 dB; splitter balanceado 1x2 3,7 / 1x4 7,3 / 1x8 10,5 / 1x16 13,7 dB.

**Ajuste dirigido 1 (feito):** bloco inteiro arrastável; marcador só com símbolo (fusão ▢, conector ][, passante •), tipo e perda no tooltip; dBm pré-marcado na entrada e nas saídas do splitter; capacidade da CTO selecionável (4/8/16); passo do splitter igual ao das portas (28 px), então splitter→portas saem retas na disposição automática.

**Fica para depois:** arrastar vários blocos juntos; desfazer.

## 8. Feedback 2 sobre o editor (FATO, 2026-11-24, com captura) e decisões propostas
**Problemas vistos:**
- Movendo um bloco, as linhas embolam e não há como ajustar o traçado (criar pontos de dobra). O roteador do mockup é ingênuo; **não reescrever roteador à mão**: na implementação usar JointJS (MPL-2.0), roteador `manhattan` (desvia de blocos) + vértices editáveis pelo usuário.
- Ligação nova ficou por trás das outras: a selecionada ou recém-criada vai por cima.
- CB-007 (saída) caiu à esquerda, com os pinos do lado errado: bug da regra de posicionamento do mockup.

**Correção de modelo (o usuário tem razão):** um cabo **não tem sentido fixo**. A caixa B pode receber da A e devolver sinal para a A por outra fibra do mesmo cabo (splitter em B). O sentido é **por fibra, calculado** pela propagação do sinal a partir da OLT. Proposta:
- lado do bloco: o cabo que vem da caixa mais próxima da OLT (pelo mapa) fica à esquerda, os outros à direita, com opção de inverter;
- ligação só é recusada por pino ocupado ou mesmo elemento; duas fontes chegando à mesma fibra viram **aviso**, não bloqueio.

**Pedidos do usuário:**
- Criar cabo novo **dentro da caixa**, mesmo sem associação, e associá-lo depois à outra caixa. Proposta: fica marcado como pendente, "sem outra ponta", em amarelo de cautela, e aparece numa lista de pendências.
- Renomear cabo e corrigir o número de fibras direto no editor (reduzir só se as fibras retiradas estiverem livres).
- Menu de botão direito em **todo elemento** (cabo, fibra, porta, splitter), com dados e edição simples, em vez de menus separados.
- Portas da CTO mostrando cliente vinculado e porta.
- Barra esquerda: as ferramentas Fusão/Conector/Passante não fazem sentido ("qual a lógica da troca?"). O tipo de emenda é propriedade da ligação. Proposta: a barra fica com Selecionar · Splitter · Cabo (novo/existente) · Remover; a ligação nasce como Fusão e o tipo se troca no marcador. Um submenu "tipo de emenda" fica para depois, se fizer falta.
- Planilha de fusão: achou simples demais e difícil de ler. Precisa ser **visual**: agrupada por par de cabos, com bolinha de cor de cada fibra, "de → para", e boa para imprimir por caixa.

**Lacunas levantadas pelo Claude (OPINIÃO, para priorizar):**
- Cabos acima de 12FO com **tubos** (tubo + fibra, ex.: T2-F3), porque 24/36/48/72FO quebram o modelo atual.
- **Splitter desbalanceado** (10/90, 20/80, 30/70), comum em cascata rural. (Depois se viu que o backend já aceita: ver `02_levantamento_servidor_2026-11-24.md`.)
- **Sinal real da ONU × estimado** na porta (a telemetria já existe no ISP_Auxiliar): diferença grande aponta emenda ruim.
- Status da fibra: reservada, rompida.
- Histórico de quem alterou cada emenda; desfazer.
- Bloqueio simples por caixa se duas pessoas editarem ao mesmo tempo.

**Ponto de ordem:** o editor é da Fase C (emendar). O levantamento de 2026-11-24 confirmou que o mapa (Fase A) vem primeiro.
