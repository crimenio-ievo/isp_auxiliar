<?php

declare(strict_types=1);

namespace App\Infrastructure\Map;

use App\Infrastructure\Database\Database;

/**
 * Código automático (decisão 3 do PLANO §12): sequencial por tipo e provedor, gerado no servidor DENTRO da
 * transação de quem cria (trava a linha de map_code_sequences com FOR UPDATE), com máscara em provider_settings
 * (map.code.masks, ex. {"cto":"CTO-{n:3}"}). O código não muda ao mover/renomear. Splitter usa SP-n por caixa.
 */
final class MapCodes
{
    public const DEFAULT_MASKS = [
        'pop' => 'POP-{n:3}', 'tower' => 'TOR-{n:3}', 'cto' => 'CTO-{n:3}', 'ceo' => 'CEO-{n:3}', 'olt' => 'OLT-{n:2}', 'switch' => 'SW-{n:2}',
        'router' => 'RT-{n:2}', 'radio' => 'RD-{n:2}', 'server' => 'SRV-{n:2}', 'other' => 'EQ-{n:2}', 'dio' => 'DIO-{n:2}',
        'cable' => 'CB-{n:3}', 'ethernet' => 'ET-{n:3}', 'wireless' => 'RF-{n:3}', 'cordao' => 'CD-{n:3}', 'route' => 'R-{n:2}', 'area' => 'A-{n:2}',
    ];

    public function __construct(private Database $database, private MapRepository $repository)
    {
    }

    /** Chave da sequência para um tipo de nó ou de ligação. */
    public static function keyFor(string $kind): string
    {
        return in_array($kind, ['backbone', 'distribuicao', 'drop'], true) ? 'cable' : $kind;
    }

    public function mask(int $providerId, string $key): string
    {
        $raw = $this->repository->settings($providerId, ['map.code.masks'])['map.code.masks'] ?? '';
        $masks = json_decode($raw, true);
        $mask = is_array($masks) && is_string($masks[$key] ?? null) ? $masks[$key] : (self::DEFAULT_MASKS[$key] ?? strtoupper($key) . '-{n:3}');

        return preg_match('/\{n(:\d)?\}/', $mask) === 1 ? $mask : $mask . '-{n:3}';
    }

    public static function format(string $mask, int $n): string
    {
        return (string) preg_replace_callback('/\{n(?::(\d))?\}/', static fn (array $m): string => str_pad((string) $n, (int) ($m[1] ?? 1), '0', STR_PAD_LEFT), $mask);
    }

    /** Regex que reconhece códigos da máscara e captura o número. */
    public static function regex(string $mask): string
    {
        $parts = preg_split('/\{n(?::\d)?\}/', $mask, 2);

        return '/^' . preg_quote($parts[0] ?? '', '/') . '(\d+)' . preg_quote($parts[1] ?? '', '/') . '$/';
    }

    /**
     * Próximo código livre. Exige transação aberta (a linha da sequência fica travada até o commit).
     */
    public function next(int $providerId, string $key): string
    {
        $pdo = $this->database->pdo();
        if (!$pdo->inTransaction()) {
            throw new \LogicException('MapCodes::next precisa de transação aberta.');
        }
        $mask = $this->mask($providerId, $key);
        $st = $pdo->prepare('SELECT last_value FROM map_code_sequences WHERE provider_id = ? AND seq_key = ? FOR UPDATE');
        $st->execute([$providerId, $key]);
        $last = $st->fetchColumn();
        if ($last === false) {
            $last = $this->maxExisting($providerId, $key, $mask);
            $pdo->prepare('INSERT INTO map_code_sequences (provider_id, seq_key, last_value, updated_at) VALUES (?, ?, ?, NOW())
                ON DUPLICATE KEY UPDATE last_value = GREATEST(last_value, VALUES(last_value))')->execute([$providerId, $key, $last]);
            $st->execute([$providerId, $key]);
            $last = $st->fetchColumn();
        }
        $n = (int) $last;
        do {
            $n++;
            $code = self::format($mask, $n);
        } while ($this->taken($providerId, $key, $code));
        $pdo->prepare('UPDATE map_code_sequences SET last_value = ?, updated_at = NOW() WHERE provider_id = ? AND seq_key = ?')->execute([$n, $providerId, $key]);

        return $code;
    }

    /** Código já usado por outro elemento do mesmo tipo (ou por outra ligação/rota/área). */
    public function taken(int $providerId, string $key, string $code, ?int $exceptId = null): bool
    {
        [$sql, $params] = $this->scope($providerId, $key);
        $st = $this->database->pdo()->prepare($sql . ' AND code = ? AND id <> ?');
        $st->execute([...$params, $code, $exceptId ?? 0]);

        return (int) $st->fetchColumn() > 0;
    }

    private function maxExisting(int $providerId, string $key, string $mask): int
    {
        [$sql, $params] = $this->scope($providerId, $key, 'code');
        $st = $this->database->pdo()->prepare($sql . ' AND code IS NOT NULL');
        $st->execute($params);
        $re = self::regex($mask);
        $max = 0;
        foreach ($st->fetchAll(\PDO::FETCH_COLUMN) as $code) {
            if (preg_match($re, (string) $code, $m) === 1) {
                $max = max($max, (int) $m[1]);
            }
        }

        return $max;
    }

    /** @return array{0: string, 1: list<mixed>} */
    private function scope(int $providerId, string $key, string $select = 'COUNT(*)'): array
    {
        if ($key === 'route') {
            return ["SELECT {$select} FROM map_routes WHERE provider_id = ?", [$providerId]];
        }
        if ($key === 'area') {
            return ["SELECT {$select} FROM map_areas WHERE provider_id = ?", [$providerId]];
        }
        if (in_array($key, ['cable', 'ethernet', 'wireless', 'cordao'], true)) {
            return ["SELECT {$select} FROM map_links WHERE provider_id = ?", [$providerId]];
        }

        return ["SELECT {$select} FROM map_nodes WHERE provider_id = ? AND node_type = ?", [$providerId, $key]];
    }

    /** Splitter: SP-n, o menor n livre dentro da caixa. */
    public function nextSplitter(int $providerId, int $boxId): string
    {
        $st = $this->database->pdo()->prepare("SELECT code FROM map_nodes WHERE provider_id = ? AND parent_node_id = ? AND node_type = 'splitter'");
        $st->execute([$providerId, $boxId]);
        $used = array_map('strval', $st->fetchAll(\PDO::FETCH_COLUMN));
        for ($n = 1; in_array('SP-' . $n, $used, true); $n++) {
        }

        return 'SP-' . $n;
    }
}
