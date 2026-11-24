# Levantamento do servidor .89 para o mapa e o editor (2026-11-24)
Feito pelo Claude Code em modo somente leitura (SELECT em sessão READ ONLY, leitura de arquivos, curl). Cópia do doc `claude/mapa-levantamento-servidor-2026-11-24.md` do projeto no claude.ai.

## Fatos
- **Estrutura:** `main` em `_isp_auxiliar_unificacao`, servido por testes.ievo.com.br, com o cron `net_tick` a cada minuto e o backup do mapa às 02:17 (`scripts/backup_map.sh`). `isp_auxiliar` está em `release/pre-maps-v0`, sem `modules/`. Os links `isp_auxiliar_stable*` apontam para `pre-maps-v0` (sem mapa); `isp_auxiliar_candidate_current` aponta para o release `redesign-shell-2026-10-06` (com mapa). Há **10 worktrees** no .89.
- **Banco:** só `isp_auxiliar` local; o MkAuth é lido em .88 (somente leitura). O banco da produção (.86) não aparece daqui.
- **Dados do mapa no .89:** 8 nós (1 POP "iEvo", 3 CTO, 1 CEO, 3 OLT, duas delas provisórias), 49 portas, 4 links (1 com porta ligada), 0 splitters. Nomes genéricos, cabos sem comprimento, IDs pulando de 42 para 1330. **É dado de teste, não rede real.**
- **O que o backend já tem:**
  - splitter como nó filho de CEO/CTO/POP/torre, com razão balanceada (1x2 a 1x64) **e desbalanceada (5/95 a 50/50)** e portas `spl_in`/`spl_out`;
  - DIO;
  - capacidade da CTO em `attrs_json.capacity` (4/16);
  - catálogo `net_equipment_models` com `ports_json`, hoje só para equipamento ativo (OLT etc.);
  - `client_network_bindings` com `cto_port_id`;
  - import de cabos KML/KMZ (`/api/mapa/importar-cabos`).
- **Rotas do mapa** (`backend/routes.php` 97–109): `/mapa`, `/mapa/diagram.js`, `GET /api/mapa`, `POST /api/mapa/nos[/editar|/excluir]`, `/api/mapa/links[/editar|/excluir]`, `/api/mapa/importar-cabos`, `/api/mapa/rota`, `/api/mapa/portas[/editar|/excluir]`. Acesso exige perfil gestor.
- **O que não existe:** tabela de emenda/fusão, fibra individual ou tubo, e posição de diagrama. O `diagram.js` antigo (1202 linhas, sem dependências) guarda ligações e posições só na memória ("Diagrama ainda não é salvo").
- **Telemetria no .89:** parada desde 21/11. **De propósito**: a telemetria roda na produção; a do .89 é temporária. Não investigar.

## Conclusão
Não há rede real cadastrada nem modelo de emenda. **O editor da caixa (Fase C) não tem o que editar ainda.** A ordem A → B → C se confirma. O usuário confirmou que a produção (.86) não tem mapa.

## Consequências (OPINIÃO)
- A rede real não deve ser cadastrada no banco do .89, que recebe testes (`tests/map/`, `guard_real_db.php`). O cadastro real vai para a produção.
- Não há KMZ da rede: o cadastro será manual no mapa. A tela do mapa precisa ser boa para isso primeiro.
- O modelo de emenda (Fase C) precisa ser desenhado antes da implementação do editor, só no papel. Proposta inicial: uma tabela de emendas por caixa, cada ponta sendo (cabo + nº da fibra) ou uma porta (splitter/CTO); tubo derivado do número da fibra; posições do diagrama persistidas por caixa e compartilhadas.
- O catálogo de modelos já existe: estender para passivos (CTO, CEO) em vez de criar outro.
