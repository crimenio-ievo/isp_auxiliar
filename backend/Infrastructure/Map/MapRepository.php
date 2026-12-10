<?php

declare(strict_types=1);

namespace App\Infrastructure\Map;

use App\Infrastructure\Database\Database;

/**
 * ISP Map: leitura da topologia (NODE -> PORT -> LINK) do provedor.
 */
final class MapRepository
{
    public function __construct(private Database $database)
    {
    }

    /**
     * @return array{nodes: list<array<string, mixed>>, ports: list<array<string, mixed>>, links: list<array<string, mixed>>}
     */
    public function topology(int $providerId): array
    {
        $pdo = $this->database->pdo();
        $params = ['provider_id' => $providerId];

        $nodes = $this->fetch($pdo, 'SELECT id, node_type, name, code, lat, lng, parent_node_id, area_id, status, lifecycle, attrs_json, equipment_id, notes, revision
             FROM map_nodes WHERE provider_id = :provider_id ORDER BY id', $params);
        $ports = $this->fetch($pdo, 'SELECT id, node_id, port_num, label, port_role, media, is_external, status, attrs_json, revision
             FROM map_ports WHERE provider_id = :provider_id ORDER BY node_id, port_role, port_num', $params);
        $links = $this->fetch($pdo, 'SELECT id, link_type, medium, code, from_node_id, to_node_id, from_port_id, to_port_id, from_lat, from_lng, to_lat, to_lng, status, lifecycle, label,
                    description, route_id, length_m, fiber_count, attrs_json, path_json, revision
             FROM map_links WHERE provider_id = :provider_id ORDER BY id', $params);

        return [
            'nodes' => array_map(fn (array $r): array => $this->normalize($r, ['id', 'parent_node_id', 'area_id', 'equipment_id', 'revision'], ['lat', 'lng'], ['attrs_json']), $nodes),
            'ports' => array_map(fn (array $r): array => $this->normalizePort($r), $ports),
            'links' => array_map(fn (array $r): array => $this->normalize($r, ['id', 'from_node_id', 'to_node_id', 'from_port_id', 'to_port_id', 'fiber_count', 'route_id', 'revision'], ['length_m', 'from_lat', 'from_lng', 'to_lat', 'to_lng'], ['attrs_json', 'path_json']), $links),
        ];
    }

    public function pdo(): \PDO
    {
        return $this->database->pdo();
    }

    public function database(): Database
    {
        return $this->database;
    }

    /**
     * @return array<string, mixed>|null
     */
    public function findNode(int $providerId, int $nodeId): ?array
    {
        $rows = $this->fetch(
            $this->database->pdo(),
            'SELECT id, node_type, name, code, lat, lng, parent_node_id, area_id, status, lifecycle, attrs_json, equipment_id, notes, revision
             FROM map_nodes WHERE id = :id AND provider_id = :provider_id',
            ['id' => $nodeId, 'provider_id' => $providerId]
        );

        return $rows === [] ? null : $this->normalize($rows[0], ['id', 'parent_node_id', 'area_id', 'equipment_id', 'revision'], ['lat', 'lng'], ['attrs_json']);
    }

    /**
     * @param array<string, mixed> $fields node_type, name, code, lat, lng, parent_node_id, status, attrs_json (string|null), notes
     */
    public function createNode(int $providerId, ?int $userId, array $fields): int
    {
        $pdo = $this->database->pdo();
        $statement = $pdo->prepare(
            'INSERT INTO map_nodes (provider_id, node_type, name, code, lat, lng, parent_node_id, area_id, status, lifecycle, attrs_json, notes,
                    created_by_user_id, updated_by_user_id, created_at, updated_at)
             VALUES (:provider_id, :node_type, :name, :code, :lat, :lng, :parent_node_id, :area_id, :status, :lifecycle, :attrs_json, :notes,
                    :user_id, :user_id2, NOW(), NOW())'
        );
        $statement->execute([
            'provider_id' => $providerId,
            'node_type' => $fields['node_type'],
            'name' => $fields['name'],
            'code' => $fields['code'] ?? null,
            'lat' => $fields['lat'],
            'lng' => $fields['lng'],
            'parent_node_id' => $fields['parent_node_id'] ?? null,
            'area_id' => $fields['area_id'] ?? null,
            'status' => $fields['status'],
            'lifecycle' => $fields['lifecycle'] ?? 'ativo',
            'attrs_json' => $fields['attrs_json'] ?? null,
            'notes' => $fields['notes'] ?? null,
            'user_id' => $userId,
            'user_id2' => $userId,
        ]);

        return (int) $pdo->lastInsertId();
    }

    /**
     * Atualiza só as colunas presentes em $fields (whitelist abaixo).
     *
     * @param array<string, mixed> $fields
     */
    public function updateNode(int $providerId, int $nodeId, ?int $userId, array $fields): void
    {
        $allowed = ['name', 'code', 'lat', 'lng', 'parent_node_id', 'area_id', 'status', 'lifecycle', 'attrs_json', 'notes'];
        $sets = [];
        $params = ['id' => $nodeId, 'provider_id' => $providerId, 'user_id' => $userId];
        foreach ($allowed as $column) {
            if (array_key_exists($column, $fields)) {
                $sets[] = "{$column} = :{$column}";
                $params[$column] = $fields[$column];
            }
        }
        $sets[] = 'updated_by_user_id = :user_id';
        $sets[] = 'updated_at = NOW()';
        $sets[] = 'revision = revision + 1';

        $this->database->pdo()
            ->prepare('UPDATE map_nodes SET ' . implode(', ', $sets) . ' WHERE id = :id AND provider_id = :provider_id')
            ->execute($params);
    }

    /**
     * Ids dos nós que descendem de $nodeId (para impedir ciclos de parent_node_id).
     *
     * @return list<int>
     */
    public function descendantIds(int $providerId, int $nodeId): array
    {
        $found = [];
        $frontier = [$nodeId];
        while ($frontier !== []) {
            $marks = implode(',', array_fill(0, count($frontier), '?'));
            $statement = $this->database->pdo()->prepare("SELECT id FROM map_nodes WHERE provider_id = ? AND parent_node_id IN ({$marks})");
            $statement->execute(array_merge([$providerId], $frontier));
            $frontier = array_values(array_diff(array_map('intval', $statement->fetchAll(\PDO::FETCH_COLUMN)), $found));
            $found = array_merge($found, $frontier);
        }

        return $found;
    }

    /**
     * O que impede a exclusão: nós filhos e ligações que usam o nó.
     *
     * @return array{children: list<array<string, mixed>>, links: list<array<string, mixed>>, clients: list<array<string, mixed>>}
     */
    public function deleteBlockers(int $providerId, int $nodeId): array
    {
        $pdo = $this->database->pdo();

        return [
            'children' => $this->fetch($pdo, 'SELECT id, name FROM map_nodes WHERE provider_id = :p AND parent_node_id = :n ORDER BY id', ['p' => $providerId, 'n' => $nodeId]),
            'links' => $this->fetch($pdo, 'SELECT id, label FROM map_links WHERE provider_id = :p AND (from_node_id = :n OR to_node_id = :n2) ORDER BY id', ['p' => $providerId, 'n' => $nodeId, 'n2' => $nodeId]),
            'clients' => $this->activeBindings($providerId, $nodeId),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    public function portsOfNode(int $providerId, int $nodeId): array
    {
        return $this->fetch($this->database->pdo(), 'SELECT * FROM map_ports WHERE provider_id = :p AND node_id = :n ORDER BY id', ['p' => $providerId, 'n' => $nodeId]);
    }

    /**
     * Clientes com vinculo ATIVO na CTO (client_network_bindings, quando a tabela existe).
     *
     * @return list<array<string, mixed>>
     */
    public function activeBindings(int $providerId, int $nodeId): array
    {
        try {
            return $this->fetch($this->database->pdo(), 'SELECT id, mkauth_login FROM client_network_bindings WHERE provider_id = :p AND cto_node_id = :n AND ativo = 1 ORDER BY id', ['p' => $providerId, 'n' => $nodeId]);
        } catch (\Throwable) {
            return [];
        }
    }

    /**
     * Vinculo ativo na porta (client_network_bindings, quando a tabela existe).
     *
     * @return array<string, mixed>|null
     */
    public function activeBindingOnPort(int $providerId, int $portId): ?array
    {
        try {
            $rows = $this->fetch($this->database->pdo(), 'SELECT id, mkauth_login, cliente_nome FROM client_network_bindings WHERE provider_id = :p AND cto_port_id = :n AND ativo = 1 LIMIT 1', ['p' => $providerId, 'n' => $portId]);
        } catch (\Throwable) {
            return null;
        }

        return $rows === [] ? null : $rows[0];
    }

    public function deleteNode(int $providerId, int $nodeId): void
    {
        // Historico (vinculos desativados) nao pode travar a exclusao da CTO: a trilha fica em audit_logs.
        try {
            $this->database->pdo()->prepare('DELETE FROM client_network_bindings WHERE provider_id = :p AND cto_node_id = :n AND ativo = 0')->execute(['p' => $providerId, 'n' => $nodeId]);
        } catch (\Throwable) {
            // tabela ainda nao existe neste ambiente
        }
        $this->database->pdo()
            ->prepare('DELETE FROM map_nodes WHERE id = :id AND provider_id = :provider_id')
            ->execute(['id' => $nodeId, 'provider_id' => $providerId]);
    }

    /**
     * @return array<string, mixed>|null
     */
    public function findLink(int $providerId, int $linkId): ?array
    {
        $rows = $this->fetch(
            $this->database->pdo(),
            'SELECT id, link_type, medium, code, from_node_id, to_node_id, from_port_id, to_port_id, from_lat, from_lng, to_lat, to_lng, status, lifecycle, label,
                    description, route_id, length_m, fiber_count, attrs_json, path_json, revision
             FROM map_links WHERE id = :id AND provider_id = :provider_id',
            ['id' => $linkId, 'provider_id' => $providerId]
        );

        return $rows === [] ? null : $this->normalize($rows[0], ['id', 'from_node_id', 'to_node_id', 'from_port_id', 'to_port_id', 'fiber_count', 'route_id', 'revision'], ['length_m', 'from_lat', 'from_lng', 'to_lat', 'to_lng'], ['attrs_json', 'path_json']);
    }

    /**
     * Duplicidade (decisão 5 do PLANO §12): vários cabos do mesmo tipo entre o mesmo par de nós só são permitidos se
     * usarem portas diferentes. Conflita quando a nova não tem porta em nenhuma das pontas e já existe outra do mesmo
     * tipo, no mesmo par (qualquer sentido), também sem porta nenhuma (indistinguíveis). Ponta solta nunca conflita.
     */
    public function linkDuplicate(int $providerId, ?int $nodeA, ?int $nodeB, string $linkType, ?int $portA, ?int $portB, ?int $exceptLinkId = null): bool
    {
        if ($nodeA === null || $nodeB === null || $portA !== null || $portB !== null) {
            return false;
        }
        // Só conflita com outro cabo do mesmo par/tipo que também não tem porta nenhuma (indistinguíveis).
        $rows = $this->fetch(
            $this->database->pdo(),
            'SELECT id FROM map_links WHERE provider_id = :p AND link_type = :t AND id <> :except AND from_port_id IS NULL AND to_port_id IS NULL
               AND ((from_node_id = :a AND to_node_id = :b) OR (from_node_id = :b2 AND to_node_id = :a2)) LIMIT 1',
            ['p' => $providerId, 't' => $linkType, 'except' => $exceptLinkId ?? 0, 'a' => $nodeA, 'b' => $nodeB, 'b2' => $nodeB, 'a2' => $nodeA]
        );

        return $rows !== [];
    }

    /**
     * Já existe ligação do mesmo tipo entre os dois nós, em qualquer sentido?
     */
    public function linkExists(int $providerId, int $nodeA, int $nodeB, string $linkType, ?int $exceptLinkId = null): bool
    {
        $rows = $this->fetch(
            $this->database->pdo(),
            'SELECT id FROM map_links WHERE provider_id = :p AND link_type = :t AND id <> :except
               AND ((from_node_id = :a AND to_node_id = :b) OR (from_node_id = :b2 AND to_node_id = :a2)) LIMIT 1',
            ['p' => $providerId, 't' => $linkType, 'except' => $exceptLinkId ?? 0, 'a' => $nodeA, 'b' => $nodeB, 'b2' => $nodeB, 'a2' => $nodeA]
        );

        return $rows !== [];
    }

    /**
     * @param array<string, mixed> $fields link_type, medium, from_node_id, to_node_id, status, label, length_m, fiber_count, attrs_json
     */
    public function createLink(int $providerId, ?int $userId, array $fields): int
    {
        $pdo = $this->database->pdo();
        $pdo->prepare(
            'INSERT INTO map_links (provider_id, link_type, medium, code, from_node_id, to_node_id, from_port_id, to_port_id, from_lat, from_lng, to_lat, to_lng,
                    status, lifecycle, label, description, route_id, length_m, fiber_count, attrs_json, path_json, created_by_user_id, updated_by_user_id, created_at, updated_at)
             VALUES (:provider_id, :link_type, :medium, :code, :from_node_id, :to_node_id, :from_port_id, :to_port_id, :from_lat, :from_lng, :to_lat, :to_lng,
                    :status, :lifecycle, :label, :description, :route_id, :length_m, :fiber_count, :attrs_json, :path_json,
                    :user_id, :user_id2, NOW(), NOW())'
        )->execute([
            'provider_id' => $providerId,
            'link_type' => $fields['link_type'],
            'medium' => $fields['medium'],
            'code' => $fields['code'] ?? null,
            'from_node_id' => $fields['from_node_id'],
            'to_node_id' => $fields['to_node_id'],
            'from_port_id' => $fields['from_port_id'] ?? null,
            'to_port_id' => $fields['to_port_id'] ?? null,
            'from_lat' => $fields['from_lat'] ?? null,
            'from_lng' => $fields['from_lng'] ?? null,
            'to_lat' => $fields['to_lat'] ?? null,
            'to_lng' => $fields['to_lng'] ?? null,
            'description' => $fields['description'] ?? null,
            'route_id' => $fields['route_id'] ?? null,
            'status' => $fields['status'],
            'lifecycle' => $fields['lifecycle'] ?? 'ativo',
            'label' => $fields['label'] ?? null,
            'length_m' => $fields['length_m'] ?? null,
            'fiber_count' => $fields['fiber_count'] ?? null,
            'attrs_json' => $fields['attrs_json'] ?? null,
            'path_json' => $fields['path_json'] ?? null,
            'user_id' => $userId,
            'user_id2' => $userId,
        ]);

        return (int) $pdo->lastInsertId();
    }

    /**
     * Atualiza só as colunas presentes em $fields (whitelist abaixo).
     *
     * @param array<string, mixed> $fields
     */
    public function updateLink(int $providerId, int $linkId, ?int $userId, array $fields): void
    {
        $allowed = ['link_type', 'from_node_id', 'to_node_id', 'from_port_id', 'to_port_id', 'from_lat', 'from_lng', 'to_lat', 'to_lng', 'status', 'lifecycle', 'label', 'code',
            'description', 'route_id', 'length_m', 'fiber_count', 'attrs_json', 'path_json'];
        $sets = [];
        $params = ['id' => $linkId, 'provider_id' => $providerId, 'user_id' => $userId];
        foreach ($allowed as $column) {
            if (array_key_exists($column, $fields)) {
                $sets[] = "{$column} = :{$column}";
                $params[$column] = $fields[$column];
            }
        }
        $sets[] = 'updated_by_user_id = :user_id';
        $sets[] = 'updated_at = NOW()';
        $sets[] = 'revision = revision + 1';

        $this->database->pdo()
            ->prepare('UPDATE map_links SET ' . implode(', ', $sets) . ' WHERE id = :id AND provider_id = :provider_id')
            ->execute($params);
    }

    /**
     * @return array<string, mixed>|null
     */
    public function findPort(int $providerId, int $portId): ?array
    {
        $rows = $this->fetch(
            $this->database->pdo(),
            'SELECT id, node_id, port_num, label, port_role, media, is_external, status, attrs_json, revision FROM map_ports WHERE id = :id AND provider_id = :p',
            ['id' => $portId, 'p' => $providerId]
        );

        return $rows === [] ? null : $this->normalizePort($rows[0]);
    }

    /**
     * Portas de uma família (port_role) do nó, em ordem de número.
     *
     * @return list<array<string, mixed>>
     */
    public function portsOfFamily(int $providerId, int $nodeId, string $role): array
    {
        $rows = $this->fetch(
            $this->database->pdo(),
            'SELECT id, node_id, port_num, label, port_role, media, is_external, status, attrs_json, revision FROM map_ports
             WHERE provider_id = :p AND node_id = :n AND port_role = :r ORDER BY port_num',
            ['p' => $providerId, 'n' => $nodeId, 'r' => $role]
        );

        return array_map(fn (array $r): array => $this->normalizePort($r), $rows);
    }

    public function createPort(int $providerId, ?int $userId, int $nodeId, string $role, int $num, string $label, string $media, bool $external, ?string $attrsJson = null): int
    {
        $pdo = $this->database->pdo();
        $pdo->prepare(
            'INSERT INTO map_ports (provider_id, node_id, port_num, label, port_role, media, is_external, status, attrs_json, created_by_user_id, updated_by_user_id, created_at, updated_at)
             VALUES (:p, :n, :num, :label, :role, :media, :ext, \'livre\', :attrs, :u, :u2, NOW(), NOW())'
        )->execute(['p' => $providerId, 'n' => $nodeId, 'num' => $num, 'label' => $label, 'role' => $role, 'media' => $media, 'ext' => $external ? 1 : 0, 'attrs' => $attrsJson, 'u' => $userId, 'u2' => $userId]);

        return (int) $pdo->lastInsertId();
    }

    /**
     * Atualiza só label, is_external, status e attrs_json (media deriva de port_role e não muda).
     *
     * @param array<string, mixed> $fields
     */
    public function updatePort(int $providerId, int $portId, ?int $userId, array $fields): void
    {
        $sets = [];
        $params = ['id' => $portId, 'p' => $providerId, 'u' => $userId];
        foreach (['label', 'is_external', 'status', 'attrs_json'] as $column) {
            if (array_key_exists($column, $fields)) {
                $sets[] = "{$column} = :{$column}";
                $params[$column] = $fields[$column];
            }
        }
        $sets[] = 'updated_by_user_id = :u';
        $sets[] = 'updated_at = NOW()';
        $sets[] = 'revision = revision + 1';

        $this->database->pdo()
            ->prepare('UPDATE map_ports SET ' . implode(', ', $sets) . ' WHERE id = :id AND provider_id = :p')
            ->execute($params);
    }

    public function deletePort(int $providerId, int $portId): void
    {
        try {
            $this->database->pdo()->prepare('UPDATE client_network_bindings SET cto_port_id = NULL WHERE provider_id = :p AND cto_port_id = :id AND ativo = 0')->execute(['id' => $portId, 'p' => $providerId]);
        } catch (\Throwable) {
            // tabela ainda nao existe neste ambiente
        }
        $this->database->pdo()
            ->prepare('DELETE FROM map_ports WHERE id = :id AND provider_id = :p')
            ->execute(['id' => $portId, 'p' => $providerId]);
    }

    /**
     * Ligação que usa a porta (em qualquer ponta), ignorando $exceptLinkId.
     *
     * @return array<string, mixed>|null
     */
    public function linkUsingPort(int $providerId, int $portId, ?int $exceptLinkId = null): ?array
    {
        $rows = $this->fetch(
            $this->database->pdo(),
            'SELECT id, label, from_node_id, to_node_id FROM map_links
             WHERE provider_id = :p AND id <> :except AND (from_port_id = :a OR to_port_id = :b) LIMIT 1',
            ['p' => $providerId, 'except' => $exceptLinkId ?? 0, 'a' => $portId, 'b' => $portId]
        );

        return $rows === [] ? null : $this->normalize($rows[0], ['id', 'from_node_id', 'to_node_id'], [], []);
    }

    /**
     * Todas as ligações que usam a porta (DIO aceita duas: cordão interno + cabo externo, decisão D4).
     *
     * @return list<array<string, mixed>>
     */
    public function linksUsingPort(int $providerId, int $portId, ?int $exceptLinkId = null): array
    {
        $rows = $this->fetch(
            $this->database->pdo(),
            'SELECT id, label, code, link_type, from_node_id, to_node_id FROM map_links
             WHERE provider_id = :p AND id <> :except AND (from_port_id = :a OR to_port_id = :b) ORDER BY id',
            ['p' => $providerId, 'except' => $exceptLinkId ?? 0, 'a' => $portId, 'b' => $portId]
        );

        return array_map(fn (array $r): array => $this->normalize($r, ['id', 'from_node_id', 'to_node_id'], [], []), $rows);
    }

    /**
     * Tabelas da fase A lidas junto com a topologia (rotas, áreas, reservas, fibra a fibra, medições, pendências).
     *
     * @return array<string, list<array<string, mixed>>>
     */
    /** Rodada 3, item 17: geometry_json pode ser {"pontos": [...], "cor": "#rrggbb"}; devolve lista + color. */
    private static function areaColorSplit(array $a): array
    {
        $g = $a['geometry_json'] ?? null;
        $a['color'] = null;
        if (is_array($g) && array_key_exists('pontos', $g)) {
            $a['color'] = isset($g['cor']) && is_string($g['cor']) ? $g['cor'] : null;
            $a['geometry_json'] = is_array($g['pontos']) && $g['pontos'] !== [] ? $g['pontos'] : null;
        }

        return $a;
    }

    public function extras(int $providerId): array
    {
        $pdo = $this->database->pdo();
        $p = ['p' => $providerId];

        try {
            // Só leitura: portas de CTO com cliente vinculado (ocupação no painel); a tabela de vínculos não é alterada.
            $bound = array_map('intval', array_column($this->fetch($pdo, 'SELECT DISTINCT cto_port_id FROM client_network_bindings WHERE provider_id = :p AND ativo = 1 AND cto_port_id IS NOT NULL', $p), 'cto_port_id'));
            // Rodada 3: quem está em cada porta (login do vínculo ativo e o nome que o vínculo já guardou; sem consultar o MkAuth).
            $portClients = array_map(static fn (array $r): array => ['port_id' => (int) $r['cto_port_id'], 'login' => (string) $r['mkauth_login'], 'nome' => $r['cliente_nome'] !== null ? (string) $r['cliente_nome'] : null],
                $this->fetch($pdo, 'SELECT cto_port_id, mkauth_login, cliente_nome FROM client_network_bindings WHERE provider_id = :p AND ativo = 1 AND cto_port_id IS NOT NULL ORDER BY cto_port_id, mkauth_login', $p));
        } catch (\Throwable) {
            $bound = [];
            $portClients = [];
        }

        // A5: média do RX das ONUs dos clientes vinculados a cada CTO (vínculo ativo + leitura da telemetria existente,
        // medida nos últimos 7 dias). SOMENTE LEITURA: não toca coleta, vínculos nem telemetria. Sem dado → ausente.
        $clientRx = [];
        try {
            foreach ($this->fetch($pdo, 'SELECT COALESCE(b.cto_node_id, mp.node_id) cto, ROUND(AVG(p.onu_rx_dbm), 2) avg_rx, COUNT(*) n, MAX(p.measured_at) at
                    FROM client_network_bindings b
                    JOIN net_onu_power p ON p.onu_id = b.onu_id
                    LEFT JOIN map_ports mp ON mp.id = b.cto_port_id
                    WHERE b.provider_id = :p AND b.ativo = 1 AND b.onu_id IS NOT NULL AND p.onu_rx_dbm IS NOT NULL
                      AND p.measured_at >= NOW() - INTERVAL 7 DAY AND COALESCE(b.cto_node_id, mp.node_id) IS NOT NULL
                    GROUP BY COALESCE(b.cto_node_id, mp.node_id)', $p) as $r) {
                $clientRx[(int) $r['cto']] = ['avg' => (float) $r['avg_rx'], 'n' => (int) $r['n'], 'at' => $r['at']];
            }
        } catch (\Throwable) {
            $clientRx = [];
        }

        return [
            'client_rx' => (object) $clientRx,
            'bound_ports' => $bound,
            'port_clients' => $portClients,
            'routes' => array_map(fn (array $r): array => $this->normalize($r, ['id', 'revision'], [], []),
                $this->fetch($pdo, 'SELECT id, code, name, color, description, revision FROM map_routes WHERE provider_id = :p ORDER BY code, id', $p)),
            'areas' => array_map(fn (array $r): array => self::areaColorSplit($this->normalize($r, ['id', 'parent_area_id', 'revision'], [], ['geometry_json'])),
                $this->fetch($pdo, 'SELECT id, parent_area_id, code, name, geometry_json, revision FROM map_areas WHERE provider_id = :p ORDER BY name, id', $p)),
            'reserves' => array_map(fn (array $r): array => $this->normalize($r, ['id', 'link_id', 'revision'], ['t', 'meters'], []),
                $this->fetch($pdo, 'SELECT id, link_id, t, meters, label, revision FROM map_link_reserves WHERE provider_id = :p ORDER BY link_id, id', $p)),
            'fiber_connections' => array_map(fn (array $r): array => $this->normalize($r, ['id', 'box_node_id', 'a_link_id', 'a_fiber', 'a_port_id', 'b_link_id', 'b_fiber', 'b_port_id', 'revision'], ['loss_db'], []),
                $this->fetch($pdo, 'SELECT id, box_node_id, a_link_id, a_fiber, a_port_id, b_link_id, b_fiber, b_port_id, splice, loss_db, revision FROM map_fiber_connections WHERE provider_id = :p ORDER BY id', $p)),
            'measurements' => array_map(fn (array $r): array => $this->normalize($r, ['id', 'node_id', 'port_id'], ['value_dbm'], []),
                $this->fetch($pdo, 'SELECT id, node_id, port_id, value_dbm, measured_on, note, actor_key, actor_label, created_at FROM map_measurements WHERE provider_id = :p ORDER BY node_id, measured_on DESC, id DESC', $p)),
            'issues' => array_map(fn (array $r): array => $this->normalize($r, ['id', 'node_id', 'link_id', 'revision'], [], []),
                $this->fetch($pdo, "SELECT id, node_id, link_id, kind, description, status, actor_key, actor_label, reported_at, resolved_by, resolved_at, resolution_note, revision
                    FROM map_field_issues WHERE provider_id = :p AND (status = 'aberta' OR resolved_at >= NOW() - INTERVAL 30 DAY) ORDER BY reported_at DESC, id DESC", $p)),
        ];
    }

    /** @return list<array<string, mixed>> */
    public function reservesOf(int $providerId, int $linkId): array
    {
        return array_map(fn (array $r): array => $this->normalize($r, ['id', 'link_id', 'revision'], ['t', 'meters'], []),
            $this->fetch($this->database->pdo(), 'SELECT id, link_id, t, meters, label, revision FROM map_link_reserves WHERE provider_id = :p AND link_id = :l ORDER BY id', ['p' => $providerId, 'l' => $linkId]));
    }

    public function reservesMeters(int $providerId, int $linkId): float
    {
        $st = $this->database->pdo()->prepare('SELECT COALESCE(SUM(meters), 0) FROM map_link_reserves WHERE provider_id = ? AND link_id = ?');
        $st->execute([$providerId, $linkId]);

        return (float) $st->fetchColumn();
    }

    /** @return list<int> */
    public function fiberConnectionIdsOfLink(int $providerId, int $linkId, ?int $boxId = null): array
    {
        $sql = 'SELECT id FROM map_fiber_connections WHERE provider_id = ? AND (a_link_id = ? OR b_link_id = ?)' . ($boxId !== null ? ' AND box_node_id = ?' : '');
        $st = $this->database->pdo()->prepare($sql);
        $st->execute($boxId !== null ? [$providerId, $linkId, $linkId, $boxId] : [$providerId, $linkId, $linkId]);

        return array_map('intval', $st->fetchAll(\PDO::FETCH_COLUMN));
    }

    /** @return list<int> */
    public function idsWhere(string $table, int $providerId, string $where, array $params): array
    {
        $st = $this->database->pdo()->prepare("SELECT id FROM {$table} WHERE provider_id = ? AND ({$where}) ORDER BY id");
        $st->execute([$providerId, ...$params]);

        return array_map('intval', $st->fetchAll(\PDO::FETCH_COLUMN));
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private function normalizePort(array $row): array
    {
        $row = $this->normalize($row, ['id', 'node_id', 'port_num', 'revision'], [], ['attrs_json']);
        $row['is_external'] = (bool) (int) ($row['is_external'] ?? 0);

        return $row;
    }

    public function deleteLink(int $providerId, int $linkId): void
    {
        $this->database->pdo()
            ->prepare('DELETE FROM map_links WHERE id = :id AND provider_id = :provider_id')
            ->execute(['id' => $linkId, 'provider_id' => $providerId]);
    }

    /**
     * Valores de provider_settings (só leitura) para as chaves pedidas.
     *
     * @param list<string> $keys
     * @return array<string, string>
     */
    public function settings(int $providerId, array $keys): array
    {
        $marks = implode(',', array_fill(0, count($keys), '?'));
        $statement = $this->database->pdo()->prepare("SELECT setting_key, setting_value FROM provider_settings WHERE provider_id = ? AND setting_key IN ({$marks})");
        $statement->execute(array_merge([$providerId], $keys));

        return array_map('strval', $statement->fetchAll(\PDO::FETCH_KEY_PAIR));
    }

    public function userExists(int $providerId, int $userId): bool
    {
        $rows = $this->fetch($this->database->pdo(), 'SELECT id FROM app_users WHERE id = :id AND (provider_id = :p OR provider_id IS NULL)', ['id' => $userId, 'p' => $providerId]);

        return $rows !== [];
    }

    /**
     * @param array<string, mixed> $params
     * @return list<array<string, mixed>>
     */
    private function fetch(\PDO $pdo, string $sql, array $params): array
    {
        $statement = $pdo->prepare($sql);
        $statement->execute($params);

        return $statement->fetchAll();
    }

    /**
     * @param array<string, mixed> $row
     * @param list<string> $ints
     * @param list<string> $floats
     * @param list<string> $jsons
     * @return array<string, mixed>
     */
    private function normalize(array $row, array $ints, array $floats, array $jsons): array
    {
        foreach ($ints as $key) {
            $row[$key] = ($row[$key] ?? null) === null ? null : (int) $row[$key];
        }
        foreach ($floats as $key) {
            $row[$key] = ($row[$key] ?? null) === null ? null : (float) $row[$key];
        }
        foreach ($jsons as $key) {
            $decoded = ($row[$key] ?? null) === null ? null : json_decode((string) $row[$key], true);
            $row[$key] = $decoded;
        }

        return $row;
    }
}
