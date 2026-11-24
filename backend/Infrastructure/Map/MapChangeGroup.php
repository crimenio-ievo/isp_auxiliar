<?php

declare(strict_types=1);

namespace App\Infrastructure\Map;

/**
 * Um grupo de alterações (uma ação do usuário) em construção. Ver MapHistory.
 */
final class MapChangeGroup
{
    public readonly string $groupId;
    /** @var list<array{type: string, id: int, before: ?array<string, mixed>}> */
    private array $items = [];
    /** @var array<string, int> */
    private array $index = [];

    public function __construct(
        private MapHistory $history,
        private int $providerId,
        private string $actorKey,
        private ?string $actorLabel,
        private string $action,
        private string $summary,
    ) {
        $this->groupId = bin2hex(random_bytes(16));
    }

    /** Guarda o "antes" (chamar ANTES de alterar/excluir). Repetir para a mesma entidade não muda o "antes". */
    public function touch(string $type, int $id): void
    {
        $key = $type . ':' . $id;
        if (isset($this->index[$key])) {
            return;
        }
        $this->index[$key] = count($this->items);
        $this->items[] = ['type' => $type, 'id' => $id, 'before' => $this->history->snapshot($this->providerId, $type, $id)];
    }

    /** Entidade criada nesta ação (antes = null). */
    public function created(string $type, int $id): void
    {
        $key = $type . ':' . $id;
        if (isset($this->index[$key])) {
            return;
        }
        $this->index[$key] = count($this->items);
        $this->items[] = ['type' => $type, 'id' => $id, 'before' => null];
    }

    public function setSummary(string $summary): void
    {
        $this->summary = mb_substr($summary, 0, 255);
    }

    public function isEmpty(): bool
    {
        return $this->items === [];
    }

    /** Grava (lendo o "depois" do banco). Entidades sem mudança nenhuma ficam de fora. */
    public function commit(): string
    {
        $rows = [];
        foreach ($this->items as $it) {
            $after = $this->history->snapshot($this->providerId, $it['type'], $it['id']);
            if ($after === $it['before']) {
                continue;
            }
            $rows[] = ['type' => $it['type'], 'id' => $it['id'], 'before' => $it['before'], 'after' => $after];
        }
        if ($rows === []) {
            return $this->groupId;
        }

        return $this->history->write($this->providerId, $this->groupId, $this->actorKey, $this->actorLabel, $this->action, $this->summary, $rows);
    }
}
