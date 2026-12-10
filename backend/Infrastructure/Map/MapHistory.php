<?php

declare(strict_types=1);

namespace App\Infrastructure\Map;

use App\Infrastructure\Database\Database;

/**
 * Histórico do mapa com estado anterior (map_history) e desfazer.
 *
 * Uma ação do usuário = um grupo (group_id). Cada entidade tocada vira uma linha com o registro COMPLETO antes e
 * depois (SELECT *), inclusive path_json. Desfazer gera outro grupo (undo_of) e marca o original (undone_by);
 * nada é apagado do histórico.
 *
 * Uso no controller (dentro da transação da ação):
 *   $g = $history->begin($providerId, $actorKey, $actorLabel, 'node.update', 'CTO-001: nome');
 *   $g->touch('node', $id);   // ANTES de alterar/excluir (guarda o "antes")
 *   ... altera ...
 *   $g->created('node', $newId); // DEPOIS de criar (antes = null)
 *   $g->commit();             // grava as linhas com o "depois" lido do banco
 *
 * Desfazer (regras da decisão 8 do PLANO §12): só o grupo mais recente do próprio ator ainda não desfeito; recusa
 * se alguma entidade mudou depois (revision diferente do "depois" gravado, ou registro reaparecido/sumido) ou se
 * outra coisa depende dela (FK). Ordem de aplicação, para respeitar as chaves estrangeiras:
 *   1. apaga folhas criadas (porta, reserva, ligação fibra a fibra)  2. recria pais excluídos (nó, link, rota, área)
 *   3. recria folhas excluídas  4. volta o "antes" dos alterados (recria se a cascata apagou)  5. apaga pais criados.
 */
final class MapHistory
{
    public const TABLES = [
        'node' => 'map_nodes', 'port' => 'map_ports', 'link' => 'map_links', 'route' => 'map_routes', 'area' => 'map_areas',
        'reserve' => 'map_link_reserves', 'fiberconn' => 'map_fiber_connections', 'issue' => 'map_field_issues',
    ];
    private const LEAVES = ['port', 'reserve', 'fiberconn', 'issue'];
    private const GENERATED = ['code_key'];
    /** Ações que nunca entram no desfazer (append-only). */
    private const NOT_UNDOABLE = ['measure.create', 'issue.create', 'undo'];
    /** Edições de texto em sequência no mesmo campo, até este intervalo, viram uma entrada só. */
    public const MERGE_SECONDS = 90;

    public function __construct(private Database $database)
    {
    }

    public function pdo(): \PDO
    {
        return $this->database->pdo();
    }

    public function begin(int $providerId, string $actorKey, ?string $actorLabel, string $action, string $summary = ''): MapChangeGroup
    {
        return new MapChangeGroup($this, $providerId, $actorKey, $actorLabel, $action, mb_substr($summary, 0, 255));
    }

    /**
     * @return array<string, mixed>|null
     */
    public function snapshot(int $providerId, string $type, int $id): ?array
    {
        $table = self::TABLES[$type] ?? null;
        if ($table === null) {
            throw new \InvalidArgumentException('Entidade de histórico desconhecida: ' . $type);
        }
        $st = $this->pdo()->prepare("SELECT * FROM {$table} WHERE id = ? AND provider_id = ?");
        $st->execute([$id, $providerId]);
        $row = $st->fetch(\PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            return null;
        }
        foreach (self::GENERATED as $g) {
            unset($row[$g]);
        }

        return $row;
    }

    /**
     * Grava as linhas de um grupo. Se for edição de um único campo de texto, pelo mesmo ator, sobre a mesma entidade
     * e em seguida (MERGE_SECONDS) à última entrada dele ainda não desfeita, só atualiza o "depois" daquela entrada.
     *
     * @param list<array{type: string, id: int, before: ?array<string, mixed>, after: ?array<string, mixed>}> $rows
     */
    public function write(int $providerId, string $groupId, string $actorKey, ?string $actorLabel, string $action, string $summary, array $rows, ?string $undoOf = null): string
    {
        $pdo = $this->pdo();
        if ($undoOf === null && count($rows) === 1 && str_contains($action, ':')) {
            $last = $this->lastGroupOf($providerId, $actorKey);
            if ($last !== null && $last['action'] === $action && (int) $last['n'] === 1 && $last['undone_by'] === null
                && $last['entity_type'] === $rows[0]['type'] && (int) $last['entity_id'] === $rows[0]['id']
                && (time() - strtotime((string) $last['created_at'])) <= self::MERGE_SECONDS) {
                $pdo->prepare('UPDATE map_history SET after_json = ?, summary = ?, created_at = NOW(3) WHERE group_id = ?')
                    ->execute([$this->encode($rows[0]['after']), $summary, $last['group_id']]);

                return (string) $last['group_id'];
            }
        }
        $st = $pdo->prepare('INSERT INTO map_history (provider_id, group_id, seq, actor_key, actor_label, action, summary, entity_type, entity_id,
                before_json, after_json, undo_of, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(3))');
        foreach ($rows as $i => $r) {
            $st->execute([$providerId, $groupId, $i, $actorKey, $actorLabel, $action, $summary, $r['type'], $r['id'],
                $this->encode($r['before']), $this->encode($r['after']), $undoOf]);
        }

        return $groupId;
    }

    /**
     * Último grupo do ator (qualquer ação), com a contagem de linhas.
     *
     * @return array<string, mixed>|null
     */
    private function lastGroupOf(int $providerId, string $actorKey): ?array
    {
        $st = $this->pdo()->prepare('SELECT group_id, action, undone_by, entity_type, entity_id, created_at,
                (SELECT COUNT(*) FROM map_history h2 WHERE h2.group_id = h.group_id) n
            FROM map_history h WHERE provider_id = ? AND actor_key = ? ORDER BY id DESC LIMIT 1');
        $st->execute([$providerId, $actorKey]);
        $row = $st->fetch(\PDO::FETCH_ASSOC);

        return is_array($row) ? $row : null;
    }

    /**
     * Grupos que o ator pode desfazer, do mais recente para o mais antigo (só o primeiro é desfeito de cada vez).
     *
     * @return list<array<string, mixed>>
     */
    public function undoableGroups(int $providerId, string $actorKey, int $limit = 50): array
    {
        $marks = implode(',', array_fill(0, count(self::NOT_UNDOABLE), '?'));
        $st = $this->pdo()->prepare("SELECT group_id, MIN(action) action, MIN(summary) summary, MAX(created_at) created_at, MAX(id) last_id
            FROM map_history WHERE provider_id = ? AND actor_key = ? AND undone_by IS NULL AND undo_of IS NULL AND action NOT IN ({$marks})
              AND created_at >= NOW() - INTERVAL 30 DAY
            GROUP BY group_id ORDER BY last_id DESC LIMIT " . max(1, min(200, $limit)));
        $st->execute(array_merge([$providerId, $actorKey], self::NOT_UNDOABLE));

        return $st->fetchAll(\PDO::FETCH_ASSOC);
    }

    /**
     * Histórico de uma entidade (para o "Registro" do painel), mais recente primeiro.
     *
     * @return list<array<string, mixed>>
     */
    public function ofEntity(int $providerId, string $type, int $id, int $limit = 20): array
    {
        $st = $this->pdo()->prepare('SELECT id, group_id, actor_key, actor_label, action, summary, created_at, undo_of, undone_by
            FROM map_history WHERE provider_id = ? AND entity_type = ? AND entity_id = ? ORDER BY id DESC LIMIT ' . max(1, min(100, $limit)));
        $st->execute([$providerId, $type, $id]);

        return $st->fetchAll(\PDO::FETCH_ASSOC);
    }

    /**
     * Desfaz o grupo mais recente do ator (ou confere que $groupId é ele). Deve ser chamado dentro de transação.
     *
     * @return array{ok: bool, message: string, group?: string, undo_group?: string, entities?: list<array{type: string, id: int}>}
     */
    public function undo(int $providerId, string $actorKey, ?string $actorLabel, ?string $groupId = null): array
    {
        $groups = $this->undoableGroups($providerId, $actorKey, 1);
        if ($groups === []) {
            return ['ok' => false, 'message' => 'Nada para desfazer.'];
        }
        $target = (string) $groups[0]['group_id'];
        if ($groupId !== null && $groupId !== '' && $groupId !== $target) {
            return ['ok' => false, 'message' => 'Só é possível desfazer a sua alteração mais recente primeiro.'];
        }

        return $this->reverse($providerId, $actorKey, $actorLabel, $target, false);
    }

    /**
     * Desfazer que o ator ainda pode refazer: o desfazer (action 'undo') mais recente dele, não refeito, e só se
     * ele não fez nenhuma alteração nova depois (alteração nova descarta o "refazer", como em qualquer editor).
     *
     * @return array<string, mixed>|null
     */
    public function redoableGroup(int $providerId, string $actorKey): ?array
    {
        $st = $this->pdo()->prepare("SELECT group_id, MIN(summary) summary, MAX(id) last_id FROM map_history
            WHERE provider_id = ? AND actor_key = ? AND action = 'undo' AND undone_by IS NULL AND created_at >= NOW() - INTERVAL 30 DAY
            GROUP BY group_id ORDER BY last_id DESC LIMIT 1");
        $st->execute([$providerId, $actorKey]);
        $row = $st->fetch(\PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            return null;
        }
        $marks = implode(',', array_fill(0, count(self::NOT_UNDOABLE) + 1, '?'));
        $fresh = $this->pdo()->prepare("SELECT MAX(id) FROM map_history WHERE provider_id = ? AND actor_key = ? AND action NOT IN ({$marks})");
        $fresh->execute(array_merge([$providerId, $actorKey], self::NOT_UNDOABLE, ['redo']));
        $last = $fresh->fetchColumn();

        return $last !== null && $last !== false && (int) $last > (int) $row['last_id'] ? null : $row;
    }

    /**
     * Refazer = desfazer o desfazer mais recente do ator, com as mesmas checagens de conflito. O grupo novo ('redo')
     * entra na pilha de desfazer normal; o desfazer refeito fica marcado (undone_by) e não é refeito de novo.
     *
     * @return array{ok: bool, message: string, group?: string, undo_group?: string, entities?: list<array{type: string, id: int}>}
     */
    public function redo(int $providerId, string $actorKey, ?string $actorLabel, ?string $groupId = null): array
    {
        $g = $this->redoableGroup($providerId, $actorKey);
        if ($g === null) {
            return ['ok' => false, 'message' => 'Nada para refazer.'];
        }
        $target = (string) $g['group_id'];
        if ($groupId !== null && $groupId !== '' && $groupId !== $target) {
            return ['ok' => false, 'message' => 'Só é possível refazer o seu desfazer mais recente primeiro.'];
        }

        return $this->reverse($providerId, $actorKey, $actorLabel, $target, true);
    }

    /** Aplica o "antes" de cada linha do grupo $target (pré-checando conflitos) e grava o grupo inverso. */
    private function reverse(int $providerId, string $actorKey, ?string $actorLabel, string $target, bool $redo): array
    {
        $st = $this->pdo()->prepare('SELECT * FROM map_history WHERE group_id = ? AND provider_id = ? ORDER BY seq');
        $st->execute([$target, $providerId]);
        $rows = $st->fetchAll(\PDO::FETCH_ASSOC);
        $maxId = max(array_map(static fn (array $r): int => (int) $r['id'], $rows));

        // Pré-checagem: nada mudou depois e ninguém alterou as mesmas entidades depois.
        foreach ($rows as $r) {
            $type = (string) $r['entity_type'];
            $id = (int) $r['entity_id'];
            $after = $this->decode($r['after_json']);
            $now = $this->snapshot($providerId, $type, $id);
            $label = $this->label($type, $after ?? $this->decode($r['before_json']), $id);
            if ($after === null && $now !== null) {
                return ['ok' => false, 'message' => "Não dá para desfazer: {$label} foi recriado depois."];
            }
            if ($after !== null && $now === null) {
                return ['ok' => false, 'message' => "Não dá para desfazer: {$label} foi excluído depois."];
            }
            // Conteúdo igual ao "depois" (fora revisão/carimbos): desfazeres anteriores mudam a revisão, não o estado.
            if ($after !== null && $this->content($now) !== $this->content($after)) {
                return ['ok' => false, 'message' => "Não dá para desfazer: {$label} foi alterado depois."];
            }
            // No refazer, os refazeres anteriores do próprio ator fazem parte da mesma cadeia (não são "alteração posterior").
            $later = $this->pdo()->prepare('SELECT COUNT(*) FROM map_history WHERE provider_id = ? AND entity_type = ? AND entity_id = ? AND id > ? AND undone_by IS NULL AND undo_of IS NULL'
                . ($redo ? " AND NOT (actor_key = ? AND action = 'redo')" : ''));
            $later->execute($redo ? [$providerId, $type, $id, $maxId, $actorKey] : [$providerId, $type, $id, $maxId]);
            if ((int) $later->fetchColumn() > 0) {
                return ['ok' => false, 'message' => "Não dá para desfazer: há alteração posterior em {$label}."];
            }
        }

        $created = $deleted = $updated = [];
        foreach ($rows as $r) {
            $before = $this->decode($r['before_json']);
            $after = $this->decode($r['after_json']);
            $item = ['type' => (string) $r['entity_type'], 'id' => (int) $r['entity_id'], 'before' => $before, 'after' => $after];
            if ($before === null && $after !== null) {
                $created[] = $item;
            } elseif ($before !== null && $after === null) {
                $deleted[] = $item;
            } elseif ($before !== null) {
                $updated[] = $item;
            }
        }
        $isLeaf = static fn (array $i): bool => in_array($i['type'], self::LEAVES, true);

        $undoGroup = bin2hex(random_bytes(16));
        $log = [];
        $touch = function (array $i, callable $fn) use ($providerId, &$log): void {
            $before = $this->snapshot($providerId, $i['type'], $i['id']);
            $fn();
            $log[] = ['type' => $i['type'], 'id' => $i['id'], 'before' => $before, 'after' => $this->snapshot($providerId, $i['type'], $i['id'])];
        };
        try {
            $groupLinks = array_map(static fn (array $i): int => $i['id'], array_filter([...$created, ...$updated], static fn (array $i): bool => $i['type'] === 'link'));
            foreach (array_reverse(array_filter($created, $isLeaf)) as $i) {
                $this->assertLeafFree($providerId, $i, $groupLinks);
                $touch($i, fn () => $this->deleteRow($providerId, $i['type'], $i['id']));
            }
            foreach (array_reverse(array_filter($deleted, fn ($i) => !$isLeaf($i))) as $i) {
                $touch($i, fn () => $this->insertRow($i['type'], $i['before']));
            }
            foreach (array_reverse(array_filter($deleted, $isLeaf)) as $i) {
                $touch($i, fn () => $this->insertRow($i['type'], $i['before']));
            }
            foreach ($updated as $i) {
                $touch($i, fn () => $this->restoreRow($providerId, $i['type'], $i['before']));
            }
            foreach (array_reverse(array_filter($created, fn ($i) => !$isLeaf($i))) as $i) {
                $touch($i, fn () => $this->deleteRow($providerId, $i['type'], $i['id']));
            }
        } catch (\PDOException $e) {
            throw new \DomainException('Não dá para desfazer: outro item do mapa depende desta alteração.', 0, $e);
        }

        $base = (string) ($rows[0]['summary'] ?: $rows[0]['action']);
        $base = (string) preg_replace('/^(desfeito|refeito): /u', '', $base);
        $summary = ($redo ? 'refeito: ' : 'desfeito: ') . $base;
        $this->write($providerId, $undoGroup, $actorKey, $actorLabel, $redo ? 'redo' : 'undo', $summary, $log, $redo ? null : $target);
        $this->pdo()->prepare('UPDATE map_history SET undone_by = ? WHERE group_id = ?')->execute([$undoGroup, $target]);

        return ['ok' => true, 'message' => ucfirst($summary) . '.', 'group' => $target, 'undo_group' => $undoGroup,
            'entities' => array_map(static fn (array $l): array => ['type' => $l['type'], 'id' => $l['id']], $log)];
    }

    /** Porta/reserva criada só sai se ninguém de fora do grupo a usa (FK SET NULL apagaria em silêncio). */
    /** @param list<int> $groupLinks ligações do próprio grupo (serão restauradas/excluídas junto) */
    private function assertLeafFree(int $providerId, array $item, array $groupLinks = []): void
    {
        if ($item['type'] !== 'port') {
            return;
        }
        $not = $groupLinks === [] ? '' : ' AND id NOT IN (' . implode(',', array_map('intval', $groupLinks)) . ')';
        $st = $this->pdo()->prepare('SELECT COUNT(*) FROM map_links WHERE provider_id = ? AND (from_port_id = ? OR to_port_id = ?)' . $not);
        $st->execute([$providerId, $item['id'], $item['id']]);
        $st2 = $this->pdo()->prepare('SELECT COUNT(*) FROM map_fiber_connections WHERE provider_id = ? AND (a_port_id = ? OR b_port_id = ?)');
        $st2->execute([$providerId, $item['id'], $item['id']]);
        if ((int) $st->fetchColumn() > 0 || (int) $st2->fetchColumn() > 0) {
            throw new \DomainException('Não dá para desfazer: uma porta criada nesta alteração já está em uso.');
        }
    }

    private function deleteRow(int $providerId, string $type, int $id): void
    {
        $this->pdo()->prepare('DELETE FROM ' . self::TABLES[$type] . ' WHERE id = ? AND provider_id = ?')->execute([$id, $providerId]);
    }

    /** @param array<string, mixed> $row */
    private function insertRow(string $type, array $row): void
    {
        $row['revision'] = isset($row['revision']) ? (int) $row['revision'] + 1 : null;
        if ($row['revision'] === null) {
            unset($row['revision']);
        }
        $cols = array_keys($row);
        $sql = 'INSERT INTO ' . self::TABLES[$type] . ' (' . implode(', ', $cols) . ') VALUES (' . implode(', ', array_fill(0, count($cols), '?')) . ')';
        $this->pdo()->prepare($sql)->execute(array_values($row));
    }

    /** @param array<string, mixed> $row */
    private function restoreRow(int $providerId, string $type, array $row): void
    {
        $id = (int) $row['id'];
        $now = $this->snapshot($providerId, $type, $id);
        if ($now === null) {
            $this->insertRow($type, $row);

            return;
        }
        $row['revision'] = (int) ($now['revision'] ?? 0) + 1;
        unset($row['id'], $row['provider_id'], $row['created_at']);
        $sets = implode(', ', array_map(static fn (string $c): string => "{$c} = ?", array_keys($row)));
        $this->pdo()->prepare('UPDATE ' . self::TABLES[$type] . " SET {$sets} WHERE id = ? AND provider_id = ?")
            ->execute([...array_values($row), $id, $providerId]);
    }

    /** @param array<string, mixed>|null $row */
    public function label(string $type, ?array $row, int $id): string
    {
        $names = ['node' => 'o elemento', 'port' => 'a porta', 'link' => 'o cabo', 'route' => 'a rota', 'area' => 'a área', 'reserve' => 'a reserva', 'fiberconn' => 'a ligação de fibra', 'issue' => 'a pendência'];
        $code = $row['code'] ?? ($row['label'] ?? ($row['name'] ?? null));

        return ($names[$type] ?? $type) . ' ' . ($code !== null && $code !== '' ? $code : '#' . $id);
    }

    /**
     * @param array<string, mixed>|null $row
     * @return array<string, mixed>|null
     */
    private function content(?array $row): ?array
    {
        if ($row === null) {
            return null;
        }
        unset($row['revision'], $row['updated_at'], $row['updated_by_user_id']);
        foreach ($row as $k => $v) {
            $row[$k] = $v === null ? null : (string) $v;
        }
        // JSON gravado pelo MariaDB pode voltar com espaços diferentes: compara decodificado.
        foreach (['attrs_json', 'path_json', 'geometry_json', 'legacy_json'] as $j) {
            if (isset($row[$j])) {
                $row[$j] = json_encode(json_decode($row[$j], true));
            }
        }

        return $row;
    }

    /** @param array<string, mixed>|null $row */
    private function encode(?array $row): ?string
    {
        return $row === null ? null : json_encode($row, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /** @return array<string, mixed>|null */
    public function decode(mixed $json): ?array
    {
        if ($json === null || $json === '') {
            return null;
        }
        $d = json_decode((string) $json, true);

        return is_array($d) ? $d : null;
    }
}
