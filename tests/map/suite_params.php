<?php
// Tela de parâmetros do mapa: POST /api/mapa/parametros (gestor + CSRF, faixas, tudo-ou-nada, auditoria).
// Só banco descartável (provider_settings é gravado de verdade). Sem fixtures de nós.
require __DIR__ . '/common.php';

if ($pdo->query('SELECT DATABASE()')->fetchColumn() !== 'isp_auxiliar_mapa_sim') {
    fwrite(STDERR, "suite_params: só no banco descartável (use run_all.sh).\n");
    exit(1);
}
$prov = (int) $pdo->query('SELECT id FROM providers ORDER BY id LIMIT 1')->fetchColumn();
$keys = ['map.cable.slack_pct', 'map.atten.1490_db_km', 'map.loss.fusion_db', 'map.loss.connector_db', 'map.onu.min_rx_dbm', 'map.obs.threshold_db'];
$in = "'" . implode("','", $keys) . "'";
$stored = fn () => $pdo->query("SELECT setting_key, setting_value FROM provider_settings WHERE provider_id = {$prov} AND setting_key IN ({$in}) ORDER BY setting_key")->fetchAll(PDO::FETCH_KEY_PAIR);
$pw = fn () => call($app, 'GET', '/api/mapa', [], null, $g)[1]['data']['power'] ?? [];
$tec = ['id' => 0, 'login' => 'zz_teste_tec', 'role' => 'technician'];
$auditN = fn () => (int) $pdo->query("SELECT COUNT(*) FROM audit_logs WHERE action = 'map.settings.update' AND actor_login = 'zz_teste_manager'")->fetchColumn();
$pdo->exec("DELETE FROM provider_settings WHERE provider_id = {$prov} AND setting_key IN ({$in})");
try {
    $p0 = $pw();
    chk('padrões sem configuração: folga 5, 0,35 dB/km, fusão 0,1, conector 0,5, ONU −27, obs 3',
        $p0['slack_pct'] == 5 && $p0['atten_db_km'] == 0.35 && $p0['fusion_db'] == 0.1 && $p0['connector_db'] == 0.5 && $p0['onu_min_dbm'] == -27 && $p0['obs_threshold_db'] == 3, json_encode($p0));

    $r = call($app, 'POST', '/api/mapa/parametros', ['slack_pct' => '5'], $tok, $tec); chk('técnico: 403', $r[0] === 403);
    $r = call($app, 'POST', '/api/mapa/parametros', ['slack_pct' => '5'], null, $g); chk('sem CSRF: 419', $r[0] === 419);
    chk('403/419 não gravam nada', $stored() === []);

    $r = $P('/parametros', []); chk('nada informado: 422', $r[0] === 422);
    foreach (['folga 101' => ['slack_pct' => '101'], 'folga negativa' => ['slack_pct' => '-1'], 'texto' => ['fusion_db' => 'abc'], 'atenuação 0' => ['atten_db_km' => '0'],
              'ONU positiva' => ['onu_min_dbm' => '5'], 'ONU −50' => ['onu_min_dbm' => '-50'], 'obs 21' => ['obs_threshold_db' => '21'], 'conector 3' => ['connector_db' => '3'], 'notação científica' => ['slack_pct' => '1e1']] as $nm => $f) {
        $r = $P('/parametros', $f); chk("recusa: {$nm} (422)", $r[0] === 422);
    }
    $r = $P('/parametros', ['slack_pct' => '7', 'fusion_db' => '9']); chk('um válido + um inválido: 422 e nada gravado (tudo ou nada)', $r[0] === 422 && $stored() === []);

    $a0 = $auditN();
    $r = $P('/parametros', ['slack_pct' => '7,5', 'atten_db_km' => '0,28', 'fusion_db' => '0.08', 'connector_db' => '0,4', 'onu_min_dbm' => '-26,5', 'obs_threshold_db' => '2']);
    $st = $stored();
    chk('grava os 6 (vírgula decimal aceita)', $r[0] === 200 && ($r[1]['ok'] ?? false) && count($st) === 6 && $st['map.cable.slack_pct'] === '7.5' && $st['map.atten.1490_db_km'] === '0.28' && $st['map.onu.min_rx_dbm'] === '-26.5', json_encode($st));
    $p1 = $pw();
    chk('GET /api/mapa devolve os novos valores', $p1['slack_pct'] == 7.5 && $p1['atten_db_km'] == 0.28 && $p1['fusion_db'] == 0.08 && $p1['connector_db'] == 0.4 && $p1['onu_min_dbm'] == -26.5 && $p1['obs_threshold_db'] == 2, json_encode($p1));
    chk('resposta traz power e defaults atualizados', ($r[1]['data']['power']['slack_pct'] ?? null) == 7.5 && ($r[1]['data']['defaults']['map.cable.slack_pct'] ?? null) == 7.5 && count($r[1]['data']['changed'] ?? []) === 6);
    $ctx = $pdo->query("SELECT context_json FROM audit_logs WHERE action = 'map.settings.update' AND actor_login = 'zz_teste_manager' ORDER BY id DESC LIMIT 1")->fetchColumn();
    $cx = json_decode((string) $ctx, true);
    chk('auditoria: 1 registro com antes e depois', $auditN() === $a0 + 1 && ($cx['before']['map.cable.slack_pct'] ?? null) == 5 && ($cx['after']['map.cable.slack_pct'] ?? null) == 7.5, (string) $ctx);

    $r = $P('/parametros', ['slack_pct' => '7,5']);
    chk('mesmo valor: "Nada mudou", sem nova auditoria', $r[0] === 200 && ($r[1]['message'] ?? '') === 'Nada mudou.' && $auditN() === $a0 + 1);
    $r = $P('/parametros', ['slack_pct' => '5']); $p2 = $pw();
    chk('campo parcial: só ele muda; os outros ficam', $r[0] === 200 && $p2['slack_pct'] == 5 && $p2['atten_db_km'] == 0.28 && $p2['onu_min_dbm'] == -26.5 && $auditN() === $a0 + 2);
    $r = $P('/parametros', ['slack_pct' => '0', 'obs_threshold_db' => '0']); chk('limites 0 aceitos', $r[0] === 200 && $pw()['slack_pct'] == 0);
} finally {
    $pdo->exec("DELETE FROM provider_settings WHERE provider_id = {$prov} AND setting_key IN ({$in})");
    $pdo->exec("DELETE FROM audit_logs WHERE action = 'map.settings.update' AND actor_login = 'zz_teste_manager'");
    echo $ok ? "TUDO OK\n" : "HOUVE FALHAS\n";
}
