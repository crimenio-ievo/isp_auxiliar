<?php
// A5: média do RX dos clientes por CTO no GET /api/mapa (client_rx). Grava vínculos e telemetria FICTÍCIOS, por isso
// SÓ roda no banco descartável dos testes (isp_auxiliar_mapa_sim); em qualquer outro banco recusa sem escrever nada.
if (getenv('DB_DATABASE') !== 'isp_auxiliar_mapa_sim') {
    echo "[PULADO] suite_client_rx.php só roda no banco descartável (DB_DATABASE=isp_auxiliar_mapa_sim).\n";
    exit(0);
}
require __DIR__ . '/common.php';
try {
    $cto = $id($c(['node_type' => 'cto', 'name' => 'ZZ TESTE cto rx', 'lat' => '-20.85', 'lng' => '-42.80', 'attrs' => '{"capacity":4}']));
    $p1 = $ports($cto, 'fo')[0]['id'];
    $prov = (int) $pdo->query("SELECT provider_id FROM map_nodes WHERE id = {$cto}")->fetchColumn();
    $pdo->exec('SET FOREIGN_KEY_CHECKS=0');
    foreach ([[9001, -20.0, 0], [9002, -24.0, 0], [9003, -40.0, 9]] as [$onu, $rx, $daysAgo]) {
        $pdo->exec("INSERT INTO net_onu_power (onu_id, onu_rx_dbm, measured_at, updated_at) VALUES ({$onu}, {$rx}, NOW() - INTERVAL {$daysAgo} DAY, NOW())");
        $pdo->exec("INSERT INTO client_network_bindings (provider_id, mkauth_login, cto_node_id, cto_port_id, onu_id, origem, ativo, created_at, updated_at)
            VALUES ({$prov}, 'zz_rx_{$onu}', " . ($onu === 9002 ? 'NULL' : $cto) . ", " . ($onu === 9002 ? $p1 : 'NULL') . ", {$onu}, 'manual', 1, NOW(), NOW())");
    }
    $pdo->exec('SET FOREIGN_KEY_CHECKS=1');
    [$s, $r] = call($app, 'GET', '/api/mapa', [], null, $g);
    $m = $r['data']['client_rx'][$cto] ?? null;
    chk('média dos clientes da CTO (pela CTO e pela porta; ignora medida com mais de 7 dias)', $s === 200 && $m !== null && $m['n'] === 2 && abs($m['avg'] + 22.0) < 1e-9, json_encode($m));
    chk('porta com cliente vinculado vai em bound_ports', in_array($p1, $r['data']['bound_ports'] ?? [], true));
    $pc = array_values(array_filter($r['data']['port_clients'] ?? [], static fn ($x) => $x['port_id'] === $p1));
    chk('port_clients: login do vínculo ativo na porta (rodada 3, item 2)', count($pc) === 1 && $pc[0]['login'] === 'zz_rx_9002', json_encode($pc));
} catch (Throwable $ex) {
    chk('exceção', false, $ex->getMessage());
} finally {
    $pdo->exec("DELETE FROM client_network_bindings WHERE mkauth_login LIKE 'zz_rx_%'");
    $pdo->exec('DELETE FROM net_onu_power WHERE onu_id IN (9001, 9002, 9003)');
    cleanup($pdo, $cnt, $b);
    echo $ok ? "TUDO OK\n" : "HOUVE FALHAS\n";
}
