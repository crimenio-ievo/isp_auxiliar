<?php
// Ajuste de folga: padrão do provedor = 5 % e scripts/map_folga_padrao.php (simulação, aplicar, desfazer).
// Fixtures ZZ TESTE. O script roda como subprocesso e herda DB_*: só prossegue no banco descartável.
require __DIR__ . '/common.php';

if ($pdo->query('SELECT DATABASE()')->fetchColumn() !== 'isp_auxiliar_mapa_sim') {
    fwrite(STDERR, "suite_folga: só no banco descartável (use run_all.sh).\n");
    exit(1);
}
$script = escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(dirname(__DIR__, 2) . '/scripts/map_folga_padrao.php');
$run = static function (string $args) use ($script): array { $out = []; exec($script . ' ' . $args . ' 2>&1', $out, $st); return [$st, implode("\n", $out)]; };
$row = static fn (int $id): array => (array) $GLOBALS['pdo']->query("SELECT path_json, revision, length_m FROM map_links WHERE id = {$id}")->fetch(PDO::FETCH_ASSOC);
$pj = static fn (int $id): ?array => ($r = $row($id)['path_json']) === null ? null : json_decode((string) $r, true);
$created = [];
try {
    $n = [];
    foreach (['A', 'B', 'C', 'D', 'E', 'F'] as $i => $k) {
        $n[$k] = $id($c(['node_type' => 'pop', 'name' => 'ZZ TESTE FG ' . $k, 'lat' => (string) (-20.85 - $i * 0.004), 'lng' => (string) (-42.80 + $i * 0.004)]));
    }
    $mk = function (string $a, string $b, array $path, array $extra = []) use ($P, $n, &$created) {
        $r = $P('/links', ['link_type' => 'backbone', 'from_node_id' => $n[$a], 'to_node_id' => $n[$b], 'fiber_count' => '2', 'path' => json_encode($path)] + $extra);
        $lid = (int) ($r[1]['data']['link']['id'] ?? 0); $created[] = $lid; return $lid;
    };
    $l1 = $mk('A', 'B', ['pontos' => [[-20.853, -42.797]], 'reservas' => [], 'folga_pct' => 10]);
    $l2 = $mk('B', 'C', ['pontos' => [], 'reservas' => [], 'folga_pct' => 10]);
    $l3 = $mk('C', 'D', ['pontos' => [], 'reservas' => [], 'folga_pct' => 7]);
    $l4 = $mk('D', 'E', ['pontos' => [[-20.867, -42.785]], 'reservas' => []]);
    $l5 = $mk('E', 'F', ['pontos' => [], 'reservas' => [], 'folga_pct' => 10], ['length_m' => '900']);
    chk('fixtures: 5 cabos criados', !in_array(0, [$l1, $l2, $l3, $l4, $l5], true));

    // padrão do provedor
    $d = call($app, 'GET', '/api/mapa', [], null, $g)[1]['data']['defaults'] ?? [];
    chk('padrão de folga sem configuração = 5 %', ($d['map.cable.slack_pct'] ?? null) == 5, json_encode($d['map.cable.slack_pct'] ?? null));

    // simulação: lista, não grava
    $antes = [$l1 => $row($l1), $l2 => $row($l2), $l3 => $row($l3), $l4 => $row($l4), $l5 => $row($l5)];
    $nh = (int) $pdo->query('SELECT COUNT(*) FROM map_history')->fetchColumn();
    [$st, $out] = $run('');
    chk('simulação lista os 3 cabos com folga própria 10 %', $st === 0 && str_contains($out, '3 cabo(s) com folga propria de 10 %') && !str_contains($out, 'APLICADO') && str_contains($out, 'SIMULACAO'), $out);
    chk('simulação marca o cabo de comprimento manual', str_contains($out, 'comprimento manual: sem efeito'));
    chk('simulação não grava (cabos e histórico intactos)', $antes == [$l1 => $row($l1), $l2 => $row($l2), $l3 => $row($l3), $l4 => $row($l4), $l5 => $row($l5)] && $nh === (int) $pdo->query('SELECT COUNT(*) FROM map_history')->fetchColumn());
    chk('folga 7 % e cabo sem folga própria ficam fora da lista', preg_match('/folga propria diferente, intactos: \S+=7%/', $out) === 1 && str_contains($out, 'Fora do criterio: '), $out);
    [$st, $bad] = $run('--aplicar --desfazer'); chk('--aplicar com --desfazer é recusado', $st === 1);
    [$st, $bad] = $run('--antigo=abc'); chk('--antigo inválido é recusado', $st === 1);

    // aplicar
    [$st, $out] = $run('--aplicar');
    chk('aplicar termina OK', $st === 0 && str_contains($out, 'APLICADO em 3 cabo(s)'), $out);
    $p1 = $pj($l1);
    chk('cabo com pontos: folga própria apagada, pontos mantidos', $p1 !== null && !array_key_exists('folga_pct', $p1) && count($p1['pontos']) === 1);
    chk('cabo sem pontos: path_json volta a NULL', $row($l2)['path_json'] === null);
    chk('cabo com 7 % fica intacto', ($pj($l3)['folga_pct'] ?? null) == 7 && $row($l3)['revision'] === $antes[$l3]['revision']);
    chk('cabo sem folga própria fica intacto', $row($l4) == $antes[$l4]);
    chk('cabo de comprimento manual perde a folga, mantém length_m', !array_key_exists('folga_pct', $pj($l5) ?? []) && (float) $row($l5)['length_m'] === 900.0);
    chk('revision +1 nos 3 alterados', (int) $row($l1)['revision'] === (int) $antes[$l1]['revision'] + 1 && (int) $row($l2)['revision'] === (int) $antes[$l2]['revision'] + 1);
    $h = $pdo->query("SELECT COUNT(*) c, COUNT(DISTINCT group_id) g, MIN(action) a FROM map_history WHERE actor_key = 'script:folga_padrao'")->fetch(PDO::FETCH_ASSOC);
    chk('histórico: 1 grupo link.update:folga com 3 linhas', (int) $h['c'] === 3 && (int) $h['g'] === 1 && $h['a'] === 'link.update:folga', json_encode($h));
    [$st, $out] = $run('');
    chk('segunda simulação: 0 cabos com folga própria de 10 %', $st === 0 && str_contains($out, '0 cabo(s) com folga propria de 10 %') && !str_contains($out, 'APLICADO'), $out);

    // desfazer
    [$st, $out] = $run('--desfazer');
    chk('desfazer devolve os cabos ao estado anterior (path_json igual)', $st === 0 && json_decode((string) $row($l1)['path_json'], true) == json_decode((string) $antes[$l1]['path_json'], true)
        && json_decode((string) $row($l2)['path_json'], true) == json_decode((string) $antes[$l2]['path_json'], true) && json_decode((string) $row($l5)['path_json'], true) == json_decode((string) $antes[$l5]['path_json'], true), $out);
    [$st, $out] = $run('--desfazer');
    chk('desfazer de novo: nada para desfazer', $st === 3 && str_contains($out, 'Nada para desfazer'), $out);

    // padrão do provedor igual ao antigo: o script não faz nada
    $prov = (int) $pdo->query('SELECT provider_id FROM map_nodes WHERE id = ' . (int) $n['A'])->fetchColumn();
    $pdo->prepare("INSERT INTO provider_settings (provider_id, setting_key, setting_value, is_secret, updated_at) VALUES (?, 'map.cable.slack_pct', '10', 0, NOW()) ON DUPLICATE KEY UPDATE setting_value = '10'")->execute([$prov]);
    [$st, $out] = $run('--aplicar');
    chk('padrão do provedor = 10 %: nada mudaria, nada é gravado', $st === 0 && str_contains($out, 'nada mudaria') && ($pj($l1)['folga_pct'] ?? null) == 10, $out);
    $pdo->prepare("DELETE FROM provider_settings WHERE provider_id = ? AND setting_key = 'map.cable.slack_pct'")->execute([$prov]);
} finally {
    foreach (array_filter($created) as $x) { $pdo->prepare('DELETE FROM map_links WHERE id = ?')->execute([$x]); }
    cleanup($pdo, $cnt, $b);
    echo $ok ? "TUDO OK\n" : "HOUVE FALHAS\n";
}
