# Novo /mapa — Etapa 0: levantamento e plano da Fase A

Data: 2026-11-24 (UTC). Base inspecionada: `main`, commit `4f5d8b8`, exclusivamente em `/var/www/html/_isp_auxiliar_unificacao`, servidor de testes .89.

**Entrega de planejamento; nenhuma implementação ou migration executada.** FATO = observado nesta inspeção; PROPOSTA = desenho ainda não aprovado; NÃO TESTADO = sem comprovação funcional nesta sessão. Referências abaixo usam `arquivo:linha`, relativas à raiz deste worktree; intervalos indicam o bloco de evidência.

## 1. Escopo, fontes e limites da verificação

- FATO: `git worktree list` foi o primeiro comando no projeto e confirmou o caminho acima em `[main]`. `git branch --show-current` confirmou `main`; `git status --short` inicialmente mostrou somente `?? docs/mapa_fase_a/`. Os documentos fornecidos já estavam presentes e não rastreados; preservá-los.
- Lidos: `AGENTS.md`, `CLAUDE.md`, `docs/CLAUDE_CODEX_HANDOFF.md`, `docs/ROADMAP_E_PENDENCIAS.md`, `docs/handoff-unificacao-2.md` e todos os nove arquivos fornecidos em `docs/mapa_fase_a/` (sete Markdown e dois protótipos).
- A instrução atual de trabalhar neste main prevalece sobre a orientação antiga de usar outro projeto para mapas em `AGENTS.md`. O handoff geral/roadmap ainda cita branches e contagens antigas; o Git e o banco foram reconfirmados nesta sessão.
- A ESPEC rev. 4 e os arquivos locais `prototipo/MapaV3.dc.html` e `prototipo/Main.dc.html` são referências de resultado visual/comportamento. Não copiar o runtime DC, constantes, dados ou roteador do protótipo para o produto. Nenhuma dependência foi baixada e nenhum serviço externo foi consultado.
- Leitura estática do front, controller, repository, migrations, testes e backup; consultas SQL somente no banco local configurado por este worktree. A configuração de conexão foi carregada em memória, sem exibir credenciais, sem inicializar a aplicação completa ou integrar com MkAuth.
- NÃO TESTADO: navegador autenticado, jornadas CRUD reais, concorrência real, tiles/OSRM em rede, execução/restauração de backup e estado da produção .86. Não houve login fornecido; não foi criado usuário. Não afirmar que uma jornada passou só porque sua implementação existe.
- Não rodar `tests/map/run_all.sh` nesta etapa: chama suítes que escrevem no banco (`tests/map/run_all.sh:10-38`, `tests/map/guard_real_db.php:2-3,31-36`). O guard aceita poucos nós sem provar isolamento. Foi executada apenas uma verificação PHP pura, em memória, de `MapPath`, descrita no §5.
- Única escrita autorizada e realizada: este arquivo. Sem mudança de código, configurações, cron, banco, roadmap, branch ou infraestrutura; sem commit, staging, push, merge ou deploy. Não investigar a telemetria parada no .89 (`00_LEIA_PRIMEIRO.md:13`).

## 2. Banco observado agora

FATO: snapshot em **2026-11-24 20:43:56 UTC**, banco local `isp_auxiliar`, versão **10.11.14-MariaDB-0+deb12u2**. A consulta retornou `@@session.tx_read_only = 1`. Comandos usados, na mesma conexão PDO:

```sql
SET SESSION TRANSACTION READ ONLY;
START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY;
SELECT VERSION(), DATABASE(), @@session.tx_read_only, UTC_TIMESTAMP();
SELECT TABLE_NAME FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = DATABASE() AND LEFT(TABLE_NAME, 4) = 'map_'
 ORDER BY TABLE_NAME;
SELECT COUNT(*) FROM map_nodes;
SELECT COUNT(*) FROM map_ports;
SELECT COUNT(*) FROM map_links;
-- Também: agrupamento por node_type, links com porta, links com path_json,
-- e metadados de colunas das tabelas map_* em information_schema.COLUMNS.
ROLLBACK;
```

| Tabela map_* encontrada | COUNT(*) exato, todas as empresas | Papel atual |
|---|---:|---|
| `map_nodes` | 8 | 1 POP, 3 CTO, 1 CEO, 3 OLT; nenhum splitter/DIO cadastrado |
| `map_ports` | 49 | Portas físicas/lógicas de nós |
| `map_links` | 4 | 1 link com alguma porta associada; 1 com `path_json` não nulo |

Não há outras tabelas com prefixo literal `map_` nesse snapshot. `path_json` não nulo não prova que existam reservas: não foi feita contagem de reservas individuais. Esses números são globais; a API filtra pelo provedor. Não expor nomes de clientes ou conteúdo operacional no plano. O levantamento anterior coincide nas contagens principais, mas não é usado como prova atual.

Estrutura viva corresponde às colunas das migrations 019–021: pontas de link obrigatórias (`from_node_id`/`to_node_id` NOT NULL), portas opcionais; `code` e `notes` já existem no nó. JSON aparece como LONGTEXT no MariaDB; conferir constraints com `SHOW CREATE TABLE` antes de redigir/aplicar DDL definitivo. Fonte versionada: `database/migrations/019_isp_map_core.sql:1-110`, `020_isp_map_lifecycle.sql:1-6`, `021_isp_map_ports.sql:1-3`. A existência das colunas não comprova registros no controle de migrations.

## 3. O que o /mapa atual já grava

### 3.1 Rotas, permissões e persistência

Todas as rotas estão em `backend/routes.php:97-109`. Alias de referência nesta seção: **MC** = `backend/Controllers/MapController.php`; **MR** = `backend/Infrastructure/Map/MapRepository.php`; **FR** = `modules/isp_map/isp-network-map.html`; **DG** = `modules/isp_map/diagram.js`.

| Endpoint | Método/controller | O que faz e onde fica | Evidência |
|---|---|---|---|
| `/mapa` e `/mapa/diagram.js` | GET `show`, `diagramScript` | Entregam HTML/JS autenticados, sem cache; não salvam topologia | MC:1425-1482 |
| `/api/mapa` | GET `data` | Lê nós, portas e links do provedor, defaults ópticos/folga e disponibilidade de roteamento | MC:32-55; MR:21-38 |
| `/api/mapa/nos` | POST `createNode` | `map_nodes`, portas geradas em `map_ports` e auditoria na mesma transação | MC:113-153; MR:64-89 |
| `/api/mapa/nos/editar` | POST `updateNode` | Nome, código, coordenadas/mover, pai, status, lifecycle, attrs, notes; sincroniza portas | MC:155-204,1167-1324; MR:97-113 |
| `/api/mapa/nos/excluir` | POST `deleteNode` | Bloqueia filhos, links e vínculos ativos; audita nó/portas e exclui | MC:206-247; MR:141-149,190-200 |
| `/api/mapa/links` | POST `createLink` | `map_links`: tipo/meio, pontas/nós/portas, rótulo, situação, comprimento manual, fibras, attrs e path | MC:638-680,959-1130; MR:237-265 |
| `/api/mapa/links/editar` | POST `updateLink` | Atualiza campos permitidos, traçado/reservas/folga, portas; permite inverter | MC:858-905,959-1130; MR:273-295 |
| `/api/mapa/links/excluir` | POST `deleteLink` | Audita link completo antes de excluir, em transação | MC:907-933 |
| `/api/mapa/importar-cabos` | POST `importCables` | Prévia KML/KMZ; `confirmar=1` grava seleção de links em transação | MC:700-814; FR:2432-2486 |
| `/api/mapa/rota` | POST `route` | Consulta OSRM configurável; devolve geometria, não cria rota cadastral nem grava cabo por si | MC:817-856; FR:2934-2962 |
| `/api/mapa/portas/editar` | POST `updatePort` | Rótulo, interna/externa, livre/reservada/defeito, parâmetros PON em attrs e auditoria | MC:312-385 |
| `/api/mapa/portas/excluir` | POST `deletePort` | Exclui porta livre, com proteções e auditoria | MC:387-418 |

FATO: leitura e página hoje exigem gestor; escrita exige gestor + CSRF `map`, isola provedor e valida pertencimento. Técnico ainda não tem leitura real. Referências: MC:32-44,1136-1164,1425-1464. Botões de perfil no JS são demonstração, nunca permissão de servidor. O novo GET, script e página precisam autorizar técnico; todos os comandos de topologia continuam proibidos para ele. Pendência de campo será uma permissão de escrita específica, distinta de editar rede.

### 3.2 Dados e comportamentos existentes confirmados no código

- **Nó:** `map_nodes.name`, `code`, `notes`, status operacional e lifecycle separado (`projeto/ativo/desativado`); coordenadas próprias para POP/torre/CTO/CEO. `code` aceita vazio e até 60 caracteres, não tem unicidade nem padrão configurável. `notes` aceita até 2.000 caracteres; já vira `desc` na leitura. Fontes: MC:1191-1245; MR:26-37,68-84,99; FR:865-871. Nome automático PREFIXO-NNN é convenção do front, não geração concorrente de código estável (FR:2518-2524).
- **Hierarquia física:** equipamentos obrigatoriamente em POP/torre; splitter dentro de POP/torre/CEO/CTO; DIO dentro de POP/torre. Filhos herdam posição. CTO/CEO continuam sem pai; logo CTO como item de POP no mesmo local pede mudança de validação, não tabela totalmente nova. MC:58-83,1246-1302; FR:877-893,1837-1914.
- **Portas/capacidade:** CTO por `attrs.capacity`; equipamento por famílias ETH/SFP/PON/FO; splitter gera entrada e saídas; DIO gera portas por capacidade. Reduzir capacidade ou trocar razão protege portas ocupadas. MC:428-580,1326-1367. PON guarda Tx e máximo por porta; defaults da OLT preenchem ausência, sem apagar valores próprios (MC:103-110,270-310,312-376; FR:685-703).
- **Links:** `medium` derivado de tipo no servidor; de fibra até 288 fibras; ambos os nós existem e diferem; porta pertence à ponta e provedor, mídia compatível, uso único, defeito bloqueia, reservada avisa, externa obrigatória entre caixas/sites. MC:935-1120. Duplicata hoje é por par de nós + tipo, em qualquer sentido, mesmo que portas difiram (MC:660-665; MR:222-231). Isso limita múltiplos cabos do mesmo tipo entre o mesmo par e precisa decisão.
- **Front grava nó/edição/movimento/exclusão:** FR:967-980,1421-1443,2267-2287,2549-2688. Falhas HTTP retornam mensagem; não existe autosave inline geral com desfazer.
- **Front grava cabo e traçado:** FR:3020-3228,3276-3294; `path` serializado pelo front é validado em `MapPath` e gravado como `map_links.path_json` pelo controller. Contagem/tipo construtivo/nome do cabo usam também attrs, além de `fiber_count` e `label` (FR:898-906,3125-3137).
- **Auditoria já persistida:** `map.node.*`, `map.port.*`, `map.link.*` vão para `audit_logs` via MC:1406-1418 e `backend/Infrastructure/Local/LocalRepository.php:511-537`. Updates de nó e porta têm antes/depois. Update/criação de link usam `linkForAudit`, que substitui os pontos pela sua **contagem** (MC:684-695,896); exclusão de link preserva objeto completo (MC:924-925). Portanto “histórico” é parcialmente existente, mas **desfazer completo, especialmente traçado, não existe**. Não reconstruir geometria a partir dessa contagem.

Classificação dos seis objetivos do `00_LEIA_PRIMEIRO.md` pela evidência desta sessão:

| Objetivo | Diagnóstico | Limite |
|---|---|---|
| Criar/editar/mover POP, CTO e CEO | Implementado; código/nome/capacidade parcialmente atendidos | UX nova e códigos configuráveis faltam; CRUD real NÃO TESTADO |
| Cabo manual com tipo, traçado, distância e situação | Implementado; reutilizar | Autosave/desfazer faltam; não confundir comprimento calculado com campo manual |
| POP listar itens | Implementado para ativos e DIO/splitter | CTO/CEO filha de POP ainda recusada; diagrama independente persistido falta |
| Splitters e potência em cascata | Splitters persistidos; cálculo do diagrama é local | Não há grafo persistido fibra a fibra nem cálculo confiável de rede inteira |
| Técnico/celular consulta | Backend bloqueia técnico; celular sem aceite | Exige permissão real; adaptação de celular fica posterior conforme ESPEC |
| Backup/rollback de produção | Script existe | Execução, cron e restore no .86 NÃO TESTADOS |

## 4. Diagrama antigo e cascata por porta

### 4.1 O que é apenas memória

FATO: FR:762-773 mantém `nodes`, `ports`, `links`, `cables`, `fiberStrands`, `splitters`, `connections`, `measurements` em arrays. `addCable` deriva fibras/cores/tubos por número (FR:798-813); `addSplitter`, `addConnection` e `addMeasurement` criam objetos locais (FR:825-849). `applyTopology` carrega `map_nodes/map_ports/map_links`, mas não reconstitui as emendas/posições do editor (FR:860-911). O splitter cadastrado no backend é nó/porta persistido; não equivale automaticamente ao objeto de splitter do editor antigo.

DG recebe esse estado por acessores (FR:3296-3320). Guarda conexões, tipo de emenda/perda, seleção/caminho, splitters e cabos locais; posições de blocos em `node.dgPos` (`DG:185-193`); pan/zoom em `dgView` (`DG:171`). Ligar pinos, trocar tipo, excluir ligação e trocar splitter alteram esses objetos (`DG:592-629,665-695,835-888`). Há arrastar blocos, zoom, rastreio e orçamento óptico locais (`DG:69-165,483-558`).

**NÃO ENCONTRADO:** chamada fetch/POST do módulo DG, localStorage/sessionStorage para salvar diagrama, endpoint/tabela de emendas ou layout, salvar compartilhado, rascunho por usuário/caixa, controle de versão ou lock. `closeDiagram` só fecha overlay e renderiza mapa (`DG:990-1001`); pode reabrir na mesma sessão de página e conservar objetos, mas reload/recarga de topologia perde as alterações (`FR:913-916`). “Posições salvas” no comentário é armazenamento em objeto JS, não banco. O botão Admin/Técnico local não é trava de segurança (DG:904-917).

### 4.2 Balanceado → cabo e balanceado → outro splitter na mesma caixa

**FATO pelo modelo/validador: já é possível**, com condições:

1. `splitterPortSpecs` cria `spl_in` e N `spl_out`, todas de mídia `fibra` (MC:97,1351-1367). Não existe regra que restrinja `spl_out` de balanceado a cliente.
2. A ponta do link deve ser o **nó splitter**, com `from_port_id` apontando para sua saída; não pode usar a CTO como nó e uma porta de seu filho (MC:1024-1029).
3. Para sair para outra caixa, marcar a saída como externa via `/portas/editar`; portas de splitter nascem internas (MC:547-550,1039-1041). Isso também vale para desbalanceado.
4. Para cascata interna: splitter S1 e S2, ambos filhos da mesma CTO/CEO; link de fibra entre `S1.spl_out[n]` e `S2.spl_in`. `siteIdOf`/`sameSite` identificam a caixa comum (MC:584-602,629-635), dispensando porta externa. São nós diferentes, então não cai na proibição de ligar nó a si mesmo.
5. A saída só pode alimentar **uma** ligação; usar saídas diferentes para ramificações distintas. O validador atual não garante sentido óptico entrada/saída, prevenção de ciclos nem cálculo automático da cascata. Acrescentar semântica de propagação, sem inventar restrição física de direção do cabo.

O front tem “Conectar” no splitter e seletores de portas compatíveis (`FR:1780-1824,707-721`), mas selecionar splitter como destino pelo clique na CTO ainda é limitado. A ESPEC chama “cabo partindo de porta de splitter” de novo; corrigir para **existente no backend, UX/cálculo a completar**, sem migration exclusiva para isso. Não foi criada cascata real para testar nesta etapa; o banco contém zero splitters. Um cabo multifibra ligado a uma porta ainda não identifica qual fibra recebeu sinal: isso exige o modelo do §8, não inferir que todas estão ativas.

## 5. Sangria, reservas e distância

**Sangria não é operação persistida disponível hoje.** Botões e menu estão desabilitados (`FR:1667,2111,3403`); não há endpoint correspondente em `backend/routes.php:97-109`. As funções antigas `abrirSangria` e `executarSangria` sobrevivem (`FR:2133-2242`): criam caixa e dois links nos arrays, geram fibras passantes/fusão em massa e removem original em memória. Usam distâncias retas e não repartem fielmente `path_json`, reservas, portas e histórico. Não reativar esse código como solução de produção.

**Reservas atuais são absolutas:** `{local, m, pos:[lat,lng]}`, posição opcional para registros antigos. Formato/validação: `backend/Infrastructure/Map/MapPath.php:10-21,97-148`; frontend: FR:2717-2728,2774-2779,2798-2848. Um clique/arraste projeta sobre o traçado naquele momento e grava latitude/longitude. Renderização usa a posição gravada (FR:1232-1242). Não existe fração persistida; mudar o traçado não garante que a reserva o acompanhe. Reservas antigas sem posição somam no total, mas não se pode inventar localização.

Comprimento atual: **traçado haversine + folga sobre traçado + soma de reservas**; `length_m` manual prevalece. Fonte: `MapPath.php:197-218`, FR:2737-2747. Verificação PHP pura nesta sessão: cabo [0,0]→[0,0.01], folga 10%, reserva de 30 m com `pos`; normalização preservou posição absoluta e o total calculado foi `traçado × 1,1 + 30`, sem escrita e com sucesso.

Divergência a decidir: `prototipo/MapaV3.dc.html:572` calcula `(traçado + reservas) × (1 + folga/100)`. PROPOSTA: preservar fórmula atual para evitar mudança silenciosa no comprimento/perda; ajustar o comportamento esperado explicitamente. Inversão atual reverte pontos, conserva reservas absolutas (`FR:3276-3287`); ao adotar fração, inverter exige `t → 1-t`.

## 6. ESPEC: existe × novo, corrigido pela inspeção

Fonte da lista: `mapa-especificacao-implementacao.md:34-46`. “Ausente” significa não encontrado nas rotas/modelo/frontend inspecionados e/ou nas tabelas map_* do snapshot; não é uma alegação sobre todos os sistemas deste servidor.

| Item da ESPEC | Estado confirmado | Evidência / complemento necessário |
|---|---|---|
| Nós/portas/links | Existe | MC:113-247,312-418,638-680,858-933; MR:21-38 |
| Pai/filho | Existe com limites | MC:1246-1302; CTO/CEO em site ainda não aceitas |
| Splitter balanceado/desbalanceado | Existe | MC:79-83,1326-1367; catálogo desbalanceado atual é subconjunto da ESPEC |
| DIO e capacidade | Existe | MC:428-530,1335-1343 |
| Situação | Existe | Migration 020; MC:1231-1238,1072-1079; separar de status óptico |
| Traçado, reservas, folga, comprimento manual | Existe | `MapPath.php:10-21,38-148,197-218`; reserva ainda absoluta |
| OSRM | Existe integração configurável | MC:817-856; disponibilidade local/rota real não testada; não é `map_routes` |
| KML/KMZ | Existe | MC:700-814; não prioritário para rede cadastrada à mão |
| Inverter sentido | Existe | MC:998-1004,1012-1015; FR:3276-3287; direção por fibra continua futura |
| Código e descrição | Parcial, já persistidos no nó | `map_nodes.code/notes`, MC:1199-1203,1240-1245; faltam padrão concorrente, estabilidade, unicidade e equivalente de cabo |
| Rotas com cor + route_id | Ausente | MR:30-32,275; adicionar `map_routes` e `map_links.route_id` |
| Área hierárquica | Ausente | `parent_node_id` é hierarquia física, não geográfica; tabela própria |
| Cabo saindo de splitter | Backend já permite | §4.2; melhorar UX, seleção da fibra e rastreio |
| Ponta solta | Ausente | Migration 019:69-70 e MC:989-994 exigem dois nós |
| Trocar ponta | Parcial | MC:995-1005 aceita mesmo site ou inversão; outra caixa/site não |
| Sangria persistida | Ausente | §5; função antiga só local e ações desabilitadas |
| Reserva relativa | Ausente | `MapPath.php:123-130` só conserva `pos` |
| Fibras ativas por cabo | Só representação local/derivação de capacidade | FR:798-813; sem ligações por fibra persistidas nem prova de sinal |
| Histórico com estado anterior + desfazer | Parcial | MC:193-195,684-695,896; `audit_logs` existente, sem undo; geometria resumida |
| Medição técnico com data | Só objeto local | FR:846-849; sem tabela/API específica map_* |
| Pendência de campo | Ausente no /mapa | Rotas atuais não têm comando correspondente; não usar notes de rede como atalho |
| Técnico leitura | Ausente no backend | MC:32-44,1425-1464 |
| Média clientes por CTO | Não integrada ao /mapa | GET só topologia/defaults; MR:165-186 consulta vínculos para proteções, não média RX |
| Diagrama persistido, rascunho e bloqueio | Ausente | §4.1; nenhum armazenamento ou endpoint correspondente |

## 7. Recursos atuais pouco ou nada representados no protótipo

Decisões abaixo são PROPOSTAS de preservação, sujeitas ao aceite; não remover recurso funcional do backend.

| Recurso atual / fonte | Entra ou fica fora da nova superfície | Motivo |
|---|---|---|
| Busca por coordenada decimal/DMS/link Google e pin temporário; deep link `?no`, `?lat`, `?lng` (FR:919-940,2289-2430; MC:1469-1474) | Entra na busca única / preserva links | Ajuda cadastro rural, dispensa nova tela |
| Alternância de fundos/overzoom, inclusive satélite com ruas (FR:1025-1100) | Preservar opções já prontas em Camadas; expansão de ruas fora | Não regredir navegação; ESPEC exclui trabalho novo de ruas |
| KML/KMZ com prévia, raio, seleção e confirmação (FR:2432-2486) | Fora da barra principal; manter acesso secundário gestor | Importação ocasional, cadastro inicial será manual |
| “Seguir rua” OSRM (FR:2934-2962) | Fora do aceite principal; preservar quando configurado | ESPEC o deixa para próximo passo; não ligar serviço agora |
| Comprimento manual e detalhe traçado/folga/reservas (FR:2759-2773,3167-3169) | Entra nas propriedades avançadas do cabo | Medição real deve prevalecer, com indicação “manual” |
| Rótulo de porta, interna/externa, reservada/defeito, avisos Ethernet >100 m (FR:3230-3274; MC:1031-1056) | Entra em propriedades de equipamento/porta, sob demanda | Evita perder proteção e informação operacional |
| Tx/máximo PON, defaults da OLT (FR:685-703,2533-2547) | Entra no contexto PON/OLT | Necessário para previsto e ocupação, sem campos fixos em toda caixa |
| Ficha real da CTO, vínculo cliente/ONU (FR:1969-2017) | Entra como link/contexto; sem duplicar tela de vínculos | Preservar navegação existente; média requer integração própria |
| Contador “a detalhar”, filtros de tipos/status/lifecycle (FR:1484-1545) | Entra como consulta/camadas e pendências de cadastro | Informação útil com menos painéis; não confundir ponta em POP com ponta solta |
| Tema escuro atual, ferramentas globais Mover/Remover e filtros sempre abertos | Fora da superfície padrão nova | ESPEC pede claro e ações do elemento; manter /mapa atual até aceite |
| Alternador Admin/Técnico do editor (DG:904-917) | Fora do produto | Perfil vem da sessão e do servidor |
| Editor experimental local, cabos/fusões locais e sangria em memória (DG:592-629,904-983; FR:2185-2242) | Fora do fluxo novo de gravação enquanto não persistido | Não oferecer ações que aparentem salvar e se percam ao recarregar |

## 8. Modelo proposto: migrations aditivas e reversíveis

**PROPOSTA, não SQL aplicado.** Usar identificadores provisórios M-A1…M-A8; escolher os próximos números livres no momento da implementação (022/023 foram citados em planos antigos, e há migrations até 048). Não sobrescrever numeração nem reaplicar seeds antigos. Separar DDL, backfill e habilitação da UI. Cada migration terá UP e DOWN explícitos, pré-condições, contagens e verificação do esquema real; DDL no MariaDB não é revertido por `ROLLBACK` da aplicação.

Regras comuns: provedor em toda tabela; validação de FK também no provedor; índices por provedor/entidade; timestamps UTC e ator estável (usuário externo pode não ter `app_users.id`, como MC:1153-1163); nada de credenciais nos snapshots. Não renomear/apagar colunas atuais. Nenhum backfill substitui código, nome, notas, geometria ou vínculo existente sem relatório e aprovação específica.

| Migration proposta | UP aditivo / descrição concreta | DOWN e preservação |
|---|---|---|
| **M-A1 Identificação** | Reusar `map_nodes.code/notes`; adicionar `map_links.code VARCHAR(60) NULL` e `description TEXT NULL`. Criar `map_code_sequences` com provedor, tipo, escopo POP/rota/área, contador e padrão versionado. Gerar código em transação, com trava da sequência e unicidade por escopo aprovado; não usar MAX+1 no browser. `name` permanece livre; código emitido não muda ao mover/renomear. Não criar outro description no nó. | Desligar emissão, exportar novos códigos/descrições/contadores, remover apenas colunas/tabela novas. Índice UNIQUE em código antigo só depois de auditar duplicatas e normalização; não incluí-lo cegamente no primeiro UP. |
| **M-A2 Rota e área** | `map_routes(id, provider_id, code, name, color, created_at, updated_at)` + `map_links.route_id NULL` indexado/FK. `map_areas(id, provider_id, parent_area_id NULL, code, name, geometry_json NULL, ...)` + `map_nodes.area_id NULL`. Área usa lista de adjacência; impedir ciclos e pai de outro provedor; polígono opcional, não obrigatório para classificar. Rota cadastral é agrupamento de cabos, não retorno do OSRM. | Exportar atribuições; remover FKs/índices/colunas novas antes das tabelas; filhos de área impedem exclusão ou exigem reparent explícito. Código/descrição não dependem de existir área/rota. |
| **M-A3 Revisão e histórico** | Adicionar `revision BIGINT UNSIGNED NOT NULL DEFAULT 0` a nós/portas/links e novas entidades editáveis. `map_change_sets(id, provider_id, actor_key, actor_label, operation_key, action, created_at, undone_by_change_id NULL)` e `map_change_items(change_set_id, entity_kind, entity_id, before_json, after_json, before_revision, after_revision)`. Snapshot **completo**, inclusive path, portas sincronizadas e vínculos afetados; envelope com versão de formato. Uma ação composta é um change set. Reusar audit_logs como auditoria geral, sem fingir que já contém undo integral. | Desativar undo e novos escritores; exportar histórico; tirar novas colunas/tabelas. Rollback operacional preferido conserva histórico e revisões. Reversão de negócio gera outro change set, nunca apaga auditoria. |
| **M-A4 Ponta solta e reserva relativa** | Para manter `map_links` com FKs NOT NULL, proposta aditiva: nó técnico `node_type='cable_end'` por ponta livre, com coordenada e sem portas; tabela nova `map_cable_ends(provider_id, link_id, end_side, anchor_node_id, ...)`, UNIQUE(link_id,end_side), identifica a âncora. A API nova apresenta `node_id=null` e posição ao usuário. Nunca tratar âncora como caixa/site ou fonte óptica. Para reservas: acrescentar `map_link_reserves(id, provider_id, link_id, position_fraction DECIMAL(12,10) NULL, meters, label, legacy_pos_json, ...)`, fração 0…1; NULL apenas para reserva antiga sem posição. Reusar e conservar path_json antigo como ponte de compatibilidade; versão de representação no payload. | Reserva: regenerar formato absoluto a partir de t + traçado final antes de voltar leitor antigo; nunca apagar cópia original do backfill. Ponta solta: exportar e bloquear DOWN enquanto houver âncoras referenciadas; conectar ou preservar pendências antes. Nova tabela não torna rollback dos dados automaticamente sem perda. Ver alternativas abaixo. |
| **M-A5 Continuidade/fibras e parâmetros** | `map_fiber_connections` por caixa: cada terminal referencia (link_id, fiber_no) ou port_id, tipo de junção, perda/configuração, revision. `map_terminal_uses` com chave única do terminal **na caixa** materializa exclusividade entre conexões; fibra tem duas extremidades distintas. `map_link_fiber_state(link_id, fiber_no, status, ...)` somente para reserva/rompimento administrativo, não para inventar sinal. Fibras ativas e direção vêm do grafo a partir da PON, com fonte/versão, calculadas no navegador; não persistir booleano ativo manual como verdade. Reusar ports/splitter/DIO existentes. Parâmetros configuráveis via provider_settings; estender catálogo existente de modelos passivos com migration separada (o ENUM atual só admite ativos, `047_net_equipment_catalog.sql:13-19`). | Exportar conexões/estados antes de remover tabelas; manter tabelas e ocultar editor no rollback operacional. Sem continuidade suficiente, UI informa “não determinado”, não “livre”. Reverter extensão do catálogo só se não houver modelos novos em uso. |
| **M-A6 Medição e pendência** | `map_measurements(id, provider_id, node_id, port_id NULL, link_id NULL, fiber_no NULL, value_dbm, measured_at, actor_key, wavelength_nm NULL, note, created_at, ...)`: caixa obrigatória e alvo específico coerente; separar instante da medição do cadastro. `map_field_issues(id, provider_id, node_id NULL, link_id NULL, description, status, actor_key, reported_at, ...)`: pelo menos um alvo válido; mudanças também versionadas/historiadas. Histórico de medições é append-only; correção rastreável. | Exportar registros; desligar endpoints antes de DOWN. Não alterar valores de telemetria nem usar só uma medida sem alvo para comparar perdas distintas. |
| **M-A7 Diagrama publicado e rascunho** | `map_diagrams(provider_id, box_node_id, revision, layout_json, schema_version, updated_by_actor, updated_at)` UNIQUE(provedor,caixa). Ligações publicadas referenciam M-A5; layout usa IDs estáveis e guarda posições/vértices, não HTML/SVG. `map_diagram_drafts(provider_id, box_node_id, actor_key, base_revision, draft_revision, payload_json, schema_version, saved_at)` UNIQUE(provedor,caixa,ator). Snapshot privado pode incluir intenções ainda não publicadas; não gravar nós/splitters globais ao apenas arrastar no rascunho. | Exportar layouts/rascunhos; desabilitar novo editor antes de remover tabelas. Rollback de aplicação preserva os rascunhos; não limpar rascunhos de outras pessoas. |
| **M-A8 Bloqueio do diagrama** | `map_diagram_locks(provider_id, box_node_id, actor_key, token_hash, acquired_at, expires_at, base_revision)` PK(provedor,caixa). Aquisição/renovação/release atômicos; tempo do servidor, token de posse não impresso. Renovação periódica e expiração configurável; perder lock torna editor só leitura e mantém draft. Save exige lock válido + revisão-base atual e publica conexões/layout/histórico na mesma transação. | Desligar escritores do editor; liberar locks do fluxo novo, conservar drafts; remover somente tabela de locks. Nunca remover lock ativo de outra pessoa só porque navegador abriu caixa. |

**Decisão estrutural M-A4:** a âncora técnica evita mudar a nulabilidade das pontas existentes, mas exige compatibilidade explícita nos dois fronts/API: ocultar âncoras na árvore, mapear geometria, não contá-las como caixas e impedir edição antiga que as corrompa. O front atual filtra tipos e não tem ícone para `cable_end` (FR:640-648,753-755,1119-1124); logo essa proposta só pode ser habilitada depois do adaptador e dos testes. Alternativa menor é tornar `from_node_id/to_node_id` anuláveis e adicionar coordenadas de pontas, porém isso altera o contrato existente e não é DDL estritamente aditivo; **não adotar sem decisão explícita**. Não simular caixa de rede inexistente nem deixar referência a caixa apagada para satisfazer FK.

**Reservas, compatibilidade e backfill:** projetar pos antiga no comprimento geodésico acumulado da polilinha para obter t; distância até a linha fora de tolerância vai para revisão, sem aproximação silenciosa. Guardar original, identidade e versão. Sem posição antiga, deixar pendente. Todos os escritores antigos de `path` precisam reconciliar reservas na mesma transação ou recusar versão desatualizada; não manter dois conjuntos independentes. Novas leituras usam tabela quando convertida, legado caso contrário. Enquanto houver front antigo, o servidor materializa pos absoluta compatível em path_json, com snapshot integral anterior para rollback. t refere-se ao traçado, não a length_m manual, folga ou soma de reservas.

**Concorrência:** revisão esperada em todo comando; update condicional com 409 em conflito; operation_key para repetição de requisição sem duplicar evento. Reserva de portas/terminais sob trava de linhas na transação, não apenas SELECT prévio. O lock de caixa protege edição de diagrama, mas também coordenar alteração de links/portas daquela caixa pelo mapa. Undo não sobrescreve revisão modificada por outro usuário; criação/exclusão e sincronização de portas usam antes/depois do agregado inteiro, com validação de dependências.

## 9. Operações e cálculo propostos

### Sangria persistida

Novo comando específico (nome a confirmar, ex. POST `/api/mapa/links/dividir`), nunca sequência de três POSTs independentes no browser. No servidor: validar gestor/CSRF/provedor/revisão; bloquear link, pontas e dependências; projetar clique sobre segmento; criar ou associar CTO/CEO; dividir polilinha com a coordenada da caixa nas pontas novas; copiar tipo, lifecycle, rota, attrs e quantidade de fibras; preservar portas externas originais em A/B e registrar continuidade correspondente na caixa. Caixa existente já ligada exige validação própria.

Gerar códigos -A/-B sem colidir; conservar identidade do original no histórico e relações de substituição. Redistribuir cada reserva uma única vez pelo comprimento acumulado: corte s, t<s → t/s; t>s → (t-s)/(1-s). Reserva exatamente no corte precisa regra única aprovada. Comprimento zero ou corte em extremidade deve ser recusado. Preservar metros totais das reservas. Length_m manual não pode ser copiado integralmente para ambos os trechos: propor rateio pela geometria, com confirmação/possibilidade de informar valores; soma conserva o comprimento original.

Conexões nas extremidades passam a referenciar o trecho correto; transportar estados de fibras e vínculos dependentes. No primeiro passo geográfico, não criar fusões fictícias: continuidade deve ser marcada como passante/pendente conforme regra aprovada. Guardar original e criados em um change set; simular falha intermediária deve deixar zero alteração. Undo restaura cabo anterior somente se dependências/revisões ainda permitirem.

### Fibras ativas, potência e observação

Reutilizar grafo NODE→PORT→LINK, expandindo para terminais por fibra só onde necessário. Tx vem da PON, default da OLT apenas se explicitamente configurado; splitter usa razão/saída e perdas de catálogo. Faltando fonte, fibra, conexão ou catálogo, devolver “não determinado/estimado” com motivo. Sentido vem da propagação por fibra, não de from/to geográfico. Detectar ciclos, múltiplas fontes e ambiguidades; não escolher uma origem arbitrária nem presumir sinal pela existência do cabo.

Comparar previsto com medida técnica/média ONU apenas no mesmo alvo óptico, unidade, janela temporal e comprimento de onda compatíveis. Observação ≤ previsto−3 dB, conforme ESPEC; trecho suspeito é hipótese operacional, não defeito comprovado. Parâmetros e planilha desbalanceada devem ser confirmados; não copiar `BAL/DESB/Tx` fixos do mockup. Média dos clientes entra depois de vínculo ONU→CTO confirmado, sem reativar coleta no .89.

## 10. Etapas pequenas: objetivo, arquivos, teste, risco e rollback

Tudo abaixo é trabalho futuro condicionado à aprovação do plano. Permanecer no main/caminho autorizado, sem criar branch, worktree ou pasta de projeto. Arquivos novos só serão criados na execução autorizada, em estrutura existente. Rota piloto é rota da mesma aplicação, não outro sistema/vhost. Modelo/esforço são recomendações para futuras tarefas: raciocínio alto em modelo/concorrência; médio em UI e CRUD delimitado; não representam delegação ou contratação.

| Etapa | Objetivo e arquivos previstos | Testes/aceite antes de seguir | Risco e rollback |
|---|---|---|---|
| **1a Contratos e compatibilidade** | MC/MR, rotas, testes/map; fechar decisões §11, payload versionado e estratégia de ponta/reserva, sem UI nova | Fixtures de topologia existente, legacy null path, hierarquias/links/portas reais; medir GET e garantir IDs/valores idênticos; testar técnico negado hoje como baseline | Médio; reverter somente commit delimitado, sem migration. Esforço alto |
| **1b Código/descrição** | M-A1 em database/migrations + DOWN em scripts; MC/MR e testes | Banco isolado autorizado: UP/DOWN/UP, código concorrente sem colisão, estabilidade ao mover/renomear; códigos legados preservados | Médio; desligar emissão e conservar esquema novo; DOWN só após exportar novos dados. Alto |
| **1c Rota/área** | M-A2, MC/MR, rotas | Hierarquia sem ciclo/cross-provider; exclusão com dependências; cabo legado sem rota idêntico; UP/DOWN/UP | Médio; desabilitar UI, preservar dados; reversão DDL conforme §8. Médio |
| **1d Histórico/revisões** | M-A3, MC/MR e serviço pequeno de comandos/histórico, testes/map | Snapshot integral de path, redução de portas, delete/recreate, undo composto; falha em auditoria reverte ação; requisição repetida e dois usuários geram resultado coerente/409 | Alto; desligar undo, voltar escritor compatível sem apagar eventos. Alto |
| **1e Técnico consulta** | MC `data/show/diagramScript`, AccessControl se necessário, rotas e front | Gestor CRUD, técnico GET e todos POSTs topológicos 403, sem sessão negado, isolamento por provedor, CSRF 419 | Médio; voltar permissões anteriores, sem mexer dados. Médio |
| **1f Reserva relativa** | Parte reservas de M-A4, MapPath, MC/MR, dois leitores/escritores do front | Curva, inversão t→1−t, mudança de traçado/ponta, legacy sem pos, t=0/1 e cabo de comprimento zero; metros e fórmula invariantes; reconciliação com cliente antigo | Alto; leitor legado usa pos materializada, restaurar snapshots se necessário; manter tabela para não perder precisão. Alto |
| **1g Ponta/troca de ponta** | Parte ponta de M-A4, MC/MR, validação e adaptador no front atual | Ponta livre mantém geometria; conectar noutra caixa respeita mídia/ocupação, soltar não deixa FK órfã; impedir operações antigas incompatíveis; carga de ambos fronts | Alto; desabilitar criação de pendentes; não retirar âncoras ainda referenciadas. Alto |
| **1h Sangria geográfica** | Comando novo, MC/MR/MapPath + testes; usa 1d/1f/1g | Corte em polilinha, reservas antes/depois/no corte, manual, rota/portas/dependências; falha injetada tudo-ou-nada; undo recompõe original | Alto; desligar comando; undo por revisão, sem DELETE manual. Alto |
| **2a Nova tela somente leitura** | Novo HTML/JS em modules/isp_map, rota ex. `/mapa/novo` + MC/rotas; manter /mapa atual | Comparação visual com protótipo: 5 grupos, busca única/foco, painel direito/trilha, consulta/camadas, satélite e contraste, teclado; mesma topologia dos dois fronts; sem criar dados | Médio; retirar navegação para piloto e voltar /mapa. Médio |
| **2b Edição leve nova** | Front piloto + contratos existentes/novos; MC se necessário | Criar/mover/editar/reabrir; texto agrupado em um undo; rede lenta/falha não mostra falso “salvo”; Ctrl+Z fora de inputs reverte só ação correta; caixa sem origem e ações contextuais | Alto; voltar rota antiga compatível, guardar histórico/dados novos. Médio/alto |
| **3a Continuidade/cálculo** | M-A5 e motor JS puro reutilizando conceitos DG, MR/MC | Cascata balanceada/desbalanceada dentro/fora, retorno por outra fibra, 24/48FO com tubos, ciclo/duas fontes, fonte ausente, porta ocupada, não confundir fibras físicas e sinal | Alto; ocultar cálculo/grade ativa e conservar conexões; nunca alterar coleta. Alto |
| **3b Medição/pendência** | M-A6 + endpoints próprios e painel | Ator/data/alvo corretos, permissão limitada do técnico, limites dBm e datas, pendência sem editar topologia, antes/depois e correção de medida | Médio; desabilitar formulários, preservar registros. Médio |
| **3c Persistência publicada** | M-A7 (publicado), M-A8 e API diagramas; novo editor com referência Main | Duas sessões/mesma caixa, lock expira, token inválido, save com revisão antiga, publicação de posições/conexões em transação, leitura de layout após reload | Alto; bloquear escrita nova, manter tabelas. Alto |
| **3d Rascunho e saídas** | Restante M-A7, front editor, endpoints de drafts; painel flutuante e tela cheia com mesmo documento/lock | Autosave de draft privado, recuperar após reload/desconexão; Salvar/Descartar/Continuar ao fechar/voltar/tela cheia; outro ator não apaga draft; perder lock não perde trabalho | Alto; só leitura no editor, drafts preservados. Alto |
| **4 Integração e aceite** | Fixtures aprovadas, tests/map e docs de aceite/handoff | Dados Lade/Russo/Patricia/SôRenato somente .89 em ambiente de teste autorizado, sem importar neste momento; jornadas e comparação visual, sem tratar dados do mockup como cadastro já validado | Médio; remover apenas fixtures rastreadas por lote e sem dependências, com autorização. Médio |
| **5 Produção, execução separada** | Runbook, backup/deploy/rollback revisados | Conferir .86, backup restaurável, migrations necessárias/flags, smoke gestor/técnico e manual real; confirmação explícita na conversa de execução | Alto; voltar release e manter schema compatível; restauração de dados só com avaliação de novas gravações. Alto |

Cada etapa começa por status/baseline e termina com diff delimitado, lint PHP dos arquivos alterados e testes pertinentes. Suítes que escrevem exigem banco isolado previamente autorizado, sem criação silenciosa de schema/pastas/usuários. Só ampliar testes se mudança/falha justificar. Gate: não passar à próxima etapa com conflito de dados, falha de teste ou resultado “não determinado” disfarçado de potência/fibra livre.

### Recorte de entrega recomendado

PROPOSTA: Fase A geográfica utilizável encerra em **2b**, com etapas 1a–1h e segurança de gravação; preservar portas/splitters/DIO atuais. O modelo de fibras/diagrama/rascunho/lock está planejado explicitamente em **3a–3d** e não deve ser esquecido nem implementado implicitamente dentro da troca visual. Se “novo /mapa” significa cumprir toda a ESPEC rev. 4 antes do primeiro aceite, incorporar esse bloco ao aceite da Fase A e estimá-lo como entrega separada maior. Sem 3a, não prometer fibras ativas ou potência completa; sem 3c/3d, o botão do novo editor não oferece edição descartável silenciosamente.

**Fora do trabalho novo agora:** fotos, clientes como marcadores, presença em tempo real, nova integração de tiles/nomes de rua, seguir estrada automático como requisito, rack/bandejas completo, adaptação específica de celular. Rede real não é cadastrada no .89. Leitura móvel básica pode ser verificada, mas não declarar aceite móvel completo. A rota de produção, backup e deploy não estão autorizados por este plano.

### Caminho até .86, apenas descrição

Antes de executar: reconfirmar versão SQL, engine/constraints, tabela de migrations, usuários/perfis, catálogo e colunas já aplicadas no .86; não aplicar 019–021 nem 030–048 em bloco sem verificar o que já existe. Não se confirmou o estado da produção nesta sessão. Inventariar dependências do mapa e da integração escolhida; flags permanecem desligadas até smoke. Backup prévio de banco/config/dados relevantes com restore ensaiado; implantação por release e autorização explícita no momento.

`scripts/backup_map.sh:1-42` já seleciona dinamicamente map_* e vínculos, usa dump consistente, gzip e retenção; sua existência não prova cron ativo ou restore. Novas tabelas map_* entram no filtro, mas provider_settings, catálogo, usuários referenciados e audit_logs **não** entram: prever backup consistente das dependências ou backup completo antes de migrar. Não rodar o script nesta etapa: cria arquivos e pode aplicar retenção. Rollback operacional preferencial mantém DDL aditivo e volta código compatível; DOWN com dados novos exige exportação/pré-condições. Restore integral após cadastro real pode perder alterações posteriores e nunca é rollback automático de UI.

## 11. Dúvidas para decisão do usuário

1. **Aceite da Fase A:** primeiro entregar mapa/cadastro manual até 2b ou exigir também editor persistido + rascunho + lock (3a–3d) antes de usar? ESPEC:24-27 inclui editor; `00_LEIA_PRIMEIRO.md:27-38` e `01_handoff_v4.md:114` o colocam na Fase C.
2. **Folga:** manter cálculo atual só sobre traçado (recomendado) ou adotar fórmula do protótipo que inclui reservas? Como repartir length_m manual na sangria e a reserva exatamente no ponto de corte?
3. **Código:** escopo POP/rota/área, máscara inicial, unicidade por tipo ou toda rede, comportamento quando não há escopo, tamanho/normalização e migração de códigos existentes. Nome/descrição livres; código permanece estável mesmo após troca de rota/área.
4. **Ponta solta:** aprovar âncora técnica aditiva com adaptação do front legado ou autorizar alteração expansiva de nulabilidade? Permitir ambos os extremos soltos? Remover caixa deve bloquear (hoje) ou preservar cabos como pontas soltas (protótipo MapaV3:779-783)? Nunca converter automaticamente sem regra definida.
5. **Topologia:** permitir vários cabos do mesmo tipo entre mesmo par de nós por portas distintas? A regra atual bloqueia. CTO/CEO poderão ser filhas de POP e ter diagrama independente no mesmo site? Área do equipamento herda do site ou é atribuída individualmente?
6. **Potência:** confirmar catálogo/planilha de desbalanceados (ESPEC inclui razões ausentes hoje), perdas por junção, 0,35 dB/km versus default atual 0,30 e referência de onda. Main usa fusão 0,2/conector 0,35 (`Main.dc.html:308`), ESPEC pede 0,1/0,5 e parâmetros configuráveis (`ESPEC:38-41`). Qual prevalece como padrão inicial? Não hardcode nem inferir Tx global.
7. **Medição e técnico:** medição na entrada da caixa, saída/porta do splitter ou porta do cliente? Técnico apenas consulta + pendência, ou também lança medida? Regra da ESPEC de leitura não autoriza implicitamente editar medições. Qual validade temporal de medida/média e quais ONUs entram na média?
8. **Undo/histórico:** somente última ação do ator ou última da rede/elemento? Retenção e quem pode desfazer ação alheia? Proposta: apenas ações próprias ainda sem dependências posteriores; evento compensador preserva trilha.
9. **Lock/draft:** prazo de expiração e renovação (sugestão inicial 5 min/30 s), retenção de rascunhos, permissão de recuperação administrativa e identidade de ator externo. Descartar significa só o draft do ator na caixa; confirmar.
10. **UX de referência:** confirmar ESPEC rev. 4 para janela flutuante/tela cheia (versus tela própria do handoff) e painel de foco/trilha (versus árvore fixa anterior). O arquivo denominado MapaV3 ainda mostra rótulo “v2” (`MapaV3.dc.html:5,21`); isso não muda a referência entregue. Não copiar a restrição src/dst de `Main.dc.html:454-462`, que conflita com direção por fibra do handoff §8. Eventuais capturas adicionais de confusão ajudam o aceite visual, mas não bloqueiam esta entrega documental.

## 12. Encerramento da Etapa 0

FATO: os dados e fluxos existentes justificam evoluir o backend atual. Não há motivo evidenciado para reescrever o mapa ou copiar código do protótipo. A correção mais importante do levantamento é separar persistência já disponível (inclusive porta de splitter, código/notes e auditoria parcial) dos recursos realmente novos (rota/área, ponta solta, sangria transacional, reserva relativa, continuidade por fibra e diagrama recuperável).

Validação desta etapa: Git/branch/caminho, SELECT em sessão READ ONLY, metadados/contagens, leitura de código e verificação pura MapPath. Jornadas autenticadas e suites mutáveis permanecem NÃO TESTADAS. Conferência final: os 374 arquivos existentes comparados por SHA-256 em backend, modules, database, docs e scripts permaneceram idênticos; único arquivo adicionado foi este plano. `git diff --exit-code` passou e status continua mostrando apenas a pasta de documentação já não rastreada. **Parar aqui para revisão e decisão; nenhuma próxima etapa autorizada por este documento.**

## 12. Decisões (2026-11-24, registradas para a execução autônoma)

### 12.1 Decididas pelo usuário (prompt de execução)

1. **Substituir o /mapa direto**: mesma rota `/mapa`, mesmas permissões base; sem `/mapa/novo`. O front antigo sai do caminho quando o novo funcionar; o git é o rollback.
2. **Folga**: mantém a fórmula atual (folga só sobre o traçado + reservas somadas). **Sangria**: `length_m` manual é rateado pela geometria (editável depois). Reserva exatamente no ponto de corte fica no trecho A.
3. **Código**: sequencial por tipo e provedor (CTO-001, CEO-001, CB-001, POP-001, TOR-001…), único por provedor+tipo, gerado no servidor em transação, máscara em `provider_settings`. Não muda ao mover/renomear. Nome e descrição são livres. Cabos também ganham código e descrição.
4. **Ponta solta**: `from_node_id`/`to_node_id` passam a aceitar NULL + coordenada da ponta (sem nós âncora falsos). As duas pontas podem ficar soltas. Remover caixa com cabos: bloqueia e oferece "remover e soltar cabos" explícito.
5. Vários cabos do mesmo tipo entre o mesmo par de nós são permitidos se usarem portas diferentes. CTO/CEO podem ser filhas de POP. A área do equipamento vem do site.
6. **Potência**: parâmetros configuráveis em `provider_settings`, com padrões 0,35 dB/km; fusão 0,1 dB; conector 0,5 dB (DIO = 2 conectores); 2 fusões por cabo; ONU mínima −27 dBm; observação quando medida ≤ previsto − 3 dB. Balanceados 1x2 3,5 · 1x4 7,0 · 1x8 10,5 · 1x16 14 · 1x32 17,5 · 1x64 21. Desbalanceados (derivação/passagem, dB): 1/99 21,6/0,3 · 2/98 18,7/0,4 · 5/95 14,6/0,5 · 10/90 11/0,7 · 15/85 9,6/1,0 · 20/80 7,9/1,4 · 25/75 6,95/1,7 · 30/70 6,0/1,9 · 35/65 5,35/2,3 · 40/60 4,7/2,7 · 45/55 4,15/3,15 · 50/50 3,5/3,5. Tx vem da PON (padrão da OLT).
7. **Medição do técnico**: valor + data + caixa + splitter/porta. O técnico pode **lançar** medição e pendência de campo (só acrescenta) e nunca edita topologia.
8. **Desfazer**: só ações do próprio usuário, a mais recente primeiro, e só se nada dependente veio depois. Desfazer gera novo registro; o histórico nunca é apagado.
9. **Trava do diagrama**: expira em 5 min, renovação a cada 30 s. Rascunho por usuário+caixa, retenção de 30 dias. "Descartar" apaga só o rascunho do próprio usuário.
10. **UX = ESPEC rev. 4**: painel de foco, trilha "Daqui até a OLT" com a caixa no topo, diagrama em janela flutuante + tela cheia. Não copiar a restrição src/dst do `Main.dc.html`.
11. **M-A3 simplificado**: uma tabela `map_history` (grupo, ator, ação, entidade, before_json, after_json, created_at, undone_by) + coluna `revision` nas tabelas editáveis (conflito → 409).

### 12.2 Decididas sozinho durante a execução (FATO que motivou → decisão)

- **D1. Banco de teste descartável para as suítes que escrevem.** FATO: o app aceita `DB_*` do ambiente antes do `.env` (`backend/Core/Env.php:56-59`), e o projeto já tem `tests/support/ScratchSchema.php` (root pelo socket local). `tests/map/scratch_db.php` cria `isp_auxiliar_mapa_sim` com todas as migrations e copia só `providers` e as `provider_settings` não secretas. `run_all.sh` usa esse banco por padrão e o remove no fim. Não há usuário de banco nem GRANT novo. O banco do .89 só é usado com `MAP_TESTS_REAL_DB=1`, que exige o dump antes.
- **D2. Sem Leaflet.** FATO: o `/mapa` atual não usa Leaflet; tem renderizador SVG próprio (Web Mercator) com tiles OSM e Esri, satélite e satélite + ruas (`isp-network-map.html:1027-1084`). O novo front reaproveita o mesmo esquema de tiles e de overzoom, sem dependência nova.
- **D3. Splitter nasce com portas externas.** FATO: a regra "porta interna só liga dentro do mesmo site" obrigava marcar a saída como externa antes de puxar cabo para outra caixa (§4.2). As portas de splitter passam a nascer externas, o que continua permitindo cordão interno na mesma caixa.
- **D4. Porta de DIO aceita duas ligações**: um cordão interno (mesmo site) + um cabo externo. FATO: o DIO é painel de passagem (OLT → cordão → DIO Fn → cabo); a regra de porta única impedia modelar isso. Qualquer outra porta continua com uso único.
- **D5. Novo tipo de ligação `cordao`** (meio fibra), para cordão óptico/patch dentro do site ou da caixa (PON → DIO; splitter → splitter). Não entra no mapa como linha e não soma perda de cabo.
- **D6. Descrição do nó = `map_nodes.notes`** (já existe; a API expõe como `description`). Não criei outra coluna.
- **D7. Código editável pelo gestor**, com unicidade por provedor+tipo (409 em duplicidade). Splitters ficam fora da unicidade global (o código SP-n é por caixa).
- **D8. Cascata de splitter por porta = ligação `cordao`** de `spl_out` do S1 até `spl_in` do S2 (modelo existente §4.2). Cabo ligado a splitter usa o nó splitter como ponta (regra existente). O mapa desenha a ponta na caixa-mãe.
- **D9. Desbalanceados**: o catálogo do backend passa a aceitar toda a lista da decisão 6 (1/99 a 50/50). `spl_out` 1 = derivação (menor %), `spl_out` 2 = passagem.
- **D10. Sentido do sinal calculado**: a potência é propagada a partir das PONs pelo grafo, sem depender de from/to (ver A5). `from/to` só diz como o cabo foi desenhado.
- **D11. Reservas em tabela própria** (`map_link_reserves`, com `t` 0..1) passam a ser a fonte de verdade. As reservas de `path_json` foram convertidas para `t` e retiradas do JSON; o original fica em `legacy_json` para o rollback.
- **D12. Perda de emenda no diagrama sem contar duas vezes**: a perda do cabo já inclui uma fusão em cada ponta (2 × 0,1 dB). No diagrama, numa ligação com fibra de cabo, só entra o que passa disso (ex.: conector 0,5 → +0,4); entre portas, entra a emenda inteira. O número do diagrama bate com a trilha do mapa.
- **D13. Nós do mapa ligados à telemetria são preservados pelo seed**: `net_devices.map_node_id` referencia `map_nodes` (RESTRICT) e a telemetria não pode ser alterada. O seed de demonstração não apaga esses nós; os equipamentos vão para dentro do POP-001 da demonstração.
