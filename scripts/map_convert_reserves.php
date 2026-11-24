#!/usr/bin/env php
<?php

declare(strict_types=1);

/*
 * Mapa fase A (A2): converte as reservas técnicas de map_links.path_json.reservas (posição absoluta "pos")
 * para map_link_reserves com fração t (0..1) do traçado. Idempotente: só mexe em cabos que ainda têm "reservas"
 * no path_json. O objeto original vai inteiro para legacy_json (usado pelo rollback da 049).
 *
 * - reserva com "pos" a até TOLERANCIA_M da linha → t = projeção;
 * - reserva com "pos" longe da linha ou sem "pos" → t NULL (vale no total, sem posição; aparece como pendente).
 *
 * Uso: php scripts/map_convert_reserves.php            (simula: só mostra o que faria)
 *      php scripts/map_convert_reserves.php --aplicar  (grava, numa transação)
 */

use App\Infrastructure\Database\Database;
use App\Infrastructure\Map\MapPath;

require dirname(__DIR__) . '/backend/bootstrap/app.php';

const TOLERANCIA_M = 50.0;

$apply = in_array('--aplicar', $argv, true);
$app = bootstrapApplication();
$pdo = (new Database($app->config()))->pdo();

$nodes = [];
foreach ($pdo->query('SELECT id, lat, lng, parent_node_id FROM map_nodes')->fetchAll() as $n) {
    $nodes[(int) $n['id']] = $n;
}
$coord = static function (?int $id) use ($nodes): ?array {
    for ($g = 0; $id !== null && isset($nodes[$id]) && $g < 6; $g++) {
        if ($nodes[$id]['lat'] !== null && $nodes[$id]['lng'] !== null) {
            return [(float) $nodes[$id]['lat'], (float) $nodes[$id]['lng']];
        }
        $id = $nodes[$id]['parent_node_id'] === null ? null : (int) $nodes[$id]['parent_node_id'];
    }

    return null;
};

$links = $pdo->query("SELECT id, provider_id, from_node_id, to_node_id, from_lat, from_lng, to_lat, to_lng, path_json FROM map_links
    WHERE path_json IS NOT NULL AND JSON_LENGTH(JSON_EXTRACT(path_json, '$.reservas')) > 0")->fetchAll();
echo ($apply ? 'APLICANDO' : 'SIMULAÇÃO (use --aplicar para gravar)') . ': ' . count($links) . " cabo(s) com reservas no path_json\n";

$pdo->beginTransaction();
try {
    $ins = $pdo->prepare('INSERT INTO map_link_reserves (provider_id, link_id, t, meters, label, legacy_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())');
    $upd = $pdo->prepare('UPDATE map_links SET path_json = ?, revision = revision + 1 WHERE id = ?');
    foreach ($links as $l) {
        $path = json_decode((string) $l['path_json'], true);
        $from = $l['from_node_id'] !== null ? $coord((int) $l['from_node_id']) : ($l['from_lat'] !== null ? [(float) $l['from_lat'], (float) $l['from_lng']] : null);
        $to = $l['to_node_id'] !== null ? $coord((int) $l['to_node_id']) : ($l['to_lat'] !== null ? [(float) $l['to_lat'], (float) $l['to_lng']] : null);
        $line = $from !== null && $to !== null ? [$from, ...array_map(static fn ($p) => [(float) $p[0], (float) $p[1]], $path['pontos'] ?? []), $to] : null;
        foreach ($path['reservas'] ?? [] as $r) {
            $t = null;
            $why = 'sem posição: fica sem t';
            if (isset($r['pos']) && is_array($r['pos']) && $line !== null) {
                $p = MapPath::project($line, [(float) $r['pos'][0], (float) $r['pos'][1]]);
                if ($p['dist_m'] <= TOLERANCIA_M) {
                    $t = round($p['t'], 10);
                    $why = sprintf('t=%.4f (a %.1f m da linha)', $t, $p['dist_m']);
                } else {
                    $why = sprintf('posição a %.1f m da linha (> %.0f m): fica sem t, para revisão', $p['dist_m'], TOLERANCIA_M);
                }
            }
            printf("  cabo #%d reserva %s m \"%s\": %s\n", $l['id'], $r['m'] ?? '?', $r['local'] ?? '', $why);
            $ins->execute([(int) $l['provider_id'], (int) $l['id'], $t, (float) ($r['m'] ?? 0), mb_substr((string) ($r['local'] ?? ''), 0, 60) ?: null, json_encode($r, JSON_UNESCAPED_UNICODE)]);
        }
        unset($path['reservas']);
        $upd->execute([json_encode($path + ['pontos' => []], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), (int) $l['id']]);
    }
    if ($apply) {
        $pdo->commit();
        echo "Gravado.\n";
    } else {
        $pdo->rollBack();
        echo "Nada gravado (simulação).\n";
    }
} catch (\Throwable $e) {
    $pdo->rollBack();
    fwrite(STDERR, 'Falhou, nada gravado: ' . $e->getMessage() . "\n");
    exit(1);
}
