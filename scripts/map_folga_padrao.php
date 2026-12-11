#!/usr/bin/env php
<?php
declare(strict_types=1);
// Cabos do /mapa com folga PROPRIA igual ao padrao antigo (10 %): lista e, com --aplicar, apaga so a folga propria
// deles (folga_pct do path_json) para passarem a seguir o padrao do provedor (map.cable.slack_pct, hoje 5 %).
// Simulacao por padrao: sem --aplicar nada e gravado. Aplicar registra UM grupo no historico do mapa (action
// link.update:folga, ator "script:folga_padrao"); --desfazer reverte esse grupo (se nenhum cabo mudou depois).
// Cordoes nao entram. Cabo com comprimento manual (length_m) aparece marcado: a folga nao muda o comprimento dele.
//   php scripts/map_folga_padrao.php [--antigo=10] [--provider=ID]            (simulacao)
//   php scripts/map_folga_padrao.php --aplicar [--antigo=10] [--provider=ID]
//   php scripts/map_folga_padrao.php --desfazer [--provider=ID]
use App\Controllers\MapController;
use App\Infrastructure\Database\Database;
use App\Infrastructure\Map\MapHistory;
use App\Infrastructure\Map\MapPath;
use App\Infrastructure\Net\NetCliOptions;

require dirname(__DIR__) . '/backend/bootstrap/app.php';

const ACTOR_KEY = 'script:folga_padrao';
const ACTOR_LABEL = 'Script folga padrão';

try {
    $o = NetCliOptions::parse(array_slice($argv, 1), ['antigo', 'provider'], ['aplicar', 'desfazer']);
} catch (InvalidArgumentException) {
    fwrite(STDERR, "Uso: php scripts/map_folga_padrao.php [--antigo=10] [--provider=ID] [--aplicar | --desfazer]\n");
    exit(1);
}
$old = isset($o['antigo']) ? $o['antigo'] : '10';
if (!is_numeric($old) || (float) $old < 0 || (float) $old > 100 || isset($o['aplicar'], $o['desfazer'])) {
    fwrite(STDERR, "Opcoes invalidas: --antigo vai de 0 a 100; --aplicar e --desfazer nao se combinam.\n");
    exit(1);
}
$old = (float) $old;

try {
    $app = bootstrapApplication();
    $db = new Database($app->config());
    $pdo = $db->pdo();
    $providerId = isset($o['provider']) && ctype_digit((string) $o['provider']) ? (int) $o['provider'] : (int) $pdo->query('SELECT id FROM providers ORDER BY id LIMIT 1')->fetchColumn();
    if ($providerId < 1) { throw new RuntimeException('sem provedor'); }
    echo 'Banco: ' . $app->config()->get('database.database') . " · provedor {$providerId}\n";
    $history = new MapHistory($db);

    if (isset($o['desfazer'])) {
        $pdo->beginTransaction();
        $r = $history->undo($providerId, ACTOR_KEY, ACTOR_LABEL);
        $r['ok'] ? $pdo->commit() : $pdo->rollBack();
        echo ($r['ok'] ? 'Desfeito: ' : 'Nao desfeito: ') . $r['message'] . "\n";
        exit($r['ok'] ? 0 : 3);
    }

    $st = $pdo->prepare('SELECT setting_value FROM provider_settings WHERE provider_id = ? AND setting_key = ?');
    $st->execute([$providerId, 'map.cable.slack_pct']);
    $set = $st->fetchColumn();
    $default = is_string($set) && is_numeric($set) ? (float) $set : MapController::DEFAULT_SLACK_PCT;
    echo 'Folga padrao do provedor: ' . rtrim(rtrim(number_format($default, 2, '.', ''), '0'), '.') . ' %' . (is_string($set) && is_numeric($set) ? ' (provider_settings)' : ' (padrao do codigo; nada em provider_settings)') . "\n";
    if (abs($default - $old) < 0.005) {
        echo "O padrao do provedor e igual a folga antiga ({$old} %): nada mudaria. Encerrando.\n";
        exit(0);
    }

    // Pontas: o no do cabo pode ser um elemento interno (splitter, DIO) sem coordenada; sobe ate a caixa/site que tem.
    $nodes = [];
    foreach ($pdo->query("SELECT id, code, lat, lng, parent_node_id FROM map_nodes WHERE provider_id = {$providerId}")->fetchAll(PDO::FETCH_ASSOC) as $nr) { $nodes[(int) $nr['id']] = $nr; }
    $place = static function (?int $id, ?string $lat, ?string $lng) use ($nodes): array {
        for ($i = 0; $id !== null && isset($nodes[$id]) && $i < 6; $i++) {
            $n = $nodes[$id];
            if ($n['lat'] !== null && $n['lng'] !== null) { return [(string) $n['code'], [(float) $n['lat'], (float) $n['lng']]]; }
            $id = $n['parent_node_id'] !== null ? (int) $n['parent_node_id'] : null;
        }
        return ['-', $lat !== null && $lng !== null ? [(float) $lat, (float) $lng] : null];
    };
    $rows = $pdo->prepare("SELECT l.id, l.code, l.link_type, l.length_m, l.path_json, l.from_node_id, l.to_node_id, l.from_lat, l.from_lng, l.to_lat, l.to_lng
        FROM map_links l
        WHERE l.provider_id = ? AND l.link_type <> 'cordao' AND l.path_json IS NOT NULL AND JSON_EXTRACT(l.path_json, '$.folga_pct') IS NOT NULL ORDER BY l.code, l.id");
    $rows->execute([$providerId]);
    $todo = [];
    $others = [];
    foreach ($rows->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $path = json_decode((string) $r['path_json'], true);
        if (!is_array($path) || !isset($path['folga_pct'])) { continue; }
        if (abs((float) $path['folga_pct'] - $old) >= 0.005) { $others[] = (string) $r['code'] . '=' . $path['folga_pct'] . '%'; continue; }
        $r['path'] = $path;
        $todo[] = $r;
    }
    $semCodes = $pdo->query("SELECT COALESCE(code, CONCAT('#', id)) FROM map_links WHERE provider_id = {$providerId} AND link_type <> 'cordao' AND (path_json IS NULL OR JSON_EXTRACT(path_json, '$.folga_pct') IS NULL) ORDER BY code, id")->fetchAll(PDO::FETCH_COLUMN);
    $semPropria = count($semCodes);

    printf("\n%-11s %-13s %-9s %-9s %10s %10s  %s\n", 'Cabo', 'Tipo', 'De', 'Para', 'Traçado', 'Efeito', 'Obs');
    $tot = 0.0;
    foreach ($todo as $r) {
        [$fc, $a] = $place($r['from_node_id'] !== null ? (int) $r['from_node_id'] : null, $r['from_lat'], $r['from_lng']);
        [$tc, $b] = $place($r['to_node_id'] !== null ? (int) $r['to_node_id'] : null, $r['to_lat'], $r['to_lng']);
        $trace = $a !== null && $b !== null ? MapPath::polylineMeters([$a, ...($r['path']['pontos'] ?? []), $b]) : 0.0;
        $manual = $r['length_m'] !== null;
        $eff = $manual ? 0.0 : $trace * ($default - $old) / 100;
        $tot += $eff;
        printf("%-11s %-13s %-9s %-9s %8.1f m %+7.1f m  %s\n", $r['code'] ?: ('#' . $r['id']), $r['link_type'], $fc, $tc, $trace, $eff, $manual ? 'comprimento manual: sem efeito' : '');
    }
    printf("\n%d cabo(s) com folga propria de %s %% -> passam a seguir o padrao (%s %%). Efeito somado no comprimento: %+.1f m.\n", count($todo), $old, $default, $tot);
    echo "Fora do criterio: {$semPropria} cabo(s) sem folga propria (ja seguem o padrao" . ($semCodes === [] ? '' : ': ' . implode(', ', $semCodes)) . ")" . ($others === [] ? '' : '; folga propria diferente, intactos: ' . implode(', ', $others)) . ".\n";
    if ($todo === []) { exit(0); }
    if (!isset($o['aplicar'])) {
        echo "SIMULACAO: nada foi gravado. Para aplicar: php scripts/map_folga_padrao.php --aplicar\n";
        exit(0);
    }

    $pdo->beginTransaction();
    try {
        $g = $history->begin($providerId, ACTOR_KEY, ACTOR_LABEL, 'link.update:folga', count($todo) . ' cabo(s): folga própria ' . $old . ' % removida (segue o padrão do provedor)');
        $up = $pdo->prepare('UPDATE map_links SET path_json = ?, updated_at = NOW(), revision = revision + 1 WHERE id = ? AND provider_id = ?');
        foreach ($todo as $r) {
            $g->touch('link', (int) $r['id']);
            $path = $r['path'];
            unset($path['folga_pct']);
            $vazio = ($path['pontos'] ?? []) === [] && ($path['reservas'] ?? []) === [];
            $up->execute([$vazio ? null : json_encode($path, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $r['id'], $providerId]);
        }
        $g->commit();
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    echo 'APLICADO em ' . count($todo) . " cabo(s), um grupo no historico (desfazer: php scripts/map_folga_padrao.php --desfazer).\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'Nao foi possivel ler/gravar: ' . mb_substr($e->getMessage(), 0, 160) . "\n");
    exit(2);
}
