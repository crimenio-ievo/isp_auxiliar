<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Core\AccessControl;
use App\Core\Csrf;
use App\Core\Flash;
use App\Core\Request;
use App\Core\Response;
use App\Core\Url;
use App\Infrastructure\Local\LocalRepository;
use App\Infrastructure\Net\KmlCtoReader;
use App\Infrastructure\Map\CableImportPlanner;
use App\Infrastructure\Map\KmlCableReader;
use App\Infrastructure\Map\MapCodes;
use App\Infrastructure\Map\MapHistory;
use App\Infrastructure\Map\MapPath;
use App\Infrastructure\Map\MapRepository;
use App\Infrastructure\Map\OsrmRouter;

/**
 * ISP Map: serve o HTML de modules/isp_map/ (fora de public/), só para usuário autenticado com perfil
 * de gestor/admin, injetando a configuração da página (token CSRF e URL da API), e expõe a leitura
 * da topologia em GET /api/mapa.
 */
final class MapController
{
    private MapHistory $history;
    private MapCodes $codes;

    /** history/codes opcionais: o container injeta; quem constrói à mão com (local, repo), como os smokes, continua valendo. */
    public function __construct(
        private LocalRepository $localRepository,
        private MapRepository $mapRepository,
        ?MapHistory $history = null,
        ?MapCodes $codes = null,
    ) {
        $this->history = $history ?? new MapHistory($mapRepository->database());
        $this->codes = $codes ?? new MapCodes($mapRepository->database(), $mapRepository);
    }

    /**
     * Leitura do mapa (fase A): gestor e técnico. O técnico vê tudo e só pode lançar medição e pendência de campo
     * (MapOpsController); qualquer comando de topologia continua exigindo gestor (guardWrite → 403).
     *
     * @return array{0: bool, 1: bool} [pode ler, pode editar]
     */
    public function mapAccess(): array
    {
        $user = is_array($_SESSION['user'] ?? null) ? $_SESSION['user'] : [];
        $access = $this->localRepository->accessProfileForUser($user);
        $gestor = AccessControl::isGestor($access);

        return [$gestor || !empty($access['is_technician']), $gestor];
    }

    /** Ator estável do histórico: login (usuário do MkAuth pode não ter linha em app_users). */
    public static function actor(): array
    {
        $user = is_array($_SESSION['user'] ?? null) ? $_SESSION['user'] : [];
        $login = strtolower(trim((string) ($user['login'] ?? '')));
        $key = $login !== '' ? $login : 'usuario#' . (int) ($user['id'] ?? 0);
        $label = trim((string) ($user['name'] ?? $user['nome'] ?? '')) ?: $key;

        return [mb_substr($key, 0, 80), mb_substr($label, 0, 120)];
    }

    public function data(Request $request): Response
    {
        [$canRead, $canEdit] = $this->mapAccess();
        if (!$canRead) {
            return Response::json(['ok' => false, 'message' => 'Acesso negado.'], 403, ['Cache-Control' => 'private, no-store']);
        }

        $providerId = $this->localRepository->currentProviderId();
        if ($providerId === null) {
            return Response::json(['ok' => false, 'message' => 'Provedor não configurado.'], 500, ['Cache-Control' => 'private, no-store']);
        }

        try {
            $data = $this->mapRepository->topology($providerId);
            $data += $this->mapRepository->extras($providerId);
            $data['defaults'] = $this->networkDefaults($providerId);
            $data['power'] = $this->powerParams($providerId);
            $data['routing'] = ['enabled' => $this->router($providerId)->enabled()];
            [$actorKey, $actorLabel] = self::actor();
            $data['user'] = ['login' => $actorKey, 'name' => $actorLabel, 'role' => $canEdit ? 'gestor' : 'tecnico', 'can_edit' => $canEdit,
                'undo' => $canEdit ? count($this->history->undoableGroups($providerId, $actorKey)) : 0];
            if ($canEdit) {
                // rodada 3, item 10: rótulos dos botões flutuantes ("Desfazer: CTO-020: …" / "Refazer: …")
                $u = $this->history->undoableGroups($providerId, $actorKey, 1);
                $r = $this->history->redoableGroup($providerId, $actorKey);
                $data['user']['undo_label'] = $u === [] ? null : (string) $u[0]['summary'];
                $data['user']['redo_label'] = $r === null ? null : (string) preg_replace('/^desfeito: /u', '', (string) $r['summary']);
            }
        } catch (\Throwable) {
            return Response::json(['ok' => false, 'message' => 'Não foi possível ler o mapa.'], 500, ['Cache-Control' => 'private, no-store']);
        }

        return Response::json(['ok' => true, 'data' => $data], 200, ['Cache-Control' => 'private, no-store']);
    }

    /*
     * Categorias de nó:
     * - contêiner (site): pop, tower — coordenada própria; tower pode ficar dentro de um pop.
     * - equipamento: fica OBRIGATORIAMENTE dentro de um contêiner e não tem coordenada (herda a do site).
     *   É também o ponto onde as portas da fase 1G vão se pendurar.
     * - campo: ceo, cto — coordenada própria, sem pai (fase 2C: aceitam filhos, mas SOMENTE splitter).
     * - passivo (fase 2C): splitter (pai POP, torre, CEO ou CTO) e dio (pai POP ou torre). Sem coordenada própria
     *   (herdam a do pai) e sem ícone no mapa. CEO/CTO funcionam como a "caixa" dos splitters que têm dentro.
     */
    private const CONTAINER_TYPES = ['pop', 'tower'];
    private const EQUIPMENT_TYPES = ['olt', 'switch', 'router', 'radio', 'server', 'other'];
    private const FIELD_TYPES = ['ceo', 'cto'];
    private const PASSIVE_TYPES = ['splitter', 'dio'];
    private const PASSIVE_PARENTS = ['splitter' => ['pop', 'tower', 'ceo', 'cto'], 'dio' => ['pop', 'tower']];
    private const NODE_TYPES = ['pop', 'tower', 'olt', 'switch', 'router', 'radio', 'server', 'other', 'ceo', 'cto', 'splitter', 'dio'];

    /*
     * Splitter: attrs.razao do catálogo (fase A: lista completa da decisão 6 do PLANO §12). Balanceado 1xN:
     * 1 'spl_in' + N 'spl_out'. Desbalanceado A/B: 1 'spl_in' + 2 'spl_out' com attrs.percentual (A na saída 1, B na 2).
     * DIO: attrs.capacidade; portas 'dio' "DIO n".
     */
    private const SPLITTER_BALANCED = ['1x2' => 2, '1x4' => 4, '1x8' => 8, '1x16' => 16, '1x32' => 32, '1x64' => 64];
    private const SPLITTER_UNBALANCED = ['1/99', '2/98', '5/95', '10/90', '15/85', '20/80', '25/75', '30/70', '35/65', '40/60', '45/55', '50/50'];
    private const DIO_CAPACITIES = [12, 24, 36, 48, 72, 96, 144];
    private const NODE_STATUSES = ['normal', 'alerta', 'critico', 'offline'];
    private const NODE_LIFECYCLES = ['projeto', 'ativo', 'desativado'];
    private const ATTRS_MAX_BYTES = 4096;

    /*
     * Portas (fase 1G). port_role é a família/numeração; media é DERIVADA dela aqui no servidor e nunca vem do
     * cliente (nem é editável): eth → rj45, sfp → sfp, pon → pon, fo → fibra.
     * Padrão de is_external: pon = externa; fo de CTO = externa; eth/sfp/fo de equipamento = interna (editável depois).
     * Equipamento informa quantidades (ports_eth, ports_sfp, ports_pon, ports_fo); CTO gera "Porta n" (fo) pela
     * attrs.capacity. Aumentar acrescenta no fim; reduzir remove as de maior número, só se estiverem livres (sem
     * ligação) — senão 409 listando as ocupadas. "Ocupada" não é gravado: é a porta estar em alguma ligação.
     */
    /*
     * port_role → media (derivada aqui, nunca vem do cliente). Fase 2C: spl_in, spl_out (splitter) e dio → fibra.
     * (O front novo, modules/isp_map/mapa/app.js, só lê port_role/media vindos do GET.)
     */
    private const PORT_MEDIA = ['eth' => 'rj45', 'sfp' => 'sfp', 'pon' => 'pon', 'fo' => 'fibra', 'spl_in' => 'fibra', 'spl_out' => 'fibra', 'dio' => 'fibra'];
    /** Famílias que o equipamento aceita por quantidade (ports_*); as passivas têm geração própria. */
    private const EQUIPMENT_PORT_FAMILIES = ['eth', 'sfp', 'pon', 'fo'];
    private const PORT_LABEL_PREFIX = ['eth' => 'ETH', 'sfp' => 'SFP', 'pon' => 'PON', 'fo' => 'FO', 'dio' => 'DIO'];
    private const PORT_STATUSES = ['livre', 'reservada', 'defeito'];
    private const PORT_MAX_PER_FAMILY = 128;

    /*
     * Potência por porta PON (fase 2B): attrs da porta guardam tx_dbm (−10 a +10, 2 casas) e max_clientes (1 a 256),
     * só em port_role 'pon' (o módulo pode variar por porta). A OLT guarda os padrões tx_padrao_dbm e
     * max_clientes_padrao (mesmas faixas), que só preenchem PONs sem valor próprio. Vazio apaga o valor.
     * Padrões da rede ficam em provider_settings (chave => valor padrão abaixo) e vão em GET /api/mapa data.defaults.
     */
    /** Folga padrão dos cabos (% sobre o traçado) quando o provedor não definiu map.cable.slack_pct. */
    public const DEFAULT_SLACK_PCT = 5.0;
    private const MAP_DEFAULTS = ['map.loss.fusion_db' => 0.1, 'map.loss.connector_db' => 0.5, 'map.atten.1490_db_km' => 0.35, 'map.onu.min_rx_dbm' => -27.0, 'map.cable.slack_pct' => self::DEFAULT_SLACK_PCT];
    /**
     * Parâmetros do mapa editáveis pela tela de engrenagem (gestor): campo => [chave em provider_settings, mín, máx, casas, rótulo].
     * Faixas de bom senso para recusar digitação absurda; fora delas, 422 sem gravar nada.
     */
    private const PARAM_RULES = [
        'slack_pct' => ['map.cable.slack_pct', 0.0, 100.0, 2, 'Folga padrão (%)'],
        'atten_db_km' => ['map.atten.1490_db_km', 0.1, 1.0, 3, 'Atenuação (dB/km)'],
        'fusion_db' => ['map.loss.fusion_db', 0.0, 1.0, 3, 'Perda de fusão (dB)'],
        'connector_db' => ['map.loss.connector_db', 0.0, 2.0, 3, 'Perda de conector (dB)'],
        'onu_min_dbm' => ['map.onu.min_rx_dbm', -40.0, -10.0, 2, 'ONU mínima (dBm)'],
        'obs_threshold_db' => ['map.obs.threshold_db', 0.0, 20.0, 2, 'Margem de observação (dB)'],
    ];
    /** Parâmetros de potência (decisão 6 do PLANO §12); provider_settings prevalece. */
    private const POWER_DEFAULTS = ['map.cable.fusions' => 2.0, 'map.dio.connectors' => 2.0, 'map.obs.threshold_db' => 3.0];
    public const BALANCED_DB = ['1x2' => 3.5, '1x4' => 7.0, '1x8' => 10.5, '1x16' => 14.0, '1x32' => 17.5, '1x64' => 21.0];
    public const UNBALANCED_DB = ['1/99' => [21.6, 0.3], '2/98' => [18.7, 0.4], '5/95' => [14.6, 0.5], '10/90' => [11.0, 0.7], '15/85' => [9.6, 1.0],
        '20/80' => [7.9, 1.4], '25/75' => [6.95, 1.7], '30/70' => [6.0, 1.9], '35/65' => [5.35, 2.3], '40/60' => [4.7, 2.7], '45/55' => [4.15, 3.15], '50/50' => [3.5, 3.5]];
    private const CTO_MAX_CAPACITY = 144;

    public function createNode(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $errors = [];
        $fields = $this->validateNodeInput($request, $providerId, null, true, $errors);
        $portPlan = $this->validatePortPlan($request, (string) ($fields['node_type'] ?? ''), $fields, $errors);
        if ($errors !== []) {
            return $this->fail(implode(' ', $errors), 422);
        }
        if (($fields['code'] ?? null) !== null && $fields['node_type'] !== 'splitter' && $this->codes->taken($providerId, $fields['node_type'], (string) $fields['code'])) {
            return $this->fail('O código ' . $fields['code'] . ' já existe.', 409);
        }

        $pdo = $this->mapRepository->pdo();
        // Chamada de dentro de uma transação maior (importação em lote de CTOs, sangria): não abre outra e deixa o erro
        // subir para quem abriu desfazer tudo. Pelo mapa (sem transação aberta) o comportamento é o de sempre.
        $own = !$pdo->inTransaction();
        if ($own) {
            $pdo->beginTransaction();
        }
        try {
            // Rodada 3: splitter balanceado criado junto com a CTO (ligar_portas=1) já nasce com a saída n na porta n.
            $wire = ($fields['node_type'] ?? '') === 'splitter' && (string) $request->input('ligar_portas', '') === '1' && $this->ownGroup === null;
            if ($wire) {
                [$actorKey, $actorLabel] = self::actor();
                $g = $this->history->begin($providerId, $actorKey, $actorLabel, 'node.create', '');
                $node = $this->createNodeIn($providerId, $userId, $actor, $fields, $portPlan, $g);
                $n = $this->wireSplitterToPorts($providerId, $userId, $actor, (int) $node['id'], $g);
                $g->setSummary(($node['code'] ?? $node['name']) . ' criado' . ($n > 0 ? ' · ' . $n . ' saída(s) ligadas às portas' : ''));
                $g->commit();
            } else {
                $node = $this->createNodeIn($providerId, $userId, $actor, $fields, $portPlan, $this->ownGroup);
            }
            if ($own) {
                $pdo->commit();
            }
        } catch (\Throwable $e) {
            if (!$own) {
                throw $e;
            }
            $pdo->rollBack();

            return $this->fail('Não foi possível salvar o elemento.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['node' => $node]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * Rodada 3: liga a saída n de um splitter balanceado (1xN) à porta de atendimento n da CTO-mãe por cordão, só onde os
     * dois lados estão livres. Desbalanceado não é ligado (a saída de passagem costuma seguir por cabo). Devolve quantos.
     */
    private function wireSplitterToPorts(int $providerId, ?int $userId, string $actor, int $splitterId, \App\Infrastructure\Map\MapChangeGroup $g): int
    {
        $spl = $this->mapRepository->findNode($providerId, $splitterId);
        $box = $spl !== null && $spl['parent_node_id'] !== null ? $this->mapRepository->findNode($providerId, (int) $spl['parent_node_id']) : null;
        if ($box === null || $box['node_type'] !== 'cto' || !preg_match('/^1x\d+$/', (string) ($spl['attrs_json']['razao'] ?? ''))) {
            return 0;
        }
        $free = fn (array $p): bool => $this->mapRepository->linksUsingPort($providerId, (int) $p['id']) === []
            && $this->mapRepository->idsWhere('map_fiber_connections', $providerId, 'a_port_id = ? OR b_port_id = ?', [(int) $p['id'], (int) $p['id']]) === [];
        $ports = [];
        foreach ($this->mapRepository->portsOfFamily($providerId, (int) $box['id'], 'fo') as $p) {
            $ports[(int) $p['port_num']] = $p;
        }
        $n = 0;
        foreach ($this->mapRepository->portsOfFamily($providerId, $splitterId, 'spl_out') as $o) {
            $p = $ports[(int) $o['port_num']] ?? null;
            if ($p === null || !$free($o) || !$free($p)) {
                continue;
            }
            $this->createLinkIn($providerId, $userId, $actor, ['link_type' => 'cordao', 'medium' => 'fibra', 'code' => null, 'from_node_id' => $splitterId, 'from_port_id' => (int) $o['id'],
                'to_node_id' => (int) $box['id'], 'to_port_id' => (int) $p['id'], 'status' => 'normal', 'lifecycle' => $box['lifecycle'], 'label' => null], $g);
            $n++;
        }

        return $n;
    }

    /** Grupo de histórico de uma ação composta (sangria); null = cada comando abre o seu. */
    private ?\App\Infrastructure\Map\MapChangeGroup $ownGroup = null;

    /**
     * Cria o nó (código automático se vazio), as portas e o histórico. Exige transação aberta.
     *
     * @param array<string, mixed> $fields
     * @param array<string, mixed> $portPlan
     * @return array<string, mixed>
     */
    private function createNodeIn(int $providerId, ?int $userId, string $actor, array $fields, array $portPlan, ?\App\Infrastructure\Map\MapChangeGroup $group): array
    {
        if (($fields['code'] ?? null) === null) {
            $fields['code'] = $fields['node_type'] === 'splitter'
                ? $this->codes->nextSplitter($providerId, (int) $fields['parent_node_id'])
                : $this->codes->next($providerId, MapCodes::keyFor((string) $fields['node_type']));
        }
        [$actorKey, $actorLabel] = self::actor();
        $g = $group ?? $this->history->begin($providerId, $actorKey, $actorLabel, 'node.create', '');
        $id = $this->mapRepository->createNode($providerId, $userId, $fields);
        $g->created('node', $id);
        $node = $this->mapRepository->findNode($providerId, $id);
        $this->audit($userId, $actor, 'map.node.create', $id, ['node' => $node]);
        $changes = $this->planPortChanges($providerId, $node, $portPlan);
        $this->applyPortChanges($providerId, $userId, $actor, $node, $changes, $g);
        if ($group === null) {
            $g->setSummary(($node['code'] ?? $node['name']) . ' criado');
            $g->commit();
        }

        return $node;
    }

    public function updateNode(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $id = $this->intOrNull($request->input('id'));
        $before = $id === null ? null : $this->mapRepository->findNode($providerId, $id);
        if ($before === null) {
            return $this->fail('Elemento não encontrado.', 404);
        }
        if (($conflict = $this->revisionConflict($request, $before)) !== null) {
            return $conflict;
        }

        $errors = [];
        $fields = $this->validateNodeInput($request, $providerId, $id, false, $errors);
        $portPlan = $this->validatePortPlan($request, (string) $before['node_type'], $fields, $errors);
        if ($errors !== []) {
            return $this->fail(implode(' ', $errors), 422);
        }
        if (array_key_exists('code', $fields) && $fields['code'] === null && $before['node_type'] !== 'splitter') {
            unset($fields['code']);   // código não fica vazio: apagar mantém o atual
        }
        if (($fields['code'] ?? null) !== null && $before['node_type'] !== 'splitter' && $this->codes->taken($providerId, $before['node_type'], (string) $fields['code'], $id)) {
            return $this->fail('O código ' . $fields['code'] . ' já existe.', 409);
        }
        $portChanges = $this->planPortChanges($providerId, $before, $portPlan);
        if ($portChanges['busy'] !== []) {
            return Response::json([
                'ok' => false,
                'message' => ($before['node_type'] === 'splitter' ? 'Não é possível trocar a razão do splitter: ' : 'Não é possível reduzir as portas: ') . implode(', ', array_map(
                    static fn (array $b): string => $b['label'] . (isset($b['cliente']) ? ' (cliente ' . $b['cliente'] . ')' : ' (ligação #' . $b['link_id'] . ')'),
                    $portChanges['busy']
                )) . ' estão em uso. Remova as ligações e os vínculos de cliente antes.',
                'busy_ports' => $portChanges['busy'],
            ], 409, ['Cache-Control' => 'private, no-store']);
        }

        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            [$actorKey, $actorLabel] = self::actor();
            $changed = array_keys(array_filter($fields, static fn ($v, $k) => !array_key_exists($k, $before) || $before[$k] !== $v, ARRAY_FILTER_USE_BOTH));
            $one = count($changed) === 1 && in_array($changed[0], ['name', 'code', 'notes'], true) && $portChanges['add'] === [] && $portChanges['remove'] === [];
            $g = $this->history->begin($providerId, $actorKey, $actorLabel, 'node.update' . ($one ? ':' . $changed[0] : ''), '');
            $g->touch('node', $id);
            // Filhos sem coordenada própria acompanham o pai; nada a gravar neles ao mover.
            if ($fields !== []) {
                $this->mapRepository->updateNode($providerId, $id, $userId, $fields);
            }
            $after = $this->mapRepository->findNode($providerId, $id);
            $this->audit($userId, $actor, 'map.node.update', $id, ['before' => $before, 'after' => $after]);
            $this->applyPortChanges($providerId, $userId, $actor, $after, $portChanges, $g);
            $g->setSummary(($after['code'] ?? $after['name']) . ': ' . $this->describeChange($changed, $fields, $portChanges));
            $g->commit();
            $pdo->commit();
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível salvar o elemento.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['node' => $after]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * @param list<string> $changed
     * @param array<string, mixed> $fields
     * @param array<string, mixed> $ports
     */
    private function describeChange(array $changed, array $fields, array $ports = ['add' => [], 'remove' => []]): string
    {
        $names = ['name' => 'nome', 'code' => 'código', 'notes' => 'descrição', 'description' => 'descrição', 'lat' => 'posição', 'lng' => 'posição',
            'lifecycle' => 'situação', 'status' => 'status', 'parent_node_id' => 'local', 'area_id' => 'área', 'attrs_json' => 'atributos',
            'route_id' => 'rota', 'path_json' => 'traçado', 'fiber_count' => 'fibras', 'length_m' => 'comprimento', 'label' => 'rótulo',
            'from_node_id' => 'ponta A', 'to_node_id' => 'ponta B', 'from_port_id' => 'porta A', 'to_port_id' => 'porta B', 'from_lat' => 'ponta A', 'to_lat' => 'ponta B'];
        $parts = [];
        foreach ($changed as $k) {
            if (!isset($names[$k])) {
                continue;
            }
            $v = $fields[$k] ?? null;
            $parts[$names[$k]] = in_array($k, ['name', 'code', 'lifecycle', 'fiber_count'], true) && is_scalar($v) ? $names[$k] . ' → ' . $v : $names[$k] . ' alterado';
        }
        if (($ports['add'] ?? []) !== [] || ($ports['remove'] ?? []) !== []) {
            $parts['portas'] = 'portas ajustadas';
        }

        return $parts === [] ? 'alterado' : implode(', ', $parts);
    }

    /** 409 se o cliente mandou a revisão que tinha e o registro mudou desde então. @param array<string, mixed> $current */
    private function revisionConflict(Request $request, array $current): ?Response
    {
        $raw = $request->input('revision');
        if ($raw === null || $raw === '' || !isset($current['revision'])) {
            return null;
        }
        if ((int) $raw !== (int) $current['revision']) {
            return Response::json(['ok' => false, 'conflict' => true, 'message' => 'Outra pessoa alterou este item enquanto você editava. Recarregue para ver a versão atual.', 'current' => $current], 409, ['Cache-Control' => 'private, no-store']);
        }

        return null;
    }

    public function deleteNode(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $id = $this->intOrNull($request->input('id'));
        $node = $id === null ? null : $this->mapRepository->findNode($providerId, $id);
        if ($node === null) {
            return $this->fail('Elemento não encontrado.', 404);
        }
        if (($conflict = $this->revisionConflict($request, $node)) !== null) {
            return $conflict;
        }
        // "Remover e soltar cabos" (decisão 4): explícito. Leva junto o que está dentro (splitters, equipamentos), solta
        // as pontas dos cabos de fibra que saem do conjunto (ficam com a coordenada do elemento) e remove as ligações
        // internas (cordões), ethernet e rádio. Vínculo de cliente ativo continua bloqueando.
        $release = (string) $request->input('soltar_cabos', '') === '1';
        $ids = $release ? [$id, ...$this->mapRepository->descendantIds($providerId, $id)] : [$id];
        $blockers = $this->mapRepository->deleteBlockers($providerId, $id);
        $clients = [];
        foreach ($ids as $nid) {
            $clients = array_merge($clients, $this->mapRepository->activeBindings($providerId, $nid));
        }
        if ($clients !== [] || (!$release && ($blockers['children'] !== [] || $blockers['links'] !== []))) {
            return Response::json([
                'ok' => false,
                'message' => 'Não é possível excluir "' . ($node['code'] ?? $node['name']) . '": ' . count($blockers['children']) . ' elemento(s) dentro e '
                    . count($blockers['links']) . ' ligação(ões) dependem dele'
                    . ($clients !== [] ? ' e ' . count($clients) . ' cliente(s) estão vinculados a ele' : '') . '.'
                    . ($clients === [] ? ' Use "remover e soltar cabos" para remover mesmo assim.' : ''),
                'blockers' => $blockers + ['clients' => $clients],
                'can_release' => $clients === [],
            ], 409, ['Cache-Control' => 'private, no-store']);
        }

        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            [$actorKey, $actorLabel] = self::actor();
            $g = $this->history->begin($providerId, $actorKey, $actorLabel, 'node.delete', ($node['code'] ?? $node['name']) . ' removido');
            $xy = $this->coordOf($providerId, $node);
            $released = 0;
            if ($release) {
                $marks = implode(',', array_fill(0, count($ids), '?'));
                foreach ($this->mapRepository->idsWhere('map_links', $providerId, "from_node_id IN ({$marks}) OR to_node_id IN ({$marks})", [...$ids, ...$ids]) as $lid) {
                    $l = $this->mapRepository->findLink($providerId, $lid);
                    $inA = $l['from_node_id'] !== null && in_array($l['from_node_id'], $ids, true);
                    $inB = $l['to_node_id'] !== null && in_array($l['to_node_id'], $ids, true);
                    if ($l['medium'] !== 'fibra' || $l['link_type'] === 'cordao' || ($inA && $inB) || $xy === null) {
                        $this->deleteLinkIn($providerId, $userId, $actor, $l, $g);
                        continue;
                    }
                    $g->touch('link', $lid);
                    $patch = [];
                    foreach (['from' => $inA, 'to' => $inB] as $end => $in) {
                        if ($in) {
                            $patch += [$end . '_node_id' => null, $end . '_port_id' => null, $end . '_lat' => $xy[0], $end . '_lng' => $xy[1]];
                        }
                    }
                    $this->mapRepository->updateLink($providerId, $lid, $userId, $patch);
                    $released++;
                }
            }
            $marksB = implode(',', array_fill(0, count($ids), '?'));
            foreach ($this->mapRepository->idsWhere('map_fiber_connections', $providerId, "box_node_id IN ({$marksB})", $ids) as $fc) {
                $g->touch('fiberconn', $fc);
                $this->mapRepository->pdo()->prepare('DELETE FROM map_fiber_connections WHERE id = ? AND provider_id = ?')->execute([$fc, $providerId]);
            }
            // Mais fundo primeiro (filho antes do pai); portas antes do nó (o desfazer recria na ordem inversa).
            foreach (array_reverse($ids) as $nid) {
                $n = $this->mapRepository->findNode($providerId, $nid);
                foreach ($this->mapRepository->portsOfNode($providerId, $nid) as $p) {
                    $g->touch('port', (int) $p['id']);
                }
                $g->touch('node', $nid);
                // O registro completo vai para a auditoria na mesma transação do DELETE.
                $this->audit($userId, $actor, 'map.node.delete', $nid, ['node' => $n, 'ports' => $this->mapRepository->portsOfNode($providerId, $nid)]);
                $this->mapRepository->deleteNode($providerId, $nid);
            }
            if ($released > 0) {
                $g->setSummary(($node['code'] ?? $node['name']) . ' removido; ' . $released . ' cabo(s) com ponta solta');
            }
            $g->commit();
            $pdo->commit();
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível excluir o elemento.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['id' => $id, 'released' => $released]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * Coordenada de um nó (sobe pelos pais até achar).
     *
     * @param array<string, mixed>|null $n
     * @return array{0: float, 1: float}|null
     */
    private function coordOf(int $providerId, ?array $n): ?array
    {
        for ($guard = 0; $n !== null && $guard < 6; $guard++) {
            if ($n['lat'] !== null && $n['lng'] !== null) {
                return [(float) $n['lat'], (float) $n['lng']];
            }
            $n = $n['parent_node_id'] === null ? null : $this->mapRepository->findNode($providerId, (int) $n['parent_node_id']);
        }

        return null;
    }

    /**
     * Tudo que o cálculo de potência no navegador precisa (perdas, catálogo de splitters, limiar de observação).
     *
     * @return array<string, mixed>
     */
    private function powerParams(int $providerId): array
    {
        $d = $this->networkDefaults($providerId);
        $st = $this->mapRepository->settings($providerId, [...array_keys(self::POWER_DEFAULTS), 'map.splitter.balanced_db', 'map.splitter.unbalanced_db']);
        $num = static fn (string $k, float $def): float => isset($st[$k]) && is_numeric($st[$k]) ? (float) $st[$k] : $def;
        $bal = json_decode($st['map.splitter.balanced_db'] ?? '', true);
        $unb = json_decode($st['map.splitter.unbalanced_db'] ?? '', true);

        return [
            'atten_db_km' => $d['map.atten.1490_db_km'], 'fusion_db' => $d['map.loss.fusion_db'], 'connector_db' => $d['map.loss.connector_db'],
            'onu_min_dbm' => $d['map.onu.min_rx_dbm'], 'slack_pct' => $d['map.cable.slack_pct'],
            'fusions_per_cable' => $num('map.cable.fusions', self::POWER_DEFAULTS['map.cable.fusions']),
            'dio_connectors' => $num('map.dio.connectors', self::POWER_DEFAULTS['map.dio.connectors']),
            'obs_threshold_db' => $num('map.obs.threshold_db', self::POWER_DEFAULTS['map.obs.threshold_db']),
            'balanced' => is_array($bal) ? $bal + self::BALANCED_DB : self::BALANCED_DB,
            'unbalanced' => is_array($unb) ? $unb + self::UNBALANCED_DB : self::UNBALANCED_DB,
        ];
    }

    /**
     * @return array<string, float>
     */
    private function networkDefaults(int $providerId): array
    {
        $stored = $this->mapRepository->settings($providerId, array_keys(self::MAP_DEFAULTS));
        $out = [];
        foreach (self::MAP_DEFAULTS as $key => $default) {
            $out[$key] = isset($stored[$key]) && is_numeric($stored[$key]) ? (float) $stored[$key] : $default;
        }

        return $out;
    }

    /**
     * Valida campos de potência (tx_* em dBm; o resto é contagem de clientes) e devolve as mudanças a mesclar em
     * attrs: chave => valor, ou null para apagar (campo vazio). Só entram as chaves enviadas.
     *
     * @param callable(string): mixed $get
     * @param list<string> $names
     * @param list<string> $errors
     * @return array<string, int|float|null>
     */
    private function powerAttrChanges(callable $get, array $names, array &$errors): array
    {
        $changes = [];
        foreach ($names as $name) {
            $raw = $get($name);
            if ($raw === null) {
                continue;
            }
            $raw = trim(str_replace(',', '.', (string) $raw));
            $isTx = str_starts_with($name, 'tx');
            if ($raw === '') {
                $changes[$name] = null;
            } elseif ($isTx && (preg_match('/^[+-]?[0-9]{1,2}(\\.[0-9]{1,2})?$/', $raw) !== 1 || abs((float) $raw) > 10)) {
                $errors[] = 'Potência de saída inválida (−10 a +10 dBm, até 2 casas).';
            } elseif (!$isTx && (preg_match('/^[0-9]{1,3}$/', $raw) !== 1 || (int) $raw < 1 || (int) $raw > 256)) {
                $errors[] = 'Máximo de clientes inválido (inteiro de 1 a 256).';
            } else {
                $changes[$name] = $isTx ? round((float) $raw, 2) : (int) $raw;
            }
        }

        return $changes;
    }

    /**
     * @param array<string, mixed>|null $current
     * @param array<string, int|float|null> $changes
     */
    private function mergeAttrs(?array $current, array $changes): ?string
    {
        $attrs = $current ?? [];
        foreach ($changes as $key => $value) {
            if ($value === null) {
                unset($attrs[$key]);
            } else {
                $attrs[$key] = $value;
            }
        }

        return $attrs === [] ? null : json_encode($attrs, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    public function updatePort(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $id = $this->intOrNull($request->input('id'));
        $before = $id === null ? null : $this->mapRepository->findPort($providerId, $id);
        if ($before === null) {
            return $this->fail('Porta não encontrada.', 404);
        }
        if (($conflict = $this->revisionConflict($request, $before)) !== null) {
            return $conflict;
        }

        // Só label, is_external e status: media deriva de port_role e é ignorada se vier do cliente.
        $errors = [];
        $fields = [];
        if ($request->input('label') !== null) {
            $label = trim((string) $request->input('label'));
            if ($label === '' || mb_strlen($label) > 60) {
                $errors[] = 'Rótulo da porta é obrigatório (até 60 caracteres).';
            }
            $fields['label'] = $label;
        }
        if ($request->input('is_external') !== null) {
            $raw = trim((string) $request->input('is_external'));
            if (!in_array($raw, ['0', '1'], true)) {
                $errors[] = 'Externa/interna inválido (0 ou 1).';
            }
            $fields['is_external'] = $raw === '1' ? 1 : 0;
        }
        if ($request->input('status') !== null) {
            $status = trim((string) $request->input('status'));
            if (!in_array($status, self::PORT_STATUSES, true)) {
                $errors[] = 'Status da porta inválido (livre, reservada ou defeito).';
            }
            $fields['status'] = $status;
        }
        $power = $this->powerAttrChanges(static fn (string $k): mixed => $request->input($k), ['tx_dbm', 'max_clientes'], $errors);
        if ($power !== [] && $before['port_role'] !== 'pon') {
            $errors[] = 'Potência de saída e máximo de clientes só existem em porta PON.';
        }
        if ($power !== [] && $errors === []) {
            $fields['attrs_json'] = $this->mergeAttrs(is_array($before['attrs_json']) ? $before['attrs_json'] : null, $power);
        }
        if ($errors !== []) {
            return $this->fail(implode(' ', $errors), 422);
        }

        // Porta em uso não pode virar interna se a ligação dela sai do site.
        if (($fields['is_external'] ?? null) === 0 && $before['is_external']) {
            $using = $this->mapRepository->linkUsingPort($providerId, (int) $before['id']);
            if ($using !== null && !$this->sameSite($providerId, (int) $using['from_node_id'], (int) $using['to_node_id'])) {
                return $this->fail('A porta está na ligação #' . $using['id'] . ', que sai do site: ela precisa continuar externa.', 409);
            }
        }

        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            [$actorKey, $actorLabel] = self::actor();
            $owner = $this->mapRepository->findNode($providerId, (int) $before['node_id']);
            $g = $this->history->begin($providerId, $actorKey, $actorLabel, 'port.update', ($owner['code'] ?? $owner['name'] ?? '') . ' · ' . $before['label'] . ' alterada');
            $g->touch('port', $id);
            if ($fields !== []) {
                $this->mapRepository->updatePort($providerId, $id, $userId, $fields);
            }
            $after = $this->mapRepository->findPort($providerId, $id);
            $this->audit($userId, $actor, 'map.port.update', $id, ['before' => $before, 'after' => $after], 'map_port');
            $g->commit();
            $pdo->commit();
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível salvar a porta.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['port' => $after]], 200, ['Cache-Control' => 'private, no-store']);
    }

    public function deletePort(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $id = $this->intOrNull($request->input('id'));
        $port = $id === null ? null : $this->mapRepository->findPort($providerId, $id);
        if ($port === null) {
            return $this->fail('Porta não encontrada.', 404);
        }
        $using = $this->mapRepository->linkUsingPort($providerId, $id);
        if ($using !== null) {
            return $this->fail('A porta ' . $port['label'] . ' está em uso na ligação #' . $using['id'] . '. Remova a ligação antes.', 409);
        }

        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            [$actorKey, $actorLabel] = self::actor();
            $g = $this->history->begin($providerId, $actorKey, $actorLabel, 'port.delete', $port['label'] . ' removida');
            foreach ($this->mapRepository->idsWhere('map_fiber_connections', $providerId, 'a_port_id = ? OR b_port_id = ?', [$id, $id]) as $fc) {
                $g->touch('fiberconn', $fc);
            }
            $g->touch('port', $id);
            $this->audit($userId, $actor, 'map.port.delete', $id, ['port' => $port], 'map_port');
            $this->mapRepository->deletePort($providerId, $id);
            $g->commit();
            $pdo->commit();
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível excluir a porta.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['id' => $id]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * Quantidade desejada por família de porta: equipamento via ports_eth/sfp/pon/fo; CTO via attrs.capacity.
     * Só as famílias enviadas entram no plano (o que não veio fica como está).
     *
     * @param array<string, mixed> $fields campos já validados do nó
     * @param list<string> $errors
     * @return array<string, int|string> família => quantidade (splitter: 'razao' => razão)
     */
    private function validatePortPlan(Request $request, string $type, array $fields, array &$errors): array
    {
        $plan = [];
        $sent = array_values(array_filter(self::EQUIPMENT_PORT_FAMILIES, fn (string $f): bool => $request->input('ports_' . $f) !== null));

        if (in_array($type, self::EQUIPMENT_TYPES, true)) {
            foreach ($sent as $family) {
                $raw = trim((string) $request->input('ports_' . $family));
                $raw = $raw === '' ? '0' : $raw;
                if (preg_match('/^[0-9]{1,3}$/', $raw) !== 1 || (int) $raw > self::PORT_MAX_PER_FAMILY) {
                    $errors[] = 'Quantidade de portas ' . self::PORT_LABEL_PREFIX[$family] . ' inválida (0 a ' . self::PORT_MAX_PER_FAMILY . ').';
                    continue;
                }
                $plan[$family] = (int) $raw;
            }

            return $plan;
        }
        if ($sent !== []) {
            $errors[] = 'Só equipamentos têm quantidades de portas por tipo.';
        }

        if ($type === 'splitter' && array_key_exists('attrs_json', $fields) && is_string($fields['attrs_json'])) {
            $razao = (string) (json_decode($fields['attrs_json'], true)['razao'] ?? '');
            if (isset(self::SPLITTER_BALANCED[$razao]) || in_array($razao, self::SPLITTER_UNBALANCED, true)) {
                $plan['razao'] = $razao;
            }
        }
        if ($type === 'dio' && array_key_exists('attrs_json', $fields) && is_string($fields['attrs_json'])) {
            $cap = json_decode($fields['attrs_json'], true)['capacidade'] ?? null;
            if (is_int($cap) && in_array($cap, self::DIO_CAPACITIES, true)) {
                $plan['dio'] = $cap;
            }
        }

        if ($type === 'cto' && array_key_exists('attrs_json', $fields) && is_string($fields['attrs_json'])) {
            $attrs = json_decode($fields['attrs_json'], true);
            if (is_array($attrs) && array_key_exists('capacity', $attrs)) {
                $cap = $attrs['capacity'];
                if (!is_int($cap) && !(is_string($cap) && preg_match('/^[0-9]{1,3}$/', $cap) === 1)) {
                    $errors[] = 'Capacidade da CTO inválida (1 a ' . self::CTO_MAX_CAPACITY . ').';
                } elseif ((int) $cap < 1 || (int) $cap > self::CTO_MAX_CAPACITY) {
                    $errors[] = 'Capacidade da CTO inválida (1 a ' . self::CTO_MAX_CAPACITY . ').';
                } else {
                    $plan['fo'] = (int) $cap;
                }
            }
        }

        return $plan;
    }

    /**
     * Compara o plano com as portas existentes. busy = portas que teriam de sair mas estão em ligação.
     *
     * @param array<string, mixed> $node
     * @param array<string, int> $plan
     * @return array{add: list<array{role: string, num: int, label: string, media: string, external: bool}>, remove: list<array<string, mixed>>, busy: list<array<string, mixed>>}
     */
    private function planPortChanges(int $providerId, array $node, array $plan): array
    {
        $out = ['add' => [], 'remove' => [], 'busy' => []];
        $isCto = $node['node_type'] === 'cto';
        foreach ($plan as $family => $target) {
            if ($family === 'razao') {
                $this->planSplitterPorts($providerId, $node, (string) $target, $out);
                continue;
            }
            $current = $this->mapRepository->portsOfFamily($providerId, (int) $node['id'], $family);
            $count = count($current);
            if ($target > $count) {
                $next = $current === [] ? 1 : max(array_column($current, 'port_num')) + 1;
                for ($i = 0; $i < $target - $count; $i++, $next++) {
                    $out['add'][] = [
                        'role' => $family,
                        'num' => $next,
                        'label' => ($isCto ? 'Porta' : self::PORT_LABEL_PREFIX[$family]) . ' ' . $next,
                        'media' => self::PORT_MEDIA[$family],
                        'external' => $family === 'pon' || $isCto,   // dio: interna
                    ];
                }
            } elseif ($target < $count) {
                foreach (array_slice($current, $target) as $port) {
                    $using = $this->mapRepository->linkUsingPort($providerId, (int) $port['id']);
                    if ($using !== null) {
                        $out['busy'][] = ['id' => $port['id'], 'label' => $port['label'], 'link_id' => $using['id']];
                    } elseif (($client = $this->mapRepository->activeBindingOnPort($providerId, (int) $port['id'])) !== null) {
                        $out['busy'][] = ['id' => $port['id'], 'label' => $port['label'], 'link_id' => null, 'cliente' => $client['mkauth_login']];
                    }
                    $out['remove'][] = $port;
                }
            }
        }

        return $out;
    }

    /**
     * Splitter: se a razão não mudou e as portas existem, nada a fazer. Trocar a razão regera todas as portas e
     * só é permitido com todas livres (senão busy → 409 listando as ocupadas).
     *
     * @param array<string, mixed> $node
     * @param array{add: list<array<string, mixed>>, remove: list<array<string, mixed>>, busy: list<array<string, mixed>>} $out
     */
    private function planSplitterPorts(int $providerId, array $node, string $razao, array &$out): void
    {
        $specs = $this->splitterPortSpecs($razao);
        $current = $this->mapRepository->portsOfNode($providerId, (int) $node['id']);
        $before = is_array($node['attrs_json'] ?? null) ? ($node['attrs_json']['razao'] ?? null) : null;
        if ($current !== [] && $before === $razao && count($current) === count($specs)) {
            return;
        }
        foreach ($current as $port) {
            $using = $this->mapRepository->linkUsingPort($providerId, (int) $port['id']);
            if ($using !== null) {
                $out['busy'][] = ['id' => $port['id'], 'label' => $port['label'], 'link_id' => $using['id']];
            }
            $out['remove'][] = $port;
        }
        foreach ($specs as $spec) {
            // D3 (PLANO §12.2): saídas e entrada do splitter nascem externas, para puxar cabo direto para outra caixa;
            // cordão para outro splitter da mesma caixa continua permitido (externa também liga dentro do site).
            $out['add'][] = $spec + ['media' => self::PORT_MEDIA[$spec['role']], 'external' => true];
        }
    }

    /**
     * Aplica o plano (dentro da transação do nó) e audita como map.port.sync.
     *
     * @param array<string, mixed>|null $node
     * @param array{add: list<array<string, mixed>>, remove: list<array<string, mixed>>, busy: list<array<string, mixed>>} $changes
     */
    private function applyPortChanges(int $providerId, ?int $userId, string $actor, ?array $node, array $changes, ?\App\Infrastructure\Map\MapChangeGroup $g = null): void
    {
        if ($node === null || ($changes['add'] === [] && $changes['remove'] === [])) {
            return;
        }
        if ($changes['busy'] !== []) {
            throw new \RuntimeException('Portas ocupadas no plano de redução.');
        }
        // Remove antes de criar: a troca de razão do splitter regera as mesmas chaves (node, role, num).
        foreach ($changes['remove'] as $p) {
            // fibra a fibra da porta sai em cascata: registra antes, para o desfazer recriar
            foreach ($g === null ? [] : $this->mapRepository->idsWhere('map_fiber_connections', $providerId, 'a_port_id = ? OR b_port_id = ?', [(int) $p['id'], (int) $p['id']]) as $fc) {
                $g->touch('fiberconn', $fc);
            }
            $g?->touch('port', (int) $p['id']);
            $this->mapRepository->deletePort($providerId, (int) $p['id']);
        }
        $added = [];
        foreach ($changes['add'] as $p) {
            $pid = $this->mapRepository->createPort(
                $providerId, $userId, (int) $node['id'], $p['role'], $p['num'], $p['label'], $p['media'], $p['external'], $p['attrs'] ?? null
            );
            $g?->created('port', $pid);
            $added[] = $this->mapRepository->findPort($providerId, $pid);
        }
        $this->audit($userId, $actor, 'map.port.sync', (int) $node['id'], ['added' => $added, 'removed' => $changes['remove']]);
    }

    /**
     * Site/caixa de um nó: o próprio contêiner (POP/torre) ou caixa (CEO/CTO), o pai de um equipamento ou passivo.
     *
     * @param array<string, mixed>|null $node
     */
    private function siteIdOf(?array $node): ?int
    {
        if ($node === null) {
            return null;
        }
        // Fase 2C: CEO/CTO são a "caixa" dos seus splitters; POP/torre, o site dos equipamentos e passivos.
        if (in_array($node['node_type'], self::CONTAINER_TYPES, true) || in_array($node['node_type'], self::FIELD_TYPES, true)) {
            return (int) $node['id'];
        }
        if (in_array($node['node_type'], self::PASSIVE_TYPES, true)) {
            return $node['parent_node_id'] !== null ? (int) $node['parent_node_id'] : null;
        }

        return in_array($node['node_type'], self::EQUIPMENT_TYPES, true) && $node['parent_node_id'] !== null ? (int) $node['parent_node_id'] : null;
    }

    /**
     * Distância em linha reta (haversine, metros) entre dois nós; equipamento usa a coordenada do site.
     *
     * @param array<string, mixed> $a
     * @param array<string, mixed> $b
     */
    private function straightMeters(int $providerId, array $a, array $b): ?float
    {
        $coord = function (array $n) use ($providerId): ?array {
            for ($guard = 0; $n !== null && $guard < 5; $guard++) {
                if ($n['lat'] !== null && $n['lng'] !== null) {
                    return [(float) $n['lat'], (float) $n['lng']];
                }
                $n = $n['parent_node_id'] === null ? null : $this->mapRepository->findNode($providerId, (int) $n['parent_node_id']);
            }

            return null;
        };
        $p = $coord($a);
        $q = $coord($b);
        if ($p === null || $q === null) {
            return null;
        }
        $rad = M_PI / 180;
        $h = sin(($q[0] - $p[0]) * $rad / 2) ** 2 + cos($p[0] * $rad) * cos($q[0] * $rad) * sin(($q[1] - $p[1]) * $rad / 2) ** 2;

        return 2 * 6371000 * asin(min(1.0, sqrt($h)));
    }

    private function sameSite(int $providerId, int $nodeA, int $nodeB): bool
    {
        $a = $this->siteIdOf($this->mapRepository->findNode($providerId, $nodeA));

        return $a !== null && $a === $this->siteIdOf($this->mapRepository->findNode($providerId, $nodeB));
    }

    private const LINK_MEDIUMS = ['backbone' => 'fibra', 'distribuicao' => 'fibra', 'drop' => 'fibra', 'cordao' => 'fibra', 'ethernet' => 'cabo', 'wireless' => 'radio'];

    public function createLink(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $errors = [];
        $conflicts = [];
        $warnings = [];
        $fields = $this->validateLinkInput($request, $providerId, null, $errors, $conflicts, $warnings);
        if ($errors !== []) {
            return $this->fail(implode(' ', $errors), 422);
        }
        if ($conflicts !== []) {
            return $this->fail(implode(' ', $conflicts), 409);
        }
        if (($fields['code'] ?? null) !== null && $this->codes->taken($providerId, 'cable', (string) $fields['code'])) {
            return $this->fail('O código ' . $fields['code'] . ' já existe.', 409);
        }

        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            if ($this->mapRepository->linkDuplicate($providerId, $fields['from_node_id'], $fields['to_node_id'], $fields['link_type'], $fields['from_port_id'] ?? null, $fields['to_port_id'] ?? null)) {
                $pdo->rollBack();

                return $this->fail('Já existe uma ligação deste tipo entre esses dois elementos. Para outro cabo no mesmo trecho, escolha as portas.', 409);
            }
            $link = $this->createLinkIn($providerId, $userId, $actor, $fields, null);
            $pdo->commit();
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível salvar a ligação.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['link' => $link, 'warnings' => $warnings]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * @param array<string, mixed> $fields
     * @return array<string, mixed>
     */
    private function createLinkIn(int $providerId, ?int $userId, string $actor, array $fields, ?\App\Infrastructure\Map\MapChangeGroup $group): array
    {
        if (($fields['code'] ?? null) === null) {
            $fields['code'] = $this->codes->next($providerId, MapCodes::keyFor((string) $fields['link_type']));
        }
        [$actorKey, $actorLabel] = self::actor();
        $g = $group ?? $this->history->begin($providerId, $actorKey, $actorLabel, 'link.create', $fields['code'] . ' criado');
        $id = $this->mapRepository->createLink($providerId, $userId, $fields);
        $g->created('link', $id);
        $link = $this->mapRepository->findLink($providerId, $id);
        $this->audit($userId, $actor, 'map.link.create', $id, ['link' => $this->linkForAudit($link)], 'map_link');
        if ($group === null) {
            $g->commit();
        }

        return $link;
    }

    /**
     * Auditoria sem a lista de pontos (até 2000): fica só a contagem, as reservas e a folga.
     *
     * @param array<string, mixed>|null $link
     * @return array<string, mixed>|null
     */
    private function linkForAudit(?array $link): ?array
    {
        if ($link === null || !is_array($link['path_json'] ?? null)) {
            return $link;
        }
        $p = $link['path_json'];
        $link['path_json'] = ['pontos' => count($p['pontos'] ?? []), 'reservas' => $p['reservas'] ?? [], 'folga_pct' => $p['folga_pct'] ?? null];

        return $link;
    }

    /**
     * POST /api/mapa/importar-cabos: LineString de KML/KMZ viram cabos. Sem confirmar=1 só devolve a prévia (nada é gravado);
     * com confirmar=1 grava as linhas "ok" escolhidas em selecionados (índices separados por vírgula; vazio = todas as ok),
     * tudo-ou-nada. Cada ponta liga ao elemento mais próximo dentro de raio_m (padrão 25 m).
     */
    public function importCables(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $b64 = (string) $request->input('kml_b64', '');
        $bytes = $b64 === '' || strlen($b64) > (int) (KmlCtoReader::MAX_BYTES * 4 / 3) + 8 ? false : base64_decode($b64, true);
        if ($bytes === false) {
            return $this->fail('Arquivo KML/KMZ ausente, inválido ou grande demais (máximo 2 MB).', 422);
        }
        $read = KmlCableReader::lines($bytes);
        if (!$read['ok']) {
            return $this->fail((string) $read['erro'], 422);
        }
        $radius = is_numeric($request->input('raio_m')) ? (float) $request->input('raio_m') : CableImportPlanner::DEFAULT_RADIUS_M;
        if ($radius < CableImportPlanner::MIN_RADIUS_M || $radius > CableImportPlanner::MAX_RADIUS_M) {
            return $this->fail('Raio inválido (' . (int) CableImportPlanner::MIN_RADIUS_M . ' a ' . (int) CableImportPlanner::MAX_RADIUS_M . ' m).', 422);
        }
        $type = trim((string) $request->input('tipo', 'distribuicao'));
        if (!isset(self::LINK_MEDIUMS[$type]) || self::LINK_MEDIUMS[$type] === 'radio') {
            return $this->fail('Tipo de cabo inválido.', 422);
        }
        $lifecycle = trim((string) $request->input('lifecycle', 'ativo'));
        $fibers = trim((string) $request->input('fibras', ''));

        try {
            $topology = $this->mapRepository->topology($providerId);
        } catch (\Throwable) {
            return $this->fail('Não foi possível ler o mapa.', 500);
        }
        $existing = array_map(static fn (array $l): array => [(int) $l['from_node_id'], (int) $l['to_node_id'], (string) $l['link_type']], $topology['links']);
        $plan = CableImportPlanner::plan($topology['nodes'], $read['linhas'], $radius, $type, $existing);

        // Valida cada linha "ok" com as mesmas regras de POST /api/mapa/links, sem gravar.
        $requests = [];
        foreach ($plan as $k => $row) {
            if ($row['status'] !== 'ok') {
                continue;
            }
            $attrs = ['cabo_nome' => mb_substr($row['nome'] !== '' ? $row['nome'] : $row['origem']['nome'] . '→' . $row['destino']['nome'], 0, 100)];
            if ($fibers !== '' && self::LINK_MEDIUMS[$type] === 'fibra') {
                $attrs['cabo_tipo'] = $fibers . 'FO';
            }
            $body = [
                'link_type' => $type, 'from_node_id' => $row['origem']['id'], 'to_node_id' => $row['destino']['id'], 'lifecycle' => $lifecycle,
                'label' => mb_substr($row['origem']['nome'] . ' → ' . $row['destino']['nome'], 0, 120), 'attrs' => json_encode($attrs, JSON_UNESCAPED_UNICODE),
                'path' => $row['pontos'] === [] ? '' : json_encode(['pontos' => $row['pontos'], 'reservas' => []]),
            ];
            if ($fibers !== '' && self::LINK_MEDIUMS[$type] === 'fibra') {
                $body['fiber_count'] = $fibers;
            }
            $errors = [];
            $conflicts = [];
            $warnings = [];
            $fields = $this->validateLinkInput(new Request('POST', '/api/mapa/links', '', [], $body), $providerId, null, $errors, $conflicts, $warnings);
            if ($errors !== [] || $conflicts !== []) {
                $plan[$k]['status'] = 'recusado';
                $plan[$k]['mensagem'] = implode(' ', array_merge($errors, $conflicts));
                continue;
            }
            $requests[$k] = [$fields, $warnings];
        }

        $summary = array_count_values(array_column($plan, 'status'));
        $rows = array_map(static function (array $r): array {
            $r['n_pontos_meio'] = count($r['pontos']);
            unset($r['pontos']);

            return $r;
        }, $plan);

        if ((string) $request->input('confirmar', '') !== '1') {
            return Response::json(['ok' => true, 'message' => 'Prévia: nada foi gravado.', 'data' => [
                'previa' => true, 'linhas' => $rows, 'resumo' => $summary, 'ignorados_sem_linha' => $read['ignorados'], 'raio_m' => $radius,
            ]], 200, ['Cache-Control' => 'private, no-store']);
        }

        $chosen = trim((string) $request->input('selecionados', ''));
        $wanted = $chosen === '' ? array_keys($requests) : array_values(array_filter(array_map('intval', explode(',', $chosen)), static fn (int $i): bool => $i >= 0));
        foreach ($wanted as $k) {
            if (!isset($requests[$k])) {
                return $this->fail('A linha ' . ($k + 1) . ' não pode ser importada (' . ($plan[$k]['mensagem'] ?? 'inexistente') . ').', 422);
            }
        }
        if ($wanted === []) {
            return $this->fail('Nenhuma linha importável selecionada.', 422);
        }

        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        $created = [];
        try {
            foreach ($wanted as $k) {
                $fields = $requests[$k][0];
                if ($this->mapRepository->linkExists($providerId, $fields['from_node_id'], $fields['to_node_id'], $fields['link_type'])) {
                    throw new \DomainException('Cabo repetido na importação: ' . $plan[$k]['mensagem']);
                }
                $id = $this->mapRepository->createLink($providerId, $userId, $fields);
                $created[] = $id;
                $this->audit($userId, $actor, 'map.link.create', $id, ['link' => $this->linkForAudit($this->mapRepository->findLink($providerId, $id)), 'origem' => 'importacao_kml'], 'map_link');
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();

            return $this->fail($e instanceof \DomainException ? $e->getMessage() : 'Não foi possível importar os cabos; nada foi gravado.', $e instanceof \DomainException ? 409 : 500);
        }

        return Response::json(['ok' => true, 'message' => count($created) . ' cabo(s) importado(s).', 'data' => ['criados' => $created]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /** @var (callable(string): ?string)|null transporte HTTP trocável nos testes */
    public $routeHttp = null;

    private function router(int $providerId): OsrmRouter
    {
        $st = $this->mapRepository->settings($providerId, ['map.routing.osrm_url', 'map.routing.profile']);

        return new OsrmRouter($st['map.routing.osrm_url'] ?? null, $st['map.routing.profile'] ?? 'driving', $this->routeHttp);
    }

    /** POST /api/mapa/rota: pontos seguindo a rua entre dois pontos (503 = serviço ausente/falhou: tela segue manual). */
    public function route(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        $pt = static function (mixed $lat, mixed $lng): ?array {
            if (!is_numeric($lat) || !is_numeric($lng) || abs((float) $lat) > 90 || abs((float) $lng) > 180) {
                return null;
            }

            return [(float) $lat, (float) $lng];
        };
        $a = $pt($request->input('from_lat'), $request->input('from_lng'));
        $b = $pt($request->input('to_lat'), $request->input('to_lng'));
        if ($a === null || $b === null) {
            return $this->fail('Pontos inválidos.', 422);
        }
        if (MapPath::haversine($a, $b) > 20000) {
            return $this->fail('Trecho longo demais para seguir a rua de uma vez (máximo 20 km); use pontos intermediários.', 422);
        }
        $router = $this->router($guard[0]);
        if (!$router->enabled()) {
            return $this->fail('Serviço de rotas não configurado: desenhe os pontos à mão.', 503);
        }
        $pts = $router->route($a, $b);
        if ($pts === null) {
            return $this->fail('O serviço de rotas não respondeu: desenhe os pontos à mão.', 503);
        }

        return Response::json(['ok' => true, 'data' => ['pontos' => $pts]], 200, ['Cache-Control' => 'private, no-store']);
    }

    public function updateLink(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $id = $this->intOrNull($request->input('id'));
        $before = $id === null ? null : $this->mapRepository->findLink($providerId, $id);
        if ($before === null) {
            return $this->fail('Ligação não encontrada.', 404);
        }
        if (($conflict = $this->revisionConflict($request, $before)) !== null) {
            return $conflict;
        }

        $errors = [];
        $conflicts = [];
        $warnings = [];
        $fields = $this->validateLinkInput($request, $providerId, $before, $errors, $conflicts, $warnings);
        if ($errors !== []) {
            return $this->fail(implode(' ', $errors), 422);
        }
        if ($conflicts !== []) {
            return $this->fail(implode(' ', $conflicts), 409);
        }
        if (array_key_exists('code', $fields) && $fields['code'] === null) {
            unset($fields['code']);
        }
        if (($fields['code'] ?? null) !== null && $this->codes->taken($providerId, 'cable', (string) $fields['code'], $id)) {
            return $this->fail('O código ' . $fields['code'] . ' já existe.', 409);
        }

        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            $endsChanged = $fields['from_node_id'] !== $before['from_node_id'] || $fields['to_node_id'] !== $before['to_node_id'];
            if ($endsChanged && $this->mapRepository->linkDuplicate($providerId, $fields['from_node_id'], $fields['to_node_id'], (string) $before['link_type'], $fields['from_port_id'] ?? null, $fields['to_port_id'] ?? null, $id)) {
                $pdo->rollBack();

                return $this->fail('Já existe uma ligação deste tipo entre esses dois elementos. Para outro cabo no mesmo trecho, escolha as portas.', 409);
            }
            [$actorKey, $actorLabel] = self::actor();
            $changed = array_keys(array_filter($fields, static fn ($v, $k) => !array_key_exists($k, $before) || $before[$k] !== $v, ARRAY_FILTER_USE_BOTH));
            $changed = array_values(array_filter($changed, static fn ($k) => !(in_array($k, ['path_json'], true) && json_decode((string) ($fields[$k] ?? 'null'), true) == $before[$k])));
            $one = count($changed) === 1 && in_array($changed[0], ['code', 'label', 'description'], true);
            $g = $this->history->begin($providerId, $actorKey, $actorLabel, 'link.update' . ($one ? ':' . $changed[0] : ''), '');
            $g->touch('link', $id);
            // Inverter o sentido (A↔B): reservas acompanham (t → 1 − t); os pontos já vêm invertidos do cliente.
            $inverted = $before['from_node_id'] !== null && $before['to_node_id'] !== null
                && $fields['from_node_id'] === $before['to_node_id'] && $fields['to_node_id'] === $before['from_node_id'];
            if ($inverted) {
                foreach ($this->mapRepository->reservesOf($providerId, $id) as $r) {
                    if ($r['t'] !== null) {
                        $g->touch('reserve', (int) $r['id']);
                        $this->updateReserveRow($providerId, (int) $r['id'], ['t' => round(1 - (float) $r['t'], 10)]);
                    }
                }
            }
            if ($fields !== []) {
                $this->mapRepository->updateLink($providerId, $id, $userId, $fields);
            }
            $after = $this->mapRepository->findLink($providerId, $id);
            $this->audit($userId, $actor, 'map.link.update', $id, ['before' => $this->linkForAudit($before), 'after' => $this->linkForAudit($after)], 'map_link');
            $g->setSummary(($after['code'] ?? ('#' . $id)) . ': ' . ($inverted ? 'sentido invertido' : $this->describeChange($changed, $fields)));
            $g->commit();
            $pdo->commit();
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível salvar a ligação.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['link' => $after, 'warnings' => $warnings]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /** Teste: força falha no meio da sangria para provar o tudo-ou-nada ('meio' | null). */
    public ?string $failSplitAt = null;

    /**
     * POST /api/mapa/links/dividir — sangria (ESPEC §5): insere uma CTO/CEO (nova ou existente) sobre o cabo, num
     * único comando tudo-ou-nada. O cabo original vira o trecho A (mesmo id: as ligações fibra a fibra da ponta A
     * continuam valendo) e nasce o trecho B, da caixa até a ponta B original. Traçado repartido no ponto projetado;
     * reservas repartidas pela fração t (no corte exato ficam em A); length_m manual rateado pela geometria;
     * fibra a fibra da caixa da ponta B passa para o trecho B. Tudo num grupo de histórico (desfazer recompõe).
     * Entrada: id, revision?, lat, lng e node_id (caixa existente, "encaixar") ou node_type cto|ceo + name, notes,
     * lifecycle, capacity, splitter (razão opcional), area_id; fibra_splitter (opcional): número da fibra de A fundida
     * na entrada de um splitter da caixa. As demais fibras de A passam para a de mesmo número em B (passante, 0 dB).
     */
    public function splitLink(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;
        $id = $this->intOrNull($request->input('id'));
        $link = $id === null ? null : $this->mapRepository->findLink($providerId, $id);
        if ($link === null) {
            return $this->fail('Cabo não encontrado.', 404);
        }
        if (($conflict = $this->revisionConflict($request, $link)) !== null) {
            return $conflict;
        }
        if ($link['medium'] !== 'fibra' || $link['link_type'] === 'cordao') {
            return $this->fail('Sangria só em cabo de fibra.', 422);
        }
        $lat = $request->input('lat');
        $lng = $request->input('lng');
        if (!is_numeric($lat) || !is_numeric($lng) || abs((float) $lat) > 90 || abs((float) $lng) > 180) {
            return $this->fail('Ponto da sangria inválido.', 422);
        }
        $endXY = function (string $end) use ($providerId, $link): ?array {
            if ($link[$end . '_node_id'] !== null) {
                return $this->coordOf($providerId, $this->mapRepository->findNode($providerId, (int) $link[$end . '_node_id']));
            }

            return $link[$end . '_lat'] !== null ? [(float) $link[$end . '_lat'], (float) $link[$end . '_lng']] : null;
        };
        $a = $endXY('from');
        $b = $endXY('to');
        if ($a === null || $b === null) {
            return $this->fail('Cabo sem coordenada nas pontas.', 422);
        }
        $pts = array_map(static fn (array $p): array => [(float) $p[0], (float) $p[1]], $link['path_json']['pontos'] ?? []);
        $cut = MapPath::split([$a, ...$pts, $b], [(float) $lat, (float) $lng]);
        if ($cut['dist_m'] > 100) {
            return $this->fail('O ponto está a ' . (int) $cut['dist_m'] . ' m do cabo: clique sobre o cabo.', 422);
        }
        if ($cut['a_m'] < 1 || $cut['b_m'] < 1) {
            return $this->fail('Ponto perto demais da ponta do cabo: a sangria precisa ficar no meio do trecho.', 422);
        }

        $fibers = max(1, (int) ($link['fiber_count'] ?? 1));
        $splFiber = $this->intOrNull($request->input('fibra_splitter'));
        if ($splFiber !== null && ($splFiber < 1 || $splFiber > $fibers)) {
            return $this->fail('Fibra do splitter fora do cabo (1 a ' . $fibers . ').', 422);
        }
        $existingBox = null;
        if ($request->input('node_id') !== null && $request->input('node_id') !== '') {
            $existingBox = $this->mapRepository->findNode($providerId, (int) $this->intOrNull($request->input('node_id')));
            if ($existingBox === null || !in_array($existingBox['node_type'], self::FIELD_TYPES, true) || $existingBox['parent_node_id'] !== null) {
                return $this->fail('Escolha uma CTO ou CEO do mapa para encaixar no cabo.', 422);
            }
            if (in_array($existingBox['id'], [$link['from_node_id'], $link['to_node_id']], true)) {
                return $this->fail('A caixa já é ponta deste cabo.', 422);
            }
        } else {
            $type = (string) $request->input('node_type', 'cto');
            if (!in_array($type, self::FIELD_TYPES, true)) {
                return $this->fail('Sangria insere CTO ou CEO.', 422);
            }
            $attrs = $type === 'cto' && is_numeric($request->input('capacity')) ? json_encode(['capacity' => (int) $request->input('capacity')]) : '';
            $nodeReq = new Request('POST', '/api/mapa/nos', '', [], [
                'node_type' => $type, 'name' => trim((string) $request->input('name', '')) ?: strtoupper($type), 'code' => (string) $request->input('code', ''),
                'lat' => (string) $cut['cut'][0], 'lng' => (string) $cut['cut'][1], 'lifecycle' => (string) $request->input('lifecycle', $link['lifecycle']),
                'notes' => (string) $request->input('notes', ''), 'attrs' => $attrs, 'area_id' => (string) $request->input('area_id', ''),
            ]);
            $errors = [];
            $nodeFields = $this->validateNodeInput($nodeReq, $providerId, null, true, $errors);
            $nodePlan = $this->validatePortPlan($nodeReq, $type, $nodeFields, $errors);
            $razao = trim((string) $request->input('splitter', ''));
            if ($razao !== '' && !isset(self::SPLITTER_BALANCED[$razao]) && !in_array($razao, self::SPLITTER_UNBALANCED, true)) {
                $errors[] = 'Razão do splitter inválida.';
            }
            if ($errors !== []) {
                return $this->fail(implode(' ', $errors), 422);
            }
        }

        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            [$actorKey, $actorLabel] = self::actor();
            $g = $this->history->begin($providerId, $actorKey, $actorLabel, 'link.split', '');
            if ($existingBox !== null) {
                $box = $existingBox;
                $g->touch('node', (int) $box['id']);
                $this->mapRepository->updateNode($providerId, (int) $box['id'], $userId, ['lat' => round($cut['cut'][0], 7), 'lng' => round($cut['cut'][1], 7)]);
            } else {
                $box = $this->createNodeIn($providerId, $userId, $actor, $nodeFields, $nodePlan, $g);
                if ($razao !== '') {
                    $splReq = new Request('POST', '/api/mapa/nos', '', [], ['node_type' => 'splitter', 'name' => 'Splitter ' . $razao, 'parent_node_id' => (string) $box['id'],
                        'lifecycle' => $box['lifecycle'], 'attrs' => json_encode(['razao' => $razao])]);
                    $e2 = [];
                    $splFields = $this->validateNodeInput($splReq, $providerId, null, true, $e2);
                    $splNode = $this->createNodeIn($providerId, $userId, $actor, $splFields, $this->validatePortPlan($splReq, 'splitter', $splFields, $e2), $g);
                    $this->wireSplitterToPorts($providerId, $userId, $actor, (int) $splNode['id'], $g);
                }
            }
            $boxId = (int) $box['id'];
            // Rodada 3: todas as fibras de A passam para a fibra de mesmo número em B (passante, 0 dB). Se o formulário
            // escolheu uma fibra para o splitter, ela é fundida na entrada livre de um splitter da caixa (A chega nele) e
            // a mesma fibra de B fica livre. Sem fibra escolhida, A fica na caixa sem porta (passante puro).
            $toNode = $boxId;
            $toPort = null;
            if ($splFiber !== null) {
                foreach ($this->mapRepository->idsWhere('map_nodes', $providerId, "parent_node_id = ? AND node_type = 'splitter'", [$boxId]) as $sid) {
                    foreach ($this->mapRepository->portsOfFamily($providerId, $sid, 'spl_in') as $p) {
                        if ($this->mapRepository->linksUsingPort($providerId, (int) $p['id']) === [] && $this->mapRepository->idsWhere('map_fiber_connections', $providerId, 'a_port_id = ? OR b_port_id = ?', [(int) $p['id'], (int) $p['id']]) === []) {
                            $toNode = $sid;
                            $toPort = (int) $p['id'];
                            break 2;
                        }
                    }
                }
                if ($toPort === null) {
                    throw new \DomainException('A caixa não tem splitter com entrada livre para a fibra F' . $splFiber . ': escolha "nenhuma" ou crie a caixa com splitter.');
                }
            }
            $farBox = $link['to_node_id'] !== null ? $this->siteIdOf($this->mapRepository->findNode($providerId, (int) $link['to_node_id'])) : null;
            $moving = $farBox !== null ? $this->mapRepository->fiberConnectionIdsOfLink($providerId, $id, $farBox) : [];
            $g->touch('link', $id);
            $reserves = $this->mapRepository->reservesOf($providerId, $id);
            foreach ($reserves as $r) {
                $g->touch('reserve', (int) $r['id']);
            }
            foreach ($moving as $fc) {
                $g->touch('fiberconn', $fc);
            }
            if ($this->failSplitAt === 'meio') {
                throw new \RuntimeException('falha simulada no meio da sangria');
            }
            $code = $link['code'];
            $codeA = $code !== null && !$this->codes->taken($providerId, 'cable', $code . '-A', $id) ? $code . '-A' : $this->codes->next($providerId, MapCodes::keyFor((string) $link['link_type']));
            $codeB = $code !== null && !$this->codes->taken($providerId, 'cable', $code . '-B') ? $code . '-B' : $this->codes->next($providerId, MapCodes::keyFor((string) $link['link_type']));
            $path = $link['path_json'] ?? [];
            $pathA = ['pontos' => $cut['a']] + (isset($path['folga_pct']) ? ['folga_pct' => $path['folga_pct']] : []);
            $pathB = ['pontos' => $cut['b']] + (isset($path['folga_pct']) ? ['folga_pct' => $path['folga_pct']] : []);
            $enc = static fn (array $p): ?string => $p['pontos'] === [] && !isset($p['folga_pct']) ? null : json_encode($p, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $manual = $link['length_m'];
            // Rodada 4, item 3: marca a ponta de sangria de cada trecho (id da caixa) para o cálculo de potência não somar
            // fusão de ponta de cabo onde a fibra passa direto. A ponta original de cada lado mantém a marca que já tinha.
            $attrsA = is_array($link['attrs_json']) ? $link['attrs_json'] : [];
            $attrsB = $attrsA;
            unset($attrsB['sangria_from']);
            $attrsA['sangria_to'] = $boxId;
            $attrsB['sangria_from'] = $boxId;
            $linkB = $this->createLinkIn($providerId, $userId, $actor, [
                'link_type' => $link['link_type'], 'medium' => $link['medium'], 'code' => $codeB,
                'from_node_id' => $boxId, 'from_port_id' => null, 'to_node_id' => $link['to_node_id'], 'to_port_id' => $link['to_port_id'],
                'to_lat' => $link['to_lat'], 'to_lng' => $link['to_lng'], 'status' => $link['status'], 'lifecycle' => $link['lifecycle'],
                'label' => $link['label'], 'description' => $link['description'], 'route_id' => $link['route_id'],
                'length_m' => $manual === null ? null : round($manual * (1 - $cut['s']), 2), 'fiber_count' => $link['fiber_count'],
                'attrs_json' => json_encode($attrsB, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                'path_json' => $enc($pathB),
            ], $g);
            $this->mapRepository->updateLink($providerId, $id, $userId, [
                'code' => $codeA, 'to_node_id' => $toNode, 'to_port_id' => $toPort, 'to_lat' => null, 'to_lng' => null,
                'attrs_json' => json_encode($attrsA, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                'path_json' => $enc($pathA), 'length_m' => $manual === null ? null : round($manual * $cut['s'], 2),
            ]);
            foreach ($reserves as $r) {
                [$side, $t] = MapPath::splitReserveT($r['t'], $cut['s']);
                $this->updateReserveRow($providerId, (int) $r['id'], $side === 'a' ? ['t' => $t] : ['t' => $t, 'link_id' => (int) $linkB['id']]);
            }
            foreach ($moving as $fc) {
                $pdo->prepare('UPDATE map_fiber_connections SET a_link_id = IF(a_link_id = ?, ?, a_link_id), b_link_id = IF(b_link_id = ?, ?, b_link_id),
                    revision = revision + 1, updated_at = NOW() WHERE id = ? AND provider_id = ?')->execute([$id, $linkB['id'], $id, $linkB['id'], $fc, $providerId]);
            }
            // fibra a fibra na caixa da sangria: passantes número com número e, opcionalmente, a fibra do splitter
            $ins = $pdo->prepare('INSERT INTO map_fiber_connections (provider_id, box_node_id, a_link_id, a_fiber, a_port_id, b_link_id, b_fiber, b_port_id, splice, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())');
            for ($f = 1; $f <= $fibers; $f++) {
                if ($f === $splFiber) {
                    $ins->execute([$providerId, $boxId, $id, $f, null, null, null, $toPort, 'fusao']);
                } else {
                    $ins->execute([$providerId, $boxId, $id, $f, null, (int) $linkB['id'], $f, null, 'passante']);
                }
                $g->created('fiberconn', (int) $pdo->lastInsertId());
            }
            $linkA = $this->mapRepository->findLink($providerId, $id);
            $this->audit($userId, $actor, 'map.link.split', $id, ['before' => $this->linkForAudit($link), 'a' => $this->linkForAudit($linkA), 'b' => $this->linkForAudit($linkB), 'box' => $boxId], 'map_link');
            $g->setSummary(($box['code'] ?? $box['name']) . ' em sangria: ' . ($code ?? '#' . $id) . ' virou ' . $codeA . ' e ' . $codeB);
            $g->commit();
            $pdo->commit();
        } catch (\DomainException $e) {
            $pdo->rollBack();

            return $this->fail($e->getMessage() . ' Nada foi gravado.', 422);
        } catch (\Throwable $e) {
            $pdo->rollBack();

            return $this->fail('Não foi possível fazer a sangria; nada foi gravado.' . ($this->failSplitAt !== null ? ' (' . $e->getMessage() . ')' : ''), 500);
        }

        return Response::json(['ok' => true, 'data' => ['a' => $linkA, 'b' => $this->mapRepository->findLink($providerId, (int) $linkB['id']), 'box' => $this->mapRepository->findNode($providerId, $boxId), 's' => round($cut['s'], 6)]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /** @param array<string, mixed> $fields t, meters, label */
    public function updateReserveRow(int $providerId, int $id, array $fields): void
    {
        $sets = [];
        $params = [];
        foreach (['t', 'meters', 'label', 'link_id'] as $c) {
            if (array_key_exists($c, $fields)) {
                $sets[] = "{$c} = ?";
                $params[] = $fields[$c];
            }
        }
        $this->mapRepository->pdo()->prepare('UPDATE map_link_reserves SET ' . implode(', ', $sets) . ', revision = revision + 1, updated_at = NOW() WHERE id = ? AND provider_id = ?')
            ->execute([...$params, $id, $providerId]);
    }

    /**
     * Tela de parâmetros do mapa (gestor, CSRF "map"): grava em provider_settings só os campos enviados e que mudaram,
     * com validação de faixa; tudo ou nada. O registro vai para a auditoria (map.settings.update, antes/depois).
     */
    public function saveParams(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $new = [];
        $errors = [];
        foreach (self::PARAM_RULES as $field => [$key, $min, $max, $dec, $label]) {
            $raw = $request->input($field);
            if ($raw === null || trim((string) $raw) === '') {
                continue;
            }
            $txt = str_replace(',', '.', trim((string) $raw));
            if (preg_match('/^-?[0-9]{1,6}(\.[0-9]{1,6})?$/', $txt) !== 1 || (float) $txt < $min || (float) $txt > $max) {
                $errors[] = $label . ': informe um número entre ' . str_replace('.', ',', (string) $min) . ' e ' . str_replace('.', ',', (string) $max) . '.';
                continue;
            }
            $new[$key] = round((float) $txt, $dec);
        }
        if ($errors !== []) {
            return $this->fail(implode(' ', $errors), 422);
        }
        if ($new === []) {
            return $this->fail('Nenhum parâmetro informado.', 422);
        }

        $before = $this->networkDefaults($providerId);
        $before['map.obs.threshold_db'] = (float) ($this->powerParams($providerId)['obs_threshold_db']);
        $changed = array_filter($new, static fn ($v, $k) => !isset($before[$k]) || abs($before[$k] - $v) > 1e-9, ARRAY_FILTER_USE_BOTH);
        if ($changed !== []) {
            $pdo = $this->mapRepository->pdo();
            $pdo->beginTransaction();
            try {
                $up = $pdo->prepare('INSERT INTO provider_settings (provider_id, setting_key, setting_value, is_secret, updated_at) VALUES (?, ?, ?, 0, NOW())
                    ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = NOW()');
                foreach ($changed as $k => $v) {
                    $up->execute([$providerId, $k, rtrim(rtrim(number_format($v, 6, '.', ''), '0'), '.')]);
                }
                $this->audit($userId, $actor, 'map.settings.update', $providerId, [
                    'before' => array_intersect_key($before, $changed), 'after' => $changed,
                ], 'map_settings');
                $pdo->commit();
            } catch (\Throwable) {
                $pdo->rollBack();

                return $this->fail('Não foi possível salvar os parâmetros.', 500);
            }
        }

        return Response::json(['ok' => true, 'message' => $changed === [] ? 'Nada mudou.' : count($changed) . ' parâmetro(s) salvo(s).',
            'data' => ['power' => $this->powerParams($providerId), 'defaults' => $this->networkDefaults($providerId), 'changed' => array_keys($changed)]], 200, ['Cache-Control' => 'private, no-store']);
    }

    public function deleteLink(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;

        $id = $this->intOrNull($request->input('id'));
        $link = $id === null ? null : $this->mapRepository->findLink($providerId, $id);
        if ($link === null) {
            return $this->fail('Ligação não encontrada.', 404);
        }
        if (($conflict = $this->revisionConflict($request, $link)) !== null) {
            return $conflict;
        }

        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            [$actorKey, $actorLabel] = self::actor();
            $g = $this->history->begin($providerId, $actorKey, $actorLabel, 'link.delete', ($link['code'] ?? ('#' . $id)) . ' removido');
            $this->deleteLinkIn($providerId, $userId, $actor, $link, $g);
            $g->commit();
            $pdo->commit();
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível excluir a ligação.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['id' => $id]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * Exclui a ligação registrando antes as reservas e as ligações fibra a fibra que a cascata apagaria.
     *
     * @param array<string, mixed> $link
     */
    private function deleteLinkIn(int $providerId, ?int $userId, string $actor, array $link, \App\Infrastructure\Map\MapChangeGroup $g): void
    {
        $id = (int) $link['id'];
        foreach ($this->mapRepository->reservesOf($providerId, $id) as $r) {
            $g->touch('reserve', (int) $r['id']);
        }
        foreach ($this->mapRepository->fiberConnectionIdsOfLink($providerId, $id) as $fc) {
            $g->touch('fiberconn', $fc);
        }
        $g->touch('link', $id);
        // O registro completo vai para a auditoria na mesma transação do DELETE.
        $this->audit($userId, $actor, 'map.link.delete', $id, ['link' => $link], 'map_link');
        $this->mapRepository->deleteLink($providerId, $id);
    }

    /*
     * Ligação por porta (fase 1G). Regras, nesta ordem (422 salvo indicação):
     * - a porta pertence ao nó daquela ponta (e ao mesmo provedor);
     * - status 'defeito' não entra em ligação; 'reservada' entra, com aviso;
     * - ligação entre sites diferentes (ou site↔campo) só usa porta EXTERNA; porta interna só liga dentro do mesmo site;
     * - mídia × meio: PON e fibra só em ligação de fibra; RJ45 só em ethernet (cabo); SFP em fibra ou ethernet;
     *   ligação sem fio (radio) não usa porta;
     * - uma porta só pode estar em UMA ligação (409, indicando qual);
     * - ethernet com distância em linha reta > 100 m grava, mas devolve aviso em warnings[].
     * Na edição, cada ponta só pode ser trocada por outro nó do MESMO site da ponta atual (ex.: POP → OLT daquele POP);
     * inverter o sentido (from↔to, com as portas) é permitido. Trocar de site continua proibido.
     */
    private const PORT_MEDIA_BY_MEDIUM = ['fibra' => ['pon', 'fibra', 'sfp'], 'cabo' => ['rj45', 'sfp'], 'radio' => []];
    private const ETHERNET_MAX_M = 100.0;

    /**
     * @param array<string, mixed>|null $existing ligação atual (edição) ou null (criação)
     * @param list<string> $errors 422
     * @param list<string> $conflicts 409
     * @param list<string> $warnings gravam, mas o cliente mostra o aviso
     * @return array<string, mixed> campos prontos para gravar (na edição, pontas e portas sempre presentes)
     */
    private function validateLinkInput(Request $request, int $providerId, ?array $existing, array &$errors, array &$conflicts, array &$warnings): array
    {
        $creating = $existing === null;
        $fields = [];
        $has = static fn (string $key): bool => $request->input($key) !== null;

        // medium nunca vem do cliente: é derivado do tipo.
        if ($creating) {
            $type = trim((string) $request->input('link_type', ''));
            if (!isset(self::LINK_MEDIUMS[$type])) {
                $errors[] = 'Tipo de ligação inválido.';
                $type = '';
            }
            $fields['link_type'] = $type;
            $fields['medium'] = self::LINK_MEDIUMS[$type] ?? '';
            $from = $this->intOrNull($request->input('from_node_id'));
            $to = $this->intOrNull($request->input('to_node_id'));
            $medium = $fields['medium'];
        } else {
            $type = (string) $existing['link_type'];
            $newType = $has('link_type') ? trim((string) $request->input('link_type')) : $type;
            if ($newType !== $type) {
                // Fase A: backbone/distribuição/drop trocam entre si (mesmo meio); o resto exige recriar.
                $fiberKinds = ['backbone', 'distribuicao', 'drop'];
                if (in_array($type, $fiberKinds, true) && in_array($newType, $fiberKinds, true)) {
                    $fields['link_type'] = $newType;
                    $type = $newType;
                } else {
                    $errors[] = 'O tipo da ligação não pode ser alterado; exclua e crie a ligação de novo.';
                }
            }
            $from = $has('from_node_id') ? $this->intOrNull($request->input('from_node_id')) : $existing['from_node_id'];
            $to = $has('to_node_id') ? $this->intOrNull($request->input('to_node_id')) : $existing['to_node_id'];
            $medium = (string) $existing['medium'];
        }

        // Ponta solta (decisão 4): fibra pode ter uma ou as duas pontas sem nó, com coordenada própria.
        $coordIn = function (string $end) use ($request, $creating, $existing, &$errors): ?array {
            $hasLat = $request->input($end . '_lat') !== null;
            if (!$hasLat) {
                return !$creating && $existing[$end . '_lat'] !== null ? [(float) $existing[$end . '_lat'], (float) $existing[$end . '_lng']] : null;
            }
            $lat = $request->input($end . '_lat');
            $lng = $request->input($end . '_lng');
            if ($lat === '' || $lat === null) {
                return null;
            }
            if (!is_numeric($lat) || !is_numeric($lng) || abs((float) $lat) > 90 || abs((float) $lng) > 180) {
                $errors[] = 'Coordenada da ponta ' . ($end === 'from' ? 'A' : 'B') . ' inválida.';

                return null;
            }

            return [round((float) $lat, 7), round((float) $lng, 7)];
        };
        $looseFrom = $from === null ? $coordIn('from') : null;
        $looseTo = $to === null ? $coordIn('to') : null;
        $fromNode = $from === null ? null : $this->mapRepository->findNode($providerId, $from);
        $toNode = $to === null ? null : $this->mapRepository->findNode($providerId, $to);
        if (($from === null && $looseFrom === null) || ($to === null && $looseTo === null)) {
            $errors[] = 'Origem e destino são obrigatórios (elemento ou, no cabo de fibra, coordenada da ponta solta).';
        } elseif (($looseFrom !== null || $looseTo !== null) && ($medium !== 'fibra' || $type === 'cordao')) {
            $errors[] = 'Só cabo de fibra pode ter ponta solta.';
        } elseif ($from !== null && $from === $to) {
            $errors[] = 'Origem e destino devem ser elementos diferentes.';
        } elseif (($from !== null && $fromNode === null) || ($to !== null && $toNode === null)) {
            $errors[] = 'Origem ou destino não encontrado.';
        }
        if ($type === 'cordao' && $fromNode !== null && $toNode !== null && !$this->sameSite($providerId, (int) $fromNode['id'], (int) $toNode['id'])) {
            $errors[] = 'Cordão óptico liga dois itens do mesmo site ou da mesma caixa.';
        }
        // Trocar a ponta (fase A): pode ir para outra caixa/site; as portas da ponta trocada são revistas abaixo.
        $fields['from_node_id'] = $from;
        $fields['to_node_id'] = $to;
        $fields['from_lat'] = $looseFrom[0] ?? null;
        $fields['from_lng'] = $looseFrom[1] ?? null;
        $fields['to_lat'] = $looseTo[0] ?? null;
        $fields['to_lng'] = $looseTo[1] ?? null;

        // Portas: '' = sem porta. Na edição, porta não enviada acompanha o nó se ele continuar numa das pontas (ex.: inverter).
        $existingPorts = $creating ? [] : array_filter([(int) ($existing['from_node_id'] ?? 0) => $existing['from_port_id'], (int) ($existing['to_node_id'] ?? 0) => $existing['to_port_id']]);
        $internal = $fromNode !== null && $toNode !== null && $this->sameSite($providerId, (int) $fromNode['id'], (int) $toNode['id']);
        foreach (['from' => $fromNode, 'to' => $toNode] as $end => $endNode) {
            $key = $end . '_port_id';
            if ($has($key)) {
                $raw = trim((string) $request->input($key));
                $portId = $raw === '' ? null : $this->intOrNull($raw);
                if ($raw !== '' && $portId === null) {
                    $errors[] = 'Porta inválida.';
                }
            } else {
                $portId = $endNode === null ? null : ($existingPorts[(int) $endNode['id']] ?? null);
            }
            if ($endNode === null) {
                $portId = null;
            }
            $fields[$key] = $portId;
            if ($portId === null || $endNode === null) {
                continue;
            }

            $port = $this->mapRepository->findPort($providerId, $portId);
            $name = $port === null ? '' : $port['label'] . ' de ' . ($endNode['code'] ?? $endNode['name']);
            if ($port === null || $port['node_id'] !== (int) $endNode['id']) {
                $errors[] = 'A porta escolhida não pertence a "' . ($endNode['code'] ?? $endNode['name']) . '".';
                continue;
            }
            // Porta que já estava nesta ligação: status alterado depois não impede editar o resto do trecho.
            $kept = !$creating && in_array($portId, [$existing['from_port_id'], $existing['to_port_id']], true);
            if (!$kept && $port['status'] === 'defeito') {
                $errors[] = $name . ' está com defeito e não pode entrar em ligação.';
            } elseif (!$kept && $port['status'] === 'reservada') {
                $warnings[] = $name . ' está reservada.';
            }
            // D4: porta de DIO é a passagem entre dentro (cordão) e fora (cabo); aceita os dois lados.
            if (!$internal && !$port['is_external'] && $port['port_role'] !== 'dio') {
                $errors[] = $name . ' é interna: só liga dentro do mesmo site.';
            }
            if (!in_array((string) $port['media'], self::PORT_MEDIA_BY_MEDIUM[$medium] ?? [], true)) {
                $errors[] = $medium === 'radio'
                    ? 'Ligação sem fio não usa porta.'
                    : $name . ' (' . strtoupper((string) $port['media']) . ') não serve para ligação ' . ($medium === 'cabo' ? 'ethernet' : 'de fibra') . '.';
            }
            $users = $this->mapRepository->linksUsingPort($providerId, $portId, $creating ? null : (int) $existing['id']);
            if ($port['port_role'] === 'dio' && count($users) === 1) {
                // D4: porta de DIO = cordão interno (mesmo site) + cabo externo. Duas do mesmo lado não.
                $other = $users[0];
                $otherInternal = $other['from_node_id'] !== null && $other['to_node_id'] !== null && $this->sameSite($providerId, (int) $other['from_node_id'], (int) $other['to_node_id']);
                if ($otherInternal !== $internal) {
                    $users = [];
                }
            }
            if ($users !== []) {
                $conflicts[] = $name . ' já está em uso na ligação ' . ($users[0]['code'] ?? '#' . $users[0]['id']) . ($users[0]['label'] ? ' (' . $users[0]['label'] . ')' : '') . '.';
            }
        }

        if ($creating || $has('code')) {
            $code = trim((string) $request->input('code', ''));
            if (mb_strlen($code) > 60) {
                $errors[] = 'Código deve ter até 60 caracteres.';
            }
            $fields['code'] = $code === '' ? null : $code;
        }
        if ($creating || $has('description')) {
            $desc = trim((string) $request->input('description', ''));
            if (mb_strlen($desc) > 2000) {
                $errors[] = 'Descrição deve ter até 2000 caracteres.';
            }
            $fields['description'] = $desc === '' ? null : $desc;
        }
        if ($creating || $has('route_id')) {
            $raw = trim((string) $request->input('route_id', ''));
            $rid = $raw === '' ? null : $this->intOrNull($raw);
            if ($raw !== '' && ($rid === null || $this->history->snapshot($providerId, 'route', $rid) === null)) {
                $errors[] = 'Rota não encontrada.';
            }
            $fields['route_id'] = $rid;
        }

        if ($type === 'ethernet' && $fromNode !== null && $toNode !== null) {
            $meters = $this->straightMeters($providerId, $fromNode, $toNode);
            if ($meters !== null && $meters > self::ETHERNET_MAX_M) {
                $warnings[] = 'Ethernet com ' . number_format($meters, 0, ',', '.') . ' m em linha reta: acima do limite de 100 m do cabo.';
            }
        }

        if ($creating || $has('status')) {
            $status = trim((string) $request->input('status', 'normal'));
            if (!in_array($status, self::NODE_STATUSES, true)) {
                $errors[] = 'Status inválido.';
            }
            $fields['status'] = $status;
        }

        if ($creating || $has('lifecycle')) {
            $lifecycle = trim((string) $request->input('lifecycle', 'ativo'));
            if (!in_array($lifecycle, self::NODE_LIFECYCLES, true)) {
                $errors[] = 'Situação inválida (projeto, ativo ou desativado).';
            }
            $fields['lifecycle'] = $lifecycle;
        }

        if ($creating || $has('label')) {
            $label = trim((string) $request->input('label', ''));
            if (mb_strlen($label) > 120) {
                $errors[] = 'Rótulo deve ter até 120 caracteres.';
            }
            $fields['label'] = $label === '' ? null : $label;
        }

        if ($has('length_m')) {
            $raw = trim((string) $request->input('length_m'));
            if ($raw === '') {
                $fields['length_m'] = null;
            } elseif (!is_numeric($raw) || (float) $raw < 0 || (float) $raw > 99999999.99) {
                $errors[] = 'Comprimento inválido (metros, maior ou igual a zero).';
            } else {
                $fields['length_m'] = round((float) $raw, 2);
            }
        }

        if ($has('fiber_count')) {
            $raw = trim((string) $request->input('fiber_count'));
            if ($raw === '') {
                $fields['fiber_count'] = null;
            } elseif ($medium !== 'fibra') {
                $errors[] = 'Número de fibras só se aplica a ligações de fibra.';
            } elseif (preg_match('/^[0-9]{1,3}$/', $raw) !== 1 || (int) $raw < 1 || (int) $raw > 288) {
                $errors[] = 'Número de fibras inválido (1 a 288).';
            } else {
                $fields['fiber_count'] = (int) $raw;
            }
        }

        // Traçado (map_links.path_json): pontos intermediários + reservas técnicas + folga %. Vazio apaga (volta à reta).
        if ($has('path')) {
            $pathErrors = [];
            $path = MapPath::normalize($request->input('path'), $pathErrors);
            if ($pathErrors !== []) {
                array_push($errors, ...$pathErrors);
            } else {
                $fields['path_json'] = $path === null ? null : json_encode($path, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            }
        }

        if ($creating || $has('attrs')) {
            $attrs = $this->parseAttrs((string) $request->input('attrs', ''));
            if ($attrs === false) {
                $errors[] = 'Atributos inválidos (objeto JSON simples, só valores escalares, até 4 KB).';
            } else {
                $fields['attrs_json'] = $attrs;
            }
        }

        return $fields;
    }

    /**
     * Gestor (403) e CSRF do escopo "map" (419). Devolve [provider_id, user_id|null, login] ou a resposta de erro.
     *
     * @return array{0: int, 1: ?int, 2: string}|Response
     */
    private function guardWrite(Request $request): array|Response
    {
        $user = is_array($_SESSION['user'] ?? null) ? $_SESSION['user'] : [];
        $access = $this->localRepository->accessProfileForUser($user);

        if (!AccessControl::isGestor($access)) {
            return $this->fail('Acesso negado.', 403);
        }
        if (!Csrf::verify($request, 'map')) {
            return $this->fail('Sessão do mapa expirada. Recarregue a página.', 419);
        }
        $providerId = $this->localRepository->currentProviderId();
        if ($providerId === null) {
            return $this->fail('Provedor não configurado.', 500);
        }

        // Usuários vindos do MkAuth não têm linha em app_users: a autoria fica NULL.
        $userId = (int) ($user['id'] ?? 0);
        try {
            $userId = $userId > 0 && $this->mapRepository->userExists($providerId, $userId) ? $userId : 0;
        } catch (\Throwable) {
            $userId = 0;
        }

        return [$providerId, $userId > 0 ? $userId : null, (string) ($user['login'] ?? '')];
    }

    /**
     * @param list<string> $errors
     * @return array<string, mixed> campos prontos para gravar (na edição, só os enviados)
     */
    private function validateNodeInput(Request $request, int $providerId, ?int $selfId, bool $creating, array &$errors): array
    {
        $fields = [];
        $has = static fn (string $key): bool => $request->input($key) !== null;

        $existing = $selfId === null ? null : $this->mapRepository->findNode($providerId, $selfId);
        if ($creating) {
            $type = trim((string) $request->input('node_type', ''));
            if (!in_array($type, self::NODE_TYPES, true)) {
                $errors[] = 'Tipo de elemento inválido.';
            }
            $fields['node_type'] = $type;
        } else {
            $type = (string) ($existing['node_type'] ?? '');
            if ($has('node_type') && trim((string) $request->input('node_type')) !== $type) {
                $errors[] = 'O tipo do elemento não pode ser alterado.';
            }
        }
        $isEquipment = in_array($type, self::EQUIPMENT_TYPES, true);
        $isPassive = in_array($type, self::PASSIVE_TYPES, true);
        // CTO/CEO dentro de POP não têm coordenada própria: ficam no ponto do POP (como equipamento).
        $insideSite = in_array($type, self::FIELD_TYPES, true)
            && ($has('parent_node_id') ? trim((string) $request->input('parent_node_id')) !== '' : ($existing['parent_node_id'] ?? null) !== null);

        if ($creating || $has('name')) {
            $name = trim((string) $request->input('name', ''));
            if ($name === '' || mb_strlen($name) > 120) {
                $errors[] = 'Nome é obrigatório (até 120 caracteres).';
            }
            $fields['name'] = $name;
        }

        if ($creating || $has('code')) {
            $code = trim((string) $request->input('code', ''));
            if (mb_strlen($code) > 60) {
                $errors[] = 'Código deve ter até 60 caracteres.';
            }
            $fields['code'] = $code === '' ? null : $code;
        }

        if ($isEquipment || $isPassive || $insideSite) {
            // Equipamento e passivo (splitter/DIO) não têm posição própria: usam a do pai.
            if ($creating || $has('lat') || $has('lng') || ($existing !== null && ($existing['lat'] !== null || $existing['lng'] !== null))) {
                $fields['lat'] = null;
                $fields['lng'] = null;
            }
        }
        $needsCoord = !$creating && !$isEquipment && !$isPassive && !$insideSite && $existing !== null && $existing['lat'] === null;
        foreach ($isEquipment || $isPassive || $insideSite ? [] : ['lat' => 90.0, 'lng' => 180.0] as $key => $limit) {
            if ($needsCoord && !$has($key)) {
                $errors[] = 'Ao tirar do POP, informe a posição (lat/lng).';
                break;
            }
            if ($creating || $has($key)) {
                $raw = $request->input($key);
                if (!is_numeric($raw) || abs((float) $raw) > $limit) {
                    $errors[] = ($key === 'lat' ? 'Latitude' : 'Longitude') . ' inválida (entre -' . (int) $limit . ' e ' . (int) $limit . ').';
                } else {
                    $fields[$key] = round((float) $raw, 7);
                }
            }
        }

        if ($creating || $has('status')) {
            $status = trim((string) $request->input('status', 'normal'));
            if (!in_array($status, self::NODE_STATUSES, true)) {
                $errors[] = 'Status inválido.';
            }
            $fields['status'] = $status;
        }

        if ($creating || $has('lifecycle')) {
            $lifecycle = trim((string) $request->input('lifecycle', 'ativo'));
            if (!in_array($lifecycle, self::NODE_LIFECYCLES, true)) {
                $errors[] = 'Situação inválida (projeto, ativo ou desativado).';
            }
            $fields['lifecycle'] = $lifecycle;
        }

        if ($creating || $has('notes')) {
            $notes = trim((string) $request->input('notes', ''));
            if (mb_strlen($notes) > 2000) {
                $errors[] = 'Observação deve ter até 2000 caracteres.';
            }
            $fields['notes'] = $notes === '' ? null : $notes;
        }

        if ($creating || $has('parent_node_id')) {
            $rawParent = trim((string) $request->input('parent_node_id', ''));
            $parent = null;
            if ($rawParent !== '') {
                $parentId = $this->intOrNull($rawParent);
                $parent = $parentId === null ? null : $this->mapRepository->findNode($providerId, $parentId);
                if ($parent === null) {
                    $errors[] = 'Elemento pai não encontrado.';
                } elseif ($parentId === $selfId) {
                    $errors[] = 'Um elemento não pode estar dentro dele mesmo.';
                } elseif ($selfId !== null && in_array($parentId, $this->mapRepository->descendantIds($providerId, $selfId), true)) {
                    $errors[] = 'Elemento pai inválido (geraria um ciclo).';
                }
            }
            $parentType = (string) ($parent['node_type'] ?? '');

            if ($isPassive) {
                $allowed = self::PASSIVE_PARENTS[$type];
                if ($rawParent === '') {
                    $errors[] = ($type === 'dio' ? 'DIO precisa estar dentro de um POP ou torre.' : 'Splitter precisa estar dentro de um POP, torre, CEO ou CTO.');
                } elseif ($parent !== null && !in_array($parentType, $allowed, true)) {
                    $errors[] = ($type === 'dio' ? 'DIO só pode ficar dentro de um POP ou torre.' : 'Splitter só pode ficar dentro de um POP, torre, CEO ou CTO.');
                }
                // Mover de caixa/site com ligações deixaria as ligações apontando para outro lugar.
                if ($errors === [] && $existing !== null && $parent !== null && (int) $parent['id'] !== (int) $existing['parent_node_id']
                    && $this->mapRepository->deleteBlockers($providerId, (int) $existing['id'])['links'] !== []) {
                    $errors[] = 'Remova as ligações antes de mover o elemento para outro site/caixa.';
                }
            } elseif ($isEquipment) {
                if ($rawParent === '') {
                    $errors[] = 'Equipamento precisa estar dentro de um POP ou torre.';
                } elseif ($parent !== null && !in_array($parentType, self::CONTAINER_TYPES, true)) {
                    $errors[] = 'Equipamento só pode ficar dentro de um POP ou torre.';
                }
            } elseif ($type === 'tower') {
                if ($parent !== null && $parentType !== 'pop') {
                    $errors[] = 'Torre só pode ficar dentro de um POP.';
                }
            } elseif (in_array($type, self::FIELD_TYPES, true)) {
                // Fase A (decisão 5): CTO/CEO podem ser filhas de POP (item à parte, com diagrama próprio, no mesmo ponto).
                if ($parent !== null && $parentType !== 'pop') {
                    $errors[] = strtoupper($type) . ' só pode ficar dentro de um POP.';
                }
            } elseif ($rawParent !== '' && $type !== '') {
                $errors[] = ($type === 'pop' ? 'POP' : strtoupper($type)) . ' não pode ficar dentro de outro elemento.';
            }
            $fields['parent_node_id'] = $parent === null ? null : (int) $parent['id'];
        }

        if ($creating || $has('area_id')) {
            // Área (decisão 5): só site e caixa têm área própria; equipamento/passivo herdam a do site.
            $raw = trim((string) $request->input('area_id', ''));
            $aid = $raw === '' ? null : $this->intOrNull($raw);
            if ($raw !== '' && ($aid === null || $this->history->snapshot($providerId, 'area', $aid) === null)) {
                $errors[] = 'Área não encontrada.';
            }
            $fields['area_id'] = $isEquipment || $isPassive ? null : $aid;
        }

        if ($creating || $has('attrs')) {
            $attrs = $this->parseAttrs((string) $request->input('attrs', ''));
            if ($attrs === false) {
                $errors[] = 'Atributos inválidos (objeto JSON simples, só valores escalares, até 4 KB).';
            } else {
                $fields['attrs_json'] = $attrs;
                $decoded = is_string($attrs) ? json_decode($attrs, true) : null;
                if ($isPassive) {
                    $fields['attrs_json'] = $this->normalizePassiveAttrs($type, is_array($decoded) ? $decoded : [], $errors);
                }
                $hasDefaults = is_array($decoded) && (array_key_exists('tx_padrao_dbm', $decoded) || array_key_exists('max_clientes_padrao', $decoded));
                if ($hasDefaults && $type !== 'olt') {
                    $errors[] = 'Padrões de Tx e máximo de clientes só existem na OLT.';
                } elseif ($hasDefaults) {
                    // padrões da OLT: mesma faixa das portas; vazio apaga a chave
                    $norm = $this->powerAttrChanges(
                        static fn (string $k): mixed => array_key_exists($k, $decoded) ? $decoded[$k] : null,
                        ['tx_padrao_dbm', 'max_clientes_padrao'],
                        $errors
                    );
                    $fields['attrs_json'] = $this->mergeAttrs($decoded, $norm);
                }
            }
        }

        return $fields;
    }

    /**
     * Splitter exige attrs.razao do catálogo; DIO exige attrs.capacidade (inteiro da lista). Os valores são
     * normalizados (capacidade vira int) e as demais chaves ficam como estão.
     *
     * @param array<string, mixed> $attrs
     * @param list<string> $errors
     */
    private function normalizePassiveAttrs(string $type, array $attrs, array &$errors): ?string
    {
        if ($type === 'splitter') {
            $razao = isset($attrs['razao']) ? trim((string) $attrs['razao']) : '';
            if (!isset(self::SPLITTER_BALANCED[$razao]) && !in_array($razao, self::SPLITTER_UNBALANCED, true)) {
                $errors[] = 'Razão do splitter inválida (1x2, 1x4, 1x8, 1x16, 1x32, 1x64 ou ' . implode(', ', self::SPLITTER_UNBALANCED) . ').';
            }
            $attrs['razao'] = $razao;
        } else {
            $cap = $attrs['capacidade'] ?? null;
            if ((!is_int($cap) && !(is_string($cap) && preg_match('/^[0-9]{1,3}$/', $cap) === 1)) || !in_array((int) $cap, self::DIO_CAPACITIES, true)) {
                $errors[] = 'Capacidade do DIO inválida (' . implode(', ', self::DIO_CAPACITIES) . ').';
            } else {
                $attrs['capacidade'] = (int) $cap;
            }
        }

        return $attrs === [] ? null : json_encode($attrs, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /**
     * Saídas/entrada de um splitter pela razão: balanceado 1xN → N saídas; desbalanceado A/B → 2 saídas com percentual.
     *
     * @return list<array{role: string, num: int, label: string, attrs: ?string}>
     */
    private function splitterPortSpecs(string $razao): array
    {
        $specs = [['role' => 'spl_in', 'num' => 1, 'label' => 'Entrada', 'attrs' => null]];
        if (isset(self::SPLITTER_BALANCED[$razao])) {
            for ($i = 1; $i <= self::SPLITTER_BALANCED[$razao]; $i++) {
                $specs[] = ['role' => 'spl_out', 'num' => $i, 'label' => 'Saída ' . $i, 'attrs' => null];
            }
        } else {
            foreach (array_map('intval', explode('/', $razao)) as $i => $pct) {
                $specs[] = ['role' => 'spl_out', 'num' => $i + 1, 'label' => 'Saída ' . ($i + 1), 'attrs' => json_encode(['percentual' => $pct])];
            }
        }

        return $specs;
    }

    /**
     * Objeto JSON plano com valores escalares/nulos, até 4 KB. false se inválido; null se vazio.
     */
    private function parseAttrs(string $raw): string|false|null
    {
        $raw = trim($raw);
        if ($raw === '') {
            return null;
        }
        if (strlen($raw) > self::ATTRS_MAX_BYTES) {
            return false;
        }
        $decoded = json_decode($raw, true);
        if (!is_array($decoded) || ($decoded !== [] && array_is_list($decoded))) {
            return false;
        }
        foreach ($decoded as $key => $value) {
            if (!is_string($key) || $key === '' || strlen($key) > 60 || (!is_scalar($value) && $value !== null)) {
                return false;
            }
        }
        if ($decoded === []) {
            return null;
        }
        $encoded = json_encode($decoded, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return is_string($encoded) && strlen($encoded) <= self::ATTRS_MAX_BYTES ? $encoded : false;
    }

    private function intOrNull(mixed $value): ?int
    {
        $text = trim((string) $value);

        return preg_match('/^[1-9][0-9]{0,18}$/', $text) === 1 ? (int) $text : null;
    }

    /**
     * @param array<string, mixed> $context
     */
    private function audit(?int $userId, string $actor, string $action, int $entityId, array $context, string $entityType = 'map_node'): void
    {
        $this->localRepository->log(
            $userId,
            $actor,
            $action,
            $entityType,
            $entityId,
            $context,
            (string) ($_SERVER['REMOTE_ADDR'] ?? ''),
            substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255)
        );
    }

    private function fail(string $message, int $status): Response
    {
        return Response::json(['ok' => false, 'message' => $message], $status, ['Cache-Control' => 'private, no-store']);
    }


    /* ======================= Diagrama da caixa (A6) ======================= */

    private const LOCK_MINUTES = 5;
    private const DRAFT_DAYS = 30;
    private const SPLICES = ['fusao', 'conector', 'passante'];

    /** Caixa (CTO/CEO) do provedor ou null. @return array<string, mixed>|null */
    private function boxOrNull(int $providerId, mixed $raw): ?array
    {
        $id = $this->intOrNull($raw);
        $n = $id === null ? null : $this->mapRepository->findNode($providerId, $id);

        return $n !== null && in_array($n['node_type'], self::FIELD_TYPES, true) ? $n : null;
    }

    /** @return array<string, mixed>|null trava viva da caixa */
    private function lockOf(int $providerId, int $boxId): ?array
    {
        $st = $this->mapRepository->pdo()->prepare('SELECT actor_key, actor_label, token_hash, acquired_at, expires_at, expires_at > NOW() alive FROM map_diagram_locks WHERE provider_id = ? AND box_node_id = ?');
        $st->execute([$providerId, $boxId]);
        $r = $st->fetch();

        return is_array($r) && (int) $r['alive'] === 1 ? $r : null;
    }

    /** GET /api/mapa/diagrama?caixa=ID — layout publicado, trava, meu rascunho e as ligações da caixa. */
    public function diagramGet(Request $request): Response
    {
        [$canRead, $canEdit] = $this->mapAccess();
        if (!$canRead) {
            return $this->fail('Acesso negado.', 403);
        }
        $providerId = (int) $this->localRepository->currentProviderId();
        $box = $this->boxOrNull($providerId, $request->query('caixa'));
        if ($box === null) {
            return $this->fail('Caixa não encontrada.', 404);
        }
        $pdo = $this->mapRepository->pdo();
        // Retenção dos rascunhos (decisão 9): 30 dias.
        $pdo->prepare('DELETE FROM map_diagram_drafts WHERE provider_id = ? AND saved_at < NOW() - INTERVAL ' . self::DRAFT_DAYS . ' DAY')->execute([$providerId]);
        $st = $pdo->prepare('SELECT layout_json, revision, updated_by, updated_at FROM map_diagrams WHERE provider_id = ? AND box_node_id = ?');
        $st->execute([$providerId, $box['id']]);
        $d = $st->fetch() ?: null;
        [$actorKey] = self::actor();
        $lock = $this->lockOf($providerId, (int) $box['id']);
        $draft = null;
        if ($canEdit) {
            $st = $pdo->prepare('SELECT base_revision, payload_json, saved_at FROM map_diagram_drafts WHERE provider_id = ? AND box_node_id = ? AND actor_key = ?');
            $st->execute([$providerId, $box['id'], $actorKey]);
            $r = $st->fetch();
            $draft = is_array($r) ? ['base_revision' => (int) $r['base_revision'], 'payload' => json_decode((string) $r['payload_json'], true), 'saved_at' => $r['saved_at']] : null;
        }

        return Response::json(['ok' => true, 'data' => [
            'box_id' => (int) $box['id'],
            'layout' => $d ? json_decode((string) $d['layout_json'], true) : null,
            'revision' => $d ? (int) $d['revision'] : 0,
            'updated_by' => $d['updated_by'] ?? null, 'updated_at' => $d['updated_at'] ?? null,
            'lock' => $lock === null ? null : ['actor' => $lock['actor_key'], 'name' => $lock['actor_label'], 'since' => $lock['acquired_at'], 'expires' => $lock['expires_at'], 'mine' => $lock['actor_key'] === $actorKey],
            'draft' => $draft,
            'can_edit' => $canEdit,
        ]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * POST /api/mapa/diagrama/trava — acao=adquirir|renovar|liberar (decisão 9: 5 min, renovação a cada 30 s).
     * Adquirir devolve um token (só o hash fica no banco). Caixa travada por outra pessoa → 409 com nome e hora.
     */
    public function diagramLock(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        $providerId = $guard[0];
        $box = $this->boxOrNull($providerId, $request->input('caixa'));
        if ($box === null) {
            return $this->fail('Caixa não encontrada.', 404);
        }
        [$actorKey, $actorLabel] = self::actor();
        $action = (string) $request->input('acao', 'adquirir');
        $token = (string) $request->input('token', '');
        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            $st = $pdo->prepare('SELECT actor_key, actor_label, token_hash, acquired_at, expires_at, expires_at > NOW() alive FROM map_diagram_locks WHERE provider_id = ? AND box_node_id = ? FOR UPDATE');
            $st->execute([$providerId, $box['id']]);
            $cur = $st->fetch() ?: null;
            $alive = $cur !== null && (int) $cur['alive'] === 1;
            if ($action === 'liberar') {
                if ($cur !== null && $cur['actor_key'] === $actorKey && hash_equals((string) $cur['token_hash'], hash('sha256', $token))) {
                    $pdo->prepare('DELETE FROM map_diagram_locks WHERE provider_id = ? AND box_node_id = ?')->execute([$providerId, $box['id']]);
                }
                $pdo->commit();

                return Response::json(['ok' => true, 'data' => ['released' => true]], 200, ['Cache-Control' => 'private, no-store']);
            }
            if ($action === 'renovar') {
                if (!$alive || $cur['actor_key'] !== $actorKey || !hash_equals((string) $cur['token_hash'], hash('sha256', $token))) {
                    $pdo->rollBack();

                    return Response::json(['ok' => false, 'lost' => true, 'message' => 'A trava da caixa expirou ou foi assumida por outra pessoa: o diagrama ficou só leitura (o rascunho continua guardado).'], 409, ['Cache-Control' => 'private, no-store']);
                }
                $pdo->prepare('UPDATE map_diagram_locks SET expires_at = NOW() + INTERVAL ' . self::LOCK_MINUTES . ' MINUTE WHERE provider_id = ? AND box_node_id = ?')->execute([$providerId, $box['id']]);
                $pdo->commit();

                return Response::json(['ok' => true, 'data' => ['token' => $token]], 200, ['Cache-Control' => 'private, no-store']);
            }
            if ($alive && $cur['actor_key'] !== $actorKey) {
                $pdo->rollBack();

                return Response::json(['ok' => false, 'locked' => true, 'message' => ($cur['actor_label'] ?: $cur['actor_key']) . ' está editando desde ' . date('H:i', strtotime((string) $cur['acquired_at'])) . ': o diagrama abre só para leitura.',
                    'lock' => ['name' => $cur['actor_label'], 'since' => $cur['acquired_at'], 'expires' => $cur['expires_at']]], 409, ['Cache-Control' => 'private, no-store']);
            }
            $token = bin2hex(random_bytes(24));
            $pdo->prepare('REPLACE INTO map_diagram_locks (provider_id, box_node_id, actor_key, actor_label, token_hash, acquired_at, expires_at) VALUES (?, ?, ?, ?, ?, NOW(), NOW() + INTERVAL ' . self::LOCK_MINUTES . ' MINUTE)')
                ->execute([$providerId, $box['id'], $actorKey, $actorLabel, hash('sha256', $token)]);
            $pdo->commit();
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível travar a caixa.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['token' => $token, 'expires_in' => self::LOCK_MINUTES * 60]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /** POST /api/mapa/diagrama/rascunho — guarda (ou atualiza) o rascunho do PRÓPRIO usuário nesta caixa. */
    public function diagramDraft(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        $providerId = $guard[0];
        $box = $this->boxOrNull($providerId, $request->input('caixa'));
        if ($box === null) {
            return $this->fail('Caixa não encontrada.', 404);
        }
        $payload = (string) $request->input('payload', '');
        if (strlen($payload) > 500000 || !is_array(json_decode($payload, true))) {
            return $this->fail('Rascunho inválido.', 422);
        }
        [$actorKey] = self::actor();
        $this->mapRepository->pdo()->prepare('INSERT INTO map_diagram_drafts (provider_id, box_node_id, actor_key, base_revision, payload_json, saved_at) VALUES (?, ?, ?, ?, ?, NOW())
            ON DUPLICATE KEY UPDATE base_revision = VALUES(base_revision), payload_json = VALUES(payload_json), saved_at = NOW()')
            ->execute([$providerId, $box['id'], $actorKey, (int) $request->input('base_revision', 0), $payload]);

        return Response::json(['ok' => true, 'data' => ['saved_at' => date('Y-m-d H:i:s')]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /** POST /api/mapa/diagrama/rascunho/descartar — apaga SÓ o rascunho do próprio usuário (decisão 9). */
    public function diagramDiscard(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        $box = $this->boxOrNull($guard[0], $request->input('caixa'));
        if ($box === null) {
            return $this->fail('Caixa não encontrada.', 404);
        }
        [$actorKey] = self::actor();
        $this->mapRepository->pdo()->prepare('DELETE FROM map_diagram_drafts WHERE provider_id = ? AND box_node_id = ? AND actor_key = ?')->execute([$guard[0], $box['id'], $actorKey]);

        return Response::json(['ok' => true, 'data' => ['discarded' => true]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * POST /api/mapa/diagrama/salvar — publica o diagrama numa transação (trava válida + revisão-base atual, senão 409).
     * payload: {layout:{...}, splitters:[{key,id|null,razao}], conns:[{a,b,splice}]}, com pontas
     *   {t:'f', l:linkId, f:fibra} (fibra de cabo) | {t:'sp', s:key, r:'in'|'out', n} (porta de splitter) | {t:'p', p:portId}.
     * Persiste: splitters (criar/trocar razão/remover), cordões porta a porta (map_links 'cordao'), fibra a fibra
     * (map_fiber_connections) e a porta do cabo no mapa (a ponta do cabo na caixa passa a ser a porta do splitter
     * em que a fibra foi ligada; sem ligação, volta a passante) — assim a potência do mapa segue o diagrama.
     */
    public function diagramSave(Request $request): Response
    {
        $guard = $this->guardWrite($request);
        if ($guard instanceof Response) {
            return $guard;
        }
        [$providerId, $userId, $actor] = $guard;
        $box = $this->boxOrNull($providerId, $request->input('caixa'));
        if ($box === null) {
            return $this->fail('Caixa não encontrada.', 404);
        }
        $boxId = (int) $box['id'];
        $payload = json_decode((string) $request->input('payload', ''), true);
        if (!is_array($payload) || !is_array($payload['splitters'] ?? null) || !is_array($payload['conns'] ?? null)) {
            return $this->fail('Diagrama inválido.', 422);
        }
        [$actorKey, $actorLabel] = self::actor();
        $lock = $this->lockOf($providerId, $boxId);
        if ($lock === null || $lock['actor_key'] !== $actorKey || !hash_equals((string) $lock['token_hash'], hash('sha256', (string) $request->input('token', '')))) {
            return Response::json(['ok' => false, 'lost' => true, 'message' => 'Sem a trava da caixa (expirou ou outra pessoa assumiu): não foi salvo; o rascunho continua guardado.'], 409, ['Cache-Control' => 'private, no-store']);
        }
        $pdo = $this->mapRepository->pdo();
        $pdo->beginTransaction();
        try {
            $st = $pdo->prepare('SELECT revision FROM map_diagrams WHERE provider_id = ? AND box_node_id = ? FOR UPDATE');
            $st->execute([$providerId, $boxId]);
            $rev = (int) ($st->fetchColumn() ?: 0);
            if ((int) $request->input('base_revision', 0) !== $rev) {
                $pdo->rollBack();

                return Response::json(['ok' => false, 'conflict' => true, 'message' => 'O diagrama desta caixa foi salvo por outra pessoa depois que você abriu. Recarregue (seu rascunho continua guardado).'], 409, ['Cache-Control' => 'private, no-store']);
            }
            $g = $this->history->begin($providerId, $actorKey, $actorLabel, 'diagram.save', ($box['code'] ?? $box['name']) . ': diagrama salvo');
            $result = $this->applyDiagram($providerId, $userId, $actor, $box, $payload, $g);
            // splitters criados neste salvamento: a posição gravada passa da chave provisória (s:newN) para s:<id>
            $lay = is_array($payload['layout'] ?? null) ? $payload['layout'] : [];
            foreach ($result['keys'] as $k => $id) {
                $k = (string) $k;
                if (array_key_exists($k, $lay) && $k !== 's:' . $id) {
                    $lay['s:' . $id] = $lay[$k];
                    unset($lay[$k]);
                }
            }
            $layout = json_encode($lay === [] ? new \stdClass() : $lay, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $pdo->prepare('INSERT INTO map_diagrams (provider_id, box_node_id, layout_json, revision, updated_by, updated_at) VALUES (?, ?, ?, 1, ?, NOW())
                ON DUPLICATE KEY UPDATE layout_json = VALUES(layout_json), revision = revision + 1, updated_by = VALUES(updated_by), updated_at = NOW()')
                ->execute([$providerId, $boxId, $layout, $actorKey]);
            $pdo->prepare('DELETE FROM map_diagram_drafts WHERE provider_id = ? AND box_node_id = ? AND actor_key = ?')->execute([$providerId, $boxId, $actorKey]);
            $g->setSummary(($box['code'] ?? $box['name']) . ': diagrama salvo (' . $result['resumo'] . ')');
            $g->commit();
            $this->audit($userId, $actor, 'map.diagram.save', $boxId, ['resumo' => $result['resumo']]);
            $pdo->commit();
        } catch (\DomainException $e) {
            $pdo->rollBack();

            return $this->fail($e->getMessage(), 422);
        } catch (\Throwable $e) {
            $pdo->rollBack();

            return $this->fail('Não foi possível salvar o diagrama; nada foi gravado.', 500);
        }

        return Response::json(['ok' => true, 'data' => ['revision' => $rev + 1, 'keys' => $result['keys'], 'resumo' => $result['resumo']]], 200, ['Cache-Control' => 'private, no-store']);
    }

    /**
     * @param array<string, mixed> $box
     * @param array<string, mixed> $payload
     * @return array{keys: array<string, int>, resumo: string}
     */
    private function applyDiagram(int $providerId, ?int $userId, string $actor, array $box, array $payload, \App\Infrastructure\Map\MapChangeGroup $g): array
    {
        $boxId = (int) $box['id'];
        $pdo = $this->mapRepository->pdo();
        $cnt = ['spl+' => 0, 'spl-' => 0, 'cord' => 0, 'fibra' => 0];
        // ---- splitters ----
        $current = [];
        foreach ($this->mapRepository->idsWhere('map_nodes', $providerId, "parent_node_id = ? AND node_type = 'splitter'", [$boxId]) as $sid) {
            $current[$sid] = $this->mapRepository->findNode($providerId, $sid);
        }
        $keys = [];
        $keep = [];
        foreach ($payload['splitters'] as $sp) {
            $key = (string) ($sp['key'] ?? '');
            $razao = (string) ($sp['razao'] ?? '');
            if ($key === '' || (!isset(self::SPLITTER_BALANCED[$razao]) && !in_array($razao, self::SPLITTER_UNBALANCED, true))) {
                throw new \DomainException('Splitter com razão inválida no diagrama.');
            }
            $id = isset($sp['id']) && $sp['id'] !== null ? (int) $sp['id'] : null;
            if ($id !== null && isset($current[$id])) {
                $keys[$key] = $id;
                $keep[$id] = true;
                if (($current[$id]['attrs_json']['razao'] ?? '') !== $razao && $this->pluggedPortOf($current[$id]) !== null) {
                    // Rodada 4, item 5: splitter conectorizado troca de razão sem refazer nada (saídas 1..n mantidas, vínculos junto).
                    $this->dropBoxWiringOf($providerId, $id, $g, $boxId, $userId);
                    $this->resizePlugged($providerId, $userId, $actor, $current[$id], $razao, $g);
                    continue;
                }
                if (($current[$id]['attrs_json']['razao'] ?? '') !== $razao) {
                    $attrs = json_encode(array_merge(is_array($current[$id]['attrs_json']) ? $current[$id]['attrs_json'] : [], ['razao' => $razao]), JSON_UNESCAPED_UNICODE);
                    $e = [];
                    $req = new Request('POST', '/x', '', [], ['attrs' => $attrs]);
                    $fields = $this->validateNodeInput($req, $providerId, $id, false, $e);
                    $plan = $this->validatePortPlan($req, 'splitter', $fields, $e);
                    // As ligações da caixa que usam as portas dele são reescritas abaixo (payload): solta antes de regerar as portas.
                    $this->dropBoxWiringOf($providerId, $id, $g, $boxId, $userId);
                    $changes = $this->planPortChanges($providerId, $current[$id], $plan);
                    if ($e !== [] || $changes['busy'] !== []) {
                        throw new \DomainException('Não dá para trocar a razão de ' . $current[$id]['code'] . ': ' . ($e !== [] ? implode(' ', $e) : 'portas em uso.'));
                    }
                    $g->touch('node', $id);
                    $this->mapRepository->updateNode($providerId, $id, $userId, $fields);
                    $this->applyPortChanges($providerId, $userId, $actor, $this->mapRepository->findNode($providerId, $id), $changes, $g);
                }
                continue;
            }
            $attrs = ['razao' => $razao];
            if (isset($sp['plug']) && $sp['plug'] !== null && $sp['plug'] !== '') {
                $attrs += ['conectorizado' => true, 'porta_id' => $this->checkPlugPort($providerId, $box, (int) $sp['plug'], $payload['splitters'])];
            }
            $req = new Request('POST', '/x', '', [], ['node_type' => 'splitter', 'name' => 'Splitter ' . $razao . (isset($attrs['porta_id']) ? ' conectorizado' : ''), 'parent_node_id' => (string) $boxId, 'lifecycle' => $box['lifecycle'], 'attrs' => json_encode($attrs)]);
            $e = [];
            $fields = $this->validateNodeInput($req, $providerId, null, true, $e);
            $node = $this->createNodeIn($providerId, $userId, $actor, $fields, $this->validatePortPlan($req, 'splitter', $fields, $e), $g);
            $keys[$key] = (int) $node['id'];
            $cnt['spl+']++;
        }
        foreach ($current as $sid => $n) {
            if (isset($keep[$sid])) {
                continue;
            }
            foreach ($this->mapRepository->portsOfNode($providerId, $sid) as $p) {
                $this->assertNoClientOn($providerId, $p, 'Não dá para remover ' . ($n['code'] ?? 'o splitter'));
            }
            $this->dropBoxWiringOf($providerId, $sid, $g, $boxId, $userId);
            foreach ($this->mapRepository->portsOfNode($providerId, $sid) as $p) {
                $g->touch('port', (int) $p['id']);
            }
            $g->touch('node', $sid);
            $this->mapRepository->deleteNode($providerId, $sid);
            $cnt['spl-']++;
        }
        // ---- pontas ----
        $boxNodes = [$boxId, ...array_values($keys)];
        $cables = [];
        foreach ($this->mapRepository->idsWhere('map_links', $providerId, 'link_type <> \'cordao\' AND medium = \'fibra\' AND (from_node_id IN (' . implode(',', $boxNodes) . ') OR to_node_id IN (' . implode(',', $boxNodes) . '))', []) as $lid) {
            $cables[$lid] = $this->mapRepository->findLink($providerId, $lid);
        }
        $resolve = function (array $e) use ($providerId, $keys, $cables, $boxId): array {
            $t = $e['t'] ?? '';
            if ($t === 'f') {
                $l = $cables[(int) ($e['l'] ?? 0)] ?? null;
                $f = (int) ($e['f'] ?? 0);
                if ($l === null || $f < 1 || $f > (int) ($l['fiber_count'] ?? 1)) {
                    throw new \DomainException('Fibra inválida no diagrama (cabo que não chega nesta caixa ou número de fibra fora do cabo).');
                }

                return ['f', (int) $l['id'], $f];
            }
            if ($t === 'sp') {
                $sid = $keys[(string) ($e['s'] ?? '')] ?? null;
                if ($sid !== null && ($e['r'] ?? '') === 'in' && $this->pluggedPortOf($this->mapRepository->findNode($providerId, $sid)) !== null) {
                    throw new \DomainException('A entrada do splitter conectorizado é a própria porta onde ele está plugado.');
                }
                $port = null;
                foreach ($sid === null ? [] : $this->mapRepository->portsOfNode($providerId, $sid) as $p) {
                    if ((($e['r'] ?? '') === 'in' && $p['port_role'] === 'spl_in') || (($e['r'] ?? '') === 'out' && $p['port_role'] === 'spl_out' && (int) $p['port_num'] === (int) ($e['n'] ?? 0))) {
                        $port = (int) $p['id'];
                    }
                }
                if ($port === null) {
                    throw new \DomainException('Porta de splitter inválida no diagrama.');
                }

                return ['p', $port, $sid];
            }
            $p = $this->mapRepository->findPort($providerId, (int) ($e['p'] ?? 0));
            if ($p === null || (int) $p['node_id'] !== $boxId) {
                throw new \DomainException('Porta inválida no diagrama.');
            }

            return ['p', (int) $p['id'], $boxId];
        };
        $used = [];
        $want = ['cord' => [], 'fc' => []];
        foreach ($payload['conns'] as $c) {
            $a = $resolve((array) ($c['a'] ?? []));
            $b = $resolve((array) ($c['b'] ?? []));
            $ka = $a[0] . ':' . $a[1] . ($a[0] === 'f' ? ':' . $a[2] : '');
            $kb = $b[0] . ':' . $b[1] . ($b[0] === 'f' ? ':' . $b[2] : '');
            if ($ka === $kb) {
                throw new \DomainException('Ligação de um pino nele mesmo.');
            }
            foreach ([$ka, $kb] as $k) {
                if (isset($used[$k])) {
                    throw new \DomainException('Pino ligado duas vezes no diagrama.');
                }
                $used[$k] = true;
            }
            $splice = in_array($c['splice'] ?? 'fusao', self::SPLICES, true) ? $c['splice'] : 'fusao';
            [$x, $y] = strcmp($ka, $kb) <= 0 ? [$a, $b] : [$b, $a];
            if ($x[0] === 'p' && $y[0] === 'p') {
                $want['cord'][$x[1] . '-' . $y[1]] = [$x, $y];
            } else {
                $want['fc'][implode(':', $x) . '|' . implode(':', $y)] = [$x, $y, $splice];
            }
        }
        // ---- cordões (porta a porta, dentro da caixa) ----
        $inBox = implode(',', $boxNodes);
        foreach ($this->mapRepository->idsWhere('map_links', $providerId, "link_type = 'cordao' AND from_node_id IN ({$inBox}) AND to_node_id IN ({$inBox})", []) as $lid) {
            $l = $this->mapRepository->findLink($providerId, $lid);
            $k = min($l['from_port_id'], $l['to_port_id']) . '-' . max($l['from_port_id'], $l['to_port_id']);
            if (isset($want['cord'][$k])) {
                unset($want['cord'][$k]);
                continue;
            }
            $this->deleteLinkIn($providerId, $userId, $actor, $l, $g);
        }
        foreach ($want['cord'] as [$x, $y]) {
            $px = $this->mapRepository->findPort($providerId, $x[1]);
            $py = $this->mapRepository->findPort($providerId, $y[1]);
            // Sentido do cordão: saída → entrada quando der para saber (só informativo; a potência não depende dele).
            [$from, $to] = $px['port_role'] === 'spl_in' ? [$py, $px] : [$px, $py];
            foreach ([$from, $to] as $p) {
                if ($this->mapRepository->linksUsingPort($providerId, (int) $p['id']) !== []) {
                    throw new \DomainException($p['label'] . ' já está ligada a um cabo do mapa.');
                }
            }
            $this->createLinkIn($providerId, $userId, $actor, ['link_type' => 'cordao', 'medium' => 'fibra', 'code' => null, 'from_node_id' => (int) $from['node_id'], 'from_port_id' => (int) $from['id'],
                'to_node_id' => (int) $to['node_id'], 'to_port_id' => (int) $to['id'], 'status' => 'normal', 'lifecycle' => $box['lifecycle'], 'label' => null], $g);
            $cnt['cord']++;
        }
        // ---- fibra a fibra ----
        $existing = [];
        foreach ($this->mapRepository->idsWhere('map_fiber_connections', $providerId, 'box_node_id = ?', [$boxId]) as $fcId) {
            $row = $this->history->snapshot($providerId, 'fiberconn', $fcId);
            $ea = $row['a_link_id'] !== null ? ['f', (int) $row['a_link_id'], (int) $row['a_fiber']] : ['p', (int) $row['a_port_id']];
            $eb = $row['b_link_id'] !== null ? ['f', (int) $row['b_link_id'], (int) $row['b_fiber']] : ['p', (int) $row['b_port_id']];
            $ka = implode(':', $ea);
            $kb = implode(':', $eb);
            $existing[strcmp($ka, $kb) <= 0 ? $ka . '|' . $kb : $kb . '|' . $ka] = $row;
        }
        $norm = static fn (array $e): string => $e[0] === 'f' ? 'f:' . $e[1] . ':' . $e[2] : 'p:' . $e[1];
        $wantFc = [];
        foreach ($want['fc'] as [$x, $y, $splice]) {
            $wantFc[$norm($x) . '|' . $norm($y)] = [$x, $y, $splice];
        }
        foreach ($existing as $k => $row) {
            if (isset($wantFc[$k])) {
                if ($row['splice'] !== $wantFc[$k][2]) {
                    $g->touch('fiberconn', (int) $row['id']);
                    $pdo->prepare('UPDATE map_fiber_connections SET splice = ?, revision = revision + 1, updated_at = NOW() WHERE id = ?')->execute([$wantFc[$k][2], $row['id']]);
                }
                unset($wantFc[$k]);
                continue;
            }
            $g->touch('fiberconn', (int) $row['id']);
            $pdo->prepare('DELETE FROM map_fiber_connections WHERE id = ?')->execute([$row['id']]);
        }
        foreach ($wantFc as [$x, $y, $splice]) {
            $pdo->prepare('INSERT INTO map_fiber_connections (provider_id, box_node_id, a_link_id, a_fiber, a_port_id, b_link_id, b_fiber, b_port_id, splice, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())')
                ->execute([$providerId, $boxId, $x[0] === 'f' ? $x[1] : null, $x[0] === 'f' ? $x[2] : null, $x[0] === 'p' ? $x[1] : null, $y[0] === 'f' ? $y[1] : null, $y[0] === 'f' ? $y[2] : null, $y[0] === 'p' ? $y[1] : null, $splice]);
            $g->created('fiberconn', (int) $pdo->lastInsertId());
            $cnt['fibra']++;
        }
        // ---- porta do cabo no mapa acompanha o diagrama ----
        $portOfFiber = [];
        foreach ($want['fc'] as [$x, $y]) {
            foreach ([[$x, $y], [$y, $x]] as [$f, $p]) {
                if ($f[0] === 'f' && $p[0] === 'p' && isset($p[2]) && $p[2] !== $boxId) {
                    $port = $this->mapRepository->findPort($providerId, $p[1]);
                    // entrada de splitter tem prioridade (é por onde o sinal entra na caixa)
                    if (!isset($portOfFiber[$f[1]]) || $port['port_role'] === 'spl_in') {
                        $portOfFiber[$f[1]] = $port;
                    }
                }
            }
        }
        // Cabo ligado a uma porta sem fibra identificada ("fibra a definir" no diagrama): mantém a porta do cabo.
        foreach ((array) ($payload['cable_ports'] ?? []) as $cp) {
            $lid = (int) ($cp['l'] ?? 0);
            if (!isset($cables[$lid]) || isset($portOfFiber[$lid])) {
                continue;
            }
            $r = $resolve((array) ($cp['end'] ?? []));
            if ($r[0] === 'p') {
                $portOfFiber[$lid] = $this->mapRepository->findPort($providerId, $r[1]);
            }
        }
        foreach ($cables as $lid => $l) {
            foreach (['from', 'to'] as $side) {
                $nid = $l[$side . '_node_id'];
                if ($nid === null || !in_array($nid, $boxNodes, true)) {
                    continue;
                }
                $want1 = $portOfFiber[$lid] ?? null;
                $patch = null;
                if ($want1 !== null && (int) $l[$side . '_port_id'] !== (int) $want1['id']) {
                    $others = array_filter($this->mapRepository->linksUsingPort($providerId, (int) $want1['id'], $lid), static fn ($u) => $u['link_type'] !== 'cordao');
                    if ($others === []) {
                        $patch = [$side . '_node_id' => (int) $want1['node_id'], $side . '_port_id' => (int) $want1['id']];
                    }
                } elseif ($want1 === null && $nid !== $boxId) {
                    $patch = [$side . '_node_id' => $boxId, $side . '_port_id' => null];
                }
                if ($patch !== null) {
                    $g->touch('link', $lid);
                    $this->mapRepository->updateLink($providerId, $lid, $userId, $patch);
                }
            }
        }
        $parts = [];
        foreach (['spl+' => 'splitter(s) novo(s)', 'spl-' => 'splitter(s) removido(s)', 'cord' => 'cordão(ões) novo(s)', 'fibra' => 'ligação(ões) de fibra nova(s)'] as $k => $t) {
            if ($cnt[$k] > 0) {
                $parts[] = $cnt[$k] . ' ' . $t;
            }
        }

        return ['keys' => $keys, 'resumo' => $parts === [] ? 'sem mudança de ligação' : implode(', ', $parts)];
    }

    /**
     * Rodada 4, item 5: porta 'fo' onde o splitter conectorizado está plugado (attrs porta_id), ou null.
     *
     * @param array<string, mixed>|null $spl
     */
    private function pluggedPortOf(?array $spl): ?int
    {
        $a = is_array($spl['attrs_json'] ?? null) ? $spl['attrs_json'] : [];

        return !empty($a['conectorizado']) && isset($a['porta_id']) && is_numeric($a['porta_id']) ? (int) $a['porta_id'] : null;
    }

    /**
     * Porta de atendimento livre da própria CTO para plugar um splitter conectorizado (sem outro plug, sem ligação
     * externa, sem cliente direto). O cordão interno (alimentação do splitter da caixa) é o lado de dentro: pode.
     *
     * @param array<string, mixed> $box
     * @param array<int, mixed> $payloadSplitters
     */
    private function checkPlugPort(int $providerId, array $box, int $portId, array $payloadSplitters): int
    {
        $port = $this->mapRepository->findPort($providerId, $portId);
        if ($box['node_type'] !== 'cto' || $port === null || (int) $port['node_id'] !== (int) $box['id'] || $port['port_role'] !== 'fo') {
            throw new \DomainException('Splitter conectorizado só pluga em porta de atendimento da própria CTO.');
        }
        $n = 0;
        foreach ($payloadSplitters as $sp) {
            $n += is_array($sp) && (int) ($sp['plug'] ?? 0) === $portId ? 1 : 0;
        }
        foreach ($this->mapRepository->idsWhere('map_nodes', $providerId, "parent_node_id = ? AND node_type = 'splitter'", [(int) $box['id']]) as $sid) {
            $n += $this->pluggedPortOf($this->mapRepository->findNode($providerId, $sid)) === $portId ? 1 : 0;
        }
        if ($n > 1) {
            throw new \DomainException($port['label'] . ' já tem um splitter conectorizado plugado.');
        }
        $why = (new \App\Infrastructure\Net\CtoClientPorts($this->mapRepository->pdo()))->refusal($providerId, $box, $port);
        if ($why !== null) {
            throw new \DomainException($why);
        }
        $this->assertNoClientOn($providerId, $port, 'Não dá para plugar splitter em ' . $port['label'], true);

        return $portId;
    }

    /**
     * Vínculo de cliente na porta impede apagar/ocupar (a FK de client_network_bindings é RESTRICT, inclusive histórico).
     *
     * @param array<string, mixed> $port
     */
    private function assertNoClientOn(int $providerId, array $port, string $what, bool $activeOnly = false): void
    {
        try {
            $st = $this->mapRepository->pdo()->prepare('SELECT COUNT(*) FROM client_network_bindings WHERE provider_id = ? AND cto_port_id = ?' . ($activeOnly ? ' AND ativo = 1' : ''));
            $st->execute([$providerId, (int) $port['id']]);
            $n = (int) $st->fetchColumn();
        } catch (\PDOException) {
            return; // tabela de vínculos ainda não existe neste ambiente (migration 045)
        }
        if ($n > 0) {
            throw new \DomainException($what . ': ' . $port['label'] . ' tem cliente vinculado' . ($activeOnly ? '' : ' (ou histórico de vínculo)') . '. Mova o cliente antes.');
        }
    }

    /**
     * Troca a razão do splitter conectorizado mantendo as saídas que continuam existindo (e os clientes nelas):
     * acrescenta as que faltam, remove as excedentes (só sem cliente) e atualiza o percentual das desbalanceadas.
     *
     * @param array<string, mixed> $spl
     */
    private function resizePlugged(int $providerId, ?int $userId, string $actor, array $spl, string $razao, \App\Infrastructure\Map\MapChangeGroup $g): void
    {
        $sid = (int) $spl['id'];
        $want = [];
        foreach ($this->splitterPortSpecs($razao) as $spec) {
            $want[$spec['role'] . ':' . $spec['num']] = $spec;
        }
        $added = [];
        $removed = [];
        foreach ($this->mapRepository->portsOfNode($providerId, $sid) as $p) {
            $k = $p['port_role'] . ':' . $p['port_num'];
            if (!isset($want[$k])) {
                $this->assertNoClientOn($providerId, $p, 'Não dá para reduzir ' . ($spl['code'] ?? 'o splitter') . ' para ' . $razao);
                $g->touch('port', (int) $p['id']);
                $this->mapRepository->deletePort($providerId, (int) $p['id']);
                $removed[] = $p;
                continue;
            }
            $attrs = $want[$k]['attrs'];
            $cur = $p['attrs_json'] === null ? null : json_encode($p['attrs_json']);
            if ($attrs !== $cur || $p['label'] !== $want[$k]['label']) {
                $g->touch('port', (int) $p['id']);
                $this->mapRepository->updatePort($providerId, (int) $p['id'], $userId, ['attrs_json' => $attrs, 'label' => $want[$k]['label']]);
            }
            unset($want[$k]);
        }
        foreach ($want as $spec) {
            $pid = $this->mapRepository->createPort($providerId, $userId, $sid, $spec['role'], $spec['num'], $spec['label'], self::PORT_MEDIA[$spec['role']], true, $spec['attrs'] ?? null);
            $g->created('port', $pid);
            $added[] = $this->mapRepository->findPort($providerId, $pid);
        }
        $g->touch('node', $sid);
        $attrs = array_merge(is_array($spl['attrs_json']) ? $spl['attrs_json'] : [], ['razao' => $razao]);
        $this->mapRepository->updateNode($providerId, $sid, $userId, ['attrs_json' => json_encode($attrs, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'name' => 'Splitter ' . $razao . ' conectorizado']);
        $this->audit($userId, $actor, 'map.port.sync', $sid, ['added' => $added, 'removed' => $removed]);
    }

    /**
     * Antes de trocar a razão ou remover um splitter no diagrama: apaga os cordões e a fibra a fibra da caixa que usam
     * as portas dele e devolve à caixa (passante, sem porta) a ponta dos cabos que chegavam nele. O payload religa.
     */
    private function dropBoxWiringOf(int $providerId, int $splitterId, \App\Infrastructure\Map\MapChangeGroup $g, int $boxId, ?int $userId): void
    {
        foreach ($this->mapRepository->portsOfNode($providerId, $splitterId) as $p) {
            foreach ($this->mapRepository->linksUsingPort($providerId, (int) $p['id']) as $u) {
                if ($u['link_type'] === 'cordao') {
                    $this->deleteLinkIn($providerId, null, '', $this->mapRepository->findLink($providerId, (int) $u['id']), $g);
                    continue;
                }
                $g->touch('link', (int) $u['id']);
                $side = (int) ($this->mapRepository->findLink($providerId, (int) $u['id'])['from_port_id'] ?? 0) === (int) $p['id'] ? 'from' : 'to';
                $this->mapRepository->updateLink($providerId, (int) $u['id'], $userId, [$side . '_node_id' => $boxId, $side . '_port_id' => null]);
            }
            foreach ($this->mapRepository->idsWhere('map_fiber_connections', $providerId, 'a_port_id = ? OR b_port_id = ?', [(int) $p['id'], (int) $p['id']]) as $fc) {
                $g->touch('fiberconn', $fc);
                $this->mapRepository->pdo()->prepare('DELETE FROM map_fiber_connections WHERE id = ?')->execute([$fc]);
            }
        }
    }

    /** Arquivos do novo /mapa (fase A), servidos só para quem lê o mapa; lista fechada, sem caminho do cliente. */
    private const ASSETS = ['app.js' => 'application/javascript', 'power.js' => 'application/javascript', 'diagrama.js' => 'application/javascript', 'app.css' => 'text/css'];

    public function asset(Request $request): Response
    {
        $name = (string) $request->route('arquivo', '');
        $headers = ['Cache-Control' => 'private, no-store'];
        if (!$this->mapAccess()[0]) {
            return new Response('', 403, $headers);
        }
        if (!isset(self::ASSETS[$name])) {
            return new Response('', 404, $headers);
        }
        $body = file_get_contents(dirname(__DIR__, 2) . '/modules/isp_map/mapa/' . $name);

        return is_string($body) ? new Response($body, 200, $headers + ['Content-Type' => self::ASSETS[$name] . '; charset=UTF-8']) : new Response('', 404, $headers);
    }

    public function show(Request $request): Response
    {
        if (!$this->mapAccess()[0]) {
            Flash::set('error', 'Seu usuário não possui acesso ao mapa.');

            return Response::redirect('/dashboard');
        }

        // Rodada 4, item 8: /mapa abre dentro do layout do sistema (barra lateral + área de conteúdo); o mapa em si vem
        // num iframe do mesmo domínio em /mapa?embed=1 (CSS e atalhos isolados). Os parâmetros de link profundo passam adiante.
        if ($request->query('embed') !== '1') {
            $q = ['embed' => '1'];
            foreach (['no', 'lat', 'lng'] as $k) {
                $v = $request->query($k);
                if (is_string($v) && $v !== '' && strlen($v) < 32 && preg_match('/^-?[0-9.]+$/', $v) === 1) {
                    $q[$k] = $v;
                }
            }
            $user = is_array($_SESSION['user'] ?? null) ? $_SESSION['user'] : [];
            $access = $this->localRepository->accessProfileForUser($user);
            $user['access'] = $access;
            $html = (new \App\Core\View(dirname(__DIR__) . '/Views'))->render('map/shell', [
                'pageTitle' => 'Mapa', 'currentPath' => '/mapa', 'basePath' => $request->basePath(), 'appName' => 'ISP Auxiliar', 'user' => $user,
                'frameSrc' => Url::to('/mapa') . '?' . http_build_query($q),
            ]);

            return Response::html($html, 200, ['Cache-Control' => 'private, no-store']);
        }

        // Fase A: o /mapa é o front novo (decisão 1: mesma rota; o front antigo isp-network-map.html saiu, o git é o rollback).
        $file = dirname(__DIR__, 2) . '/modules/isp_map/mapa.html';
        $html = is_file($file) ? file_get_contents($file) : false;

        if (!is_string($html)) {
            return Response::html('Mapa indisponível.', 404);
        }

        $focus = $request->query('no');
        $qLat = $request->query('lat');
        $qLng = $request->query('lng');
        $pin = is_string($qLat) && is_string($qLng) && is_numeric($qLat) && is_numeric($qLng) && abs((float) $qLat) <= 90 && abs((float) $qLng) <= 180 ? ['lat' => (float) $qLat, 'lng' => (float) $qLng] : null;
        $config = json_encode(
            ['pin' => $pin, 'csrf' => Csrf::token('map'), 'api' => Url::to('/api/mapa'), 'home' => Url::to('/dashboard'), 'ctoFicha' => \App\Core\Features::enabled('net') ? Url::to('/rede-ctos/ficha') : null, 'focus' => is_string($focus) && ctype_digit($focus) && strlen($focus) < 16 ? (int) $focus : null],
            JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT
        );
        // links de dentro do mapa (ficha da CTO, início) abrem na janela de cima, fora do iframe
        $html = preg_replace('#</head>#i', '<base target="_top"><script>window.ISP_MAP=' . $config . ';</script></head>', $html, 1) ?? $html;
        $html = str_replace('"/mapa/js/', '"' . htmlspecialchars(Url::to('/mapa/js/'), ENT_QUOTES, 'UTF-8'), $html);

        return Response::html($html, 200, ['Cache-Control' => 'private, no-store']);
    }
}
