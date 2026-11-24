# Mapa — especificação para implementação (2026-11-24, rev. 4)
Fonte: protótipo aprovado "Mapa da rede — v3" (canvas https://claude.ai/artifact/9LfRN2YkozuTcWxXcJdmcp, arquivo MapaV3.dc.html) + editor da caixa (Main.dc.html). O protótipo é especificação, não código para copiar. Contexto: `claude/mapa-v4-decisao.md` (modelo que já existe), `claude/mapa-prototipo-v3.md` (dados reais e decisões), `claude/mapa-pesquisa-interface-v2.md` (por que foco/trilha).

## Princípio
Nova tela do /mapa sobre o backend que já existe (MapController, /api/mapa/*, map_nodes/map_ports/map_links, regras de porta, splitter, DIO, traçado, reservas, KML, OSRM). Backend só ganha o mínimo marcado como [novo]. **Tudo em um clique**: viu, clicou, abre e edita; mapa salva automático, com desfazer. **Antes de mudar qualquer coisa, casar com o que o /mapa atual já salva e já funciona.**

## Tela
1. **Barra esquerda (5)**: Selecionar · Ponto ▸ (CTO, CEO, Reserva) · Ligação ▸ (Fibra, Ethernet, Rádio) · Site ▸ (POP, Torre) · Área. Clique ativa a última opção do grupo e abre o submenu ao lado; rótulo fixo do grupo, ícone da última opção. Esc volta a Selecionar. Mover/Remover/Editar traçado são ações do elemento (painel, botão direito, Del).
2. **Busca única no topo** (CTO, CEO, cabo, POP, OLT, PON, rota, área, cliente) → **foco**: o mapa mostra a rede do elemento, o resto esmaecido (chave "só o foco"), enquadra sozinho; "Mapa inteiro" limpa. Clicar num elemento no mapa = mesmo foco.
   - CTO/CEO/cliente: caminho até a OLT. Cabo: caminho e fibras. POP/OLT/PON/DIO: cabos que saem dele.
3. **Painel do foco** (direita), de cima para baixo:
   - cabeçalho (tipo, situação, "em observação", botões **Diagrama** e **Como chegar** ao lado do título; coordenada abre o mapa);
   - **edição inline** (gestor): código, nome, descrição, situação; no cabo também tipo, fibras, rota (com "+ Nova rota"), cor e nome da rota, folga. A descrição (ex.: "Encruzilhada", "Adão sofá") é essencial na área rural;
   - aviso curto só quando há alerta (≥ 3 dB abaixo do previsto), apontando o trecho suspeito (sem quadro fixo de números);
   - **Daqui até a OLT** (trilha invertida): a própria caixa no topo, em destaque, com barra de sinal e números — ◆ previsto, ● última medida do técnico (com data), ▲ média dos clientes conectados (telemetria, quando houver); abaixo, cabos e caixas anteriores até DIO/PON. O principal fica visível sem rolar;
   - **Cabos que saem daqui** em fichas (só os diretos);
   - **Cabo: grade de fibras** na cor ABNT, **marcada automaticamente**: ativa = fibra que leva sinal da OLT (pela ligação/diagrama), com a potência prevista no destino; livre = apagada. Tubos agrupam a cada 12 fibras. Orienta a fusão;
   - **caixa sem origem**: ação "Encaixar no cabo mais próximo (sangria)", que divide o cabo e liga a caixa;
   - ações no fim: Mover, Remover (também no botão direito); técnico: Registrar pendência;
   - **Registro** no fim: alterações do elemento (quem, quando, o quê) com **↶ Desfazer** na mais recente; fotos (futuro).
4. **Desfazer geral**: botão "↶ Desfazer (n)" no topo e Ctrl+Z; cada alteração gera uma entrada de histórico com o estado anterior. Edições de texto em sequência no mesmo campo viram uma entrada só.
5. **Sangria**: CTO ou CEO colocada sobre um cabo (clique a até ~20 px da linha, ou botão direito no cabo → "inserir CTO/CEO aqui") divide o cabo em -A/-B com a caixa no meio; reservas ficam no trecho mais próximo.
6. **Traçado e distância**: editar o traçado (arrastar pontos, "+" para dobra) recalcula comprimento e potência na hora. Próximo passo: "seguir a estrada" com o OSRM que já existe (clica origem e destino, sistema sugere a via, usuário ajusta).
7. **Diagrama** em janela flutuante (duplo clique na caixa ou botão "Diagrama" no topo do painel), editável lá dentro, com "Tela cheia". Splitters e fusões ficam no diagrama.
   - **Salvar é obrigatório ou perguntado**: ao fechar, voltar ou sair da tela cheia com alterações, perguntar "Salvar alterações?" (Salvar / Descartar / Continuar editando).
   - **Rascunho automático**: alterações não salvas ficam guardadas (servidor, por usuário e caixa); ao reabrir: "Existem alterações não salvas de <data/hora>: continuar ou descartar".
   - **Edição simultânea**: ao abrir uma caixa que outro usuário está editando, mostrar "Fulano está editando desde hh:mm" e abrir só leitura (bloqueio simples por caixa com expiração); nunca descartar o rascunho de outra pessoa. Presença em tempo real (estilo Google Planilhas) é evolução futura.
8. **Reserva técnica**: ícone de rolo na cor da rota; presa ao cabo pela posição relativa (fração do comprimento), acompanha o traçado; clique abre edição (metros, remover).
9. **Consulta** (painel lateral, nunca modal): Área, OLT/PON, Rota, Ocupação, Situação, Sinal. Resultado em lista e **destacado no mapa**, resto esmaecido.
10. **Camadas** num botão. Futuro: clientes.
11. **Visual**: tema claro ISP Auxiliar; CTO = caixa (retângulo vertical com tampa e portas), CEO = cilindro, POP = casa, torre = antena, reserva = rolo; projeto = tracejado (só elementos em projeto); destaque = brilho na cor da rota; observação = halo âmbar + "!".
12. **Técnico/celular**: só leitura + pendência de campo. Celular: ajuste posterior.

## Nomes e códigos
- Código automático **com padrão configurável** (por POP, rota ou área), ex.: `CTO-<rota>-<nnn>` ou `CTO-<POP>-<nnn>`; nunca nomes soltos. Código não muda ao mover/renomear; nome e descrição são livres.

## Regras de cálculo (previsto)
- Tx da PON (ex.: +7 dBm); DIO = 2 conectores × 0,5 dB; cabo = km × 0,35 + 2 fusões × 0,1; splitters do catálogo do usuário (1x2 3,5 · 1x4 7,0 · 1x8 10,5 · 1x16 14 · desbalanceados 1/99…50/50 da planilha). Parâmetros configuráveis, nunca fixos no código.
- **Cascata por porta**: porta de splitter balanceado pode alimentar outro splitter da mesma caixa ou um cabo/drop para outra CTO; saída de desbalanceado idem.
- Observação: média dos clientes (ou medição do técnico) ≤ previsto − 3 dB → caixa em observação; se a anterior está normal, o cabo que chega fica em observação.
- Rastreio e cálculo no navegador sobre o grafo carregado; servidor só se o volume exigir.

## Backend: existe × novo
- [existe] nós/portas/links, pai/filho, splitter balanceado e desbalanceado, DIO, capacidade, situação, traçado, reservas, folga, comprimento manual, OSRM, KML, inverter sentido.
- [novo] código (com padrão) e descrição; rota com cor (`map_routes` + `map_links.route_id`); área hierárquica; cabo partindo de porta de splitter; ponta solta; trocar a ponta; sangria (dividir link); reserva com posição relativa; fibras ativas por cabo; histórico com estado anterior (registro + desfazer); medição do técnico (valor + data); pendência de campo; leitura pelo técnico; média dos clientes por CTO; **diagrama persistido com rascunho e bloqueio por caixa**.

## Ordem recomendada
0. Leitura (sem alterar): front atual do /mapa, o que já salva e como, endpoints, tabelas, contagens de dados; o que entra/fica fora; escrever `PLANO_FASE_A.md`. Parar para aprovação.
1. Backend mínimo da Fase A, migrations aditivas e reversíveis.
2. Tela nova do /mapa atrás de rota própria até ser aprovada.
3. Dados de teste da aba Lade/Russo/Patricia/SôRenato **no .89**; produção (.86) só com confirmação.
4. Telemetria (média dos clientes) quando houver vínculo ONU→CTO.
Fora agora: satélite com nomes de rua, seguir estrada automático, fotos, clientes no mapa, celular, presença em tempo real.
