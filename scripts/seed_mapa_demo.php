#!/usr/bin/env php
<?php

declare(strict_types=1);

/*
 * Mapa fase A (A7): APAGA o mapa do provedor e recria a rede de demonstração do protótipo MapaV3 (função fresh():
 * aba Lade/Russo/Patricia/SôRenato). Só para o servidor de TESTES (.89). Idempotente: cada execução apaga e
 * recria tudo igual. Passa pelos endpoints reais (mesmas validações, código, histórico e auditoria).
 *
 * Coordenadas: x/y do protótipo → lat/lng pela fórmula do próprio arquivo (MapaV3.dc.html, coord()):
 *   lat = -20.850 - y·4/110600 ; lng = -42.862 + x·4/104030   (MPX = 4 m por px)
 * O POP-001 usa a coordenada exata informada (-20.850597727466944, -42.803838201502344).
 *
 * Proteções: recusa APP_ENV=production; recusa se houver vínculo de cliente (client_network_bindings) apontando
 * para nó ou porta do mapa (não altera tabela de clientes); exige --apagar-mapa-atual para gravar.
 * A OLT 192.168.0.87 entra SÓ como cadastro no mapa (atributo), sem nenhum vínculo com coleta/telemetria.
 *
 * Uso: php scripts/seed_mapa_demo.php                      (só mostra o que faria)
 *      php scripts/seed_mapa_demo.php --apagar-mapa-atual  (apaga o mapa do provedor e recria a demonstração)
 * Banco: o do app (.env) ou o indicado por DB_* no ambiente (ex.: schema descartável dos testes).
 */

use App\Core\Csrf;
use App\Core\Env;
use App\Core\Request;
use App\Core\Url;
use App\Infrastructure\Database\Database;

require dirname(__DIR__) . '/backend/bootstrap/app.php';

$apply = in_array('--apagar-mapa-atual', $argv, true);
$app = bootstrapApplication();
if ((string) Env::get('APP_ENV', 'production') === 'production' && getenv('MAP_SEED_FORCE_NONPROD') !== '1') {
    fwrite(STDERR, "RECUSADO: APP_ENV=production. Este script é só para o servidor de testes.\n");
    exit(2);
}
$pdo = (new Database($app->config()))->pdo();
// Mesmo provedor que os endpoints usam (LocalRepository do container do app).
$provider = (int) (function () { return $this->container; })->call($app)->get(App\Infrastructure\Local\LocalRepository::class)->currentProviderId();
if ($provider <= 0) {
    fwrite(STDERR, "Provedor não configurado.\n");
    exit(1);
}

$bound = (int) $pdo->query("SELECT COUNT(*) FROM client_network_bindings WHERE provider_id = {$provider} AND (cto_node_id IS NOT NULL OR cto_port_id IS NOT NULL)")->fetchColumn();
$counts = [];
foreach (['map_nodes', 'map_ports', 'map_links', 'map_routes', 'map_areas', 'map_link_reserves', 'map_measurements', 'map_field_issues', 'map_fiber_connections', 'map_history'] as $t) {
    $counts[$t] = (int) $pdo->query("SELECT COUNT(*) FROM {$t} WHERE provider_id = {$provider}")->fetchColumn();
}
echo 'Banco: ' . $app->config()->get('database.database') . " · provedor {$provider}\nHoje no mapa: " . json_encode($counts) . "\n";
if ($bound > 0) {
    fwrite(STDERR, "RECUSADO: {$bound} vínculo(s) de cliente apontam para nós/portas do mapa; não apago (tabela de clientes).\n");
    exit(2);
}
if (!$apply) {
    echo "Simulação: nada foi alterado. Para apagar o mapa deste provedor e recriar a demonstração, use --apagar-mapa-atual.\n";
    exit(0);
}

/* ---------- apaga o mapa do provedor ---------- */
// D13: nós do mapa referenciados pela telemetria (net_devices.map_node_id) NÃO são apagados (a tabela da telemetria
// não é alterada). Eles e os pais deles ficam; depois os equipamentos vão para dentro do POP-001 (mesmo lugar físico,
// a Loja) e os pais antigos que ficarem vazios são removidos pelo endpoint normal.
$keep = [];
try {
    $keep = array_map('intval', $pdo->query("SELECT DISTINCT d.map_node_id FROM net_devices d JOIN map_nodes n ON n.id = d.map_node_id WHERE n.provider_id = {$provider}")->fetchAll(PDO::FETCH_COLUMN));
} catch (\Throwable) {
    $keep = [];
}
$notKeep = $keep === [] ? '' : ' AND id NOT IN (' . implode(',', $keep) . ')';
if ($keep !== []) {
    echo 'Preservados (ligados à telemetria; net_devices não é alterado): nós ' . implode(', ', $keep) . "\n";
}
$pdo->beginTransaction();
try {
    foreach (['map_fiber_connections', 'map_link_reserves', 'map_measurements', 'map_field_issues', 'map_diagram_drafts', 'map_diagram_locks', 'map_diagrams', 'map_links', 'map_code_sequences', 'map_history'] as $t) {
        $pdo->exec("DELETE FROM {$t} WHERE provider_id = {$provider}");
    }
    if ($keep !== []) {
        // soltos do pai só durante a recriação; voltam para dentro do POP-001 novo logo abaixo (endpoint normal)
        $pdo->exec('UPDATE map_nodes SET parent_node_id = NULL, area_id = NULL WHERE id IN (' . implode(',', $keep) . ')');
    }
    for ($i = 0; $i < 10 && (int) $pdo->query("SELECT COUNT(*) FROM map_nodes WHERE provider_id = {$provider}{$notKeep}")->fetchColumn() > 0; $i++) {
        $pdo->exec("DELETE FROM map_nodes WHERE provider_id = {$provider}{$notKeep} AND id NOT IN (SELECT pid FROM (SELECT parent_node_id pid FROM map_nodes WHERE parent_node_id IS NOT NULL) z)");
    }
    $pdo->exec("UPDATE map_areas SET parent_area_id = NULL WHERE provider_id = {$provider}");
    $pdo->exec("DELETE FROM map_areas WHERE provider_id = {$provider}");
    $pdo->exec("DELETE FROM map_routes WHERE provider_id = {$provider}");
    $pdo->commit();
} catch (\Throwable $e) {
    $pdo->rollBack();
    fwrite(STDERR, 'Falhou ao apagar, nada mudou: ' . $e->getMessage() . "\n");
    exit(1);
}

/* ---------- chamadas aos endpoints reais ---------- */
$_SERVER['SCRIPT_NAME'] = '/index.php';
$_SERVER['HTTP_HOST'] = 'localhost';
$_SESSION = ['user' => ['id' => 0, 'login' => 'seed_demo', 'name' => 'Demonstração (seed)', 'role' => 'manager']];
$tok = Csrf::token('map');
$call = static function (string $path, array $post) use ($app, $tok): array {
    $_SERVER['REQUEST_METHOD'] = 'POST';
    $_SERVER['REQUEST_URI'] = '/api/mapa' . $path;
    $_POST = $post;
    $_SERVER['HTTP_X_CSRF_TOKEN'] = $tok;
    $req = Request::fromGlobals();
    Url::setBasePath($req->basePath());
    $res = $app->handle($req);
    $j = json_decode($res->body(), true);
    if (!is_array($j) || empty($j['ok'])) {
        throw new RuntimeException($path . ' falhou: ' . ($j['message'] ?? $res->body()) . ' · ' . json_encode($post, JSON_UNESCAPED_UNICODE));
    }

    return $j['data'];
};
$LAT0 = -20.850;
$LNG0 = -42.862;
$ll = static fn (float $x, float $y): array => [round($LAT0 - $y * 4 / 110600, 7), round($LNG0 + $x * 4 / 104030, 7)];

$ids = [];
$ports = static function (int $nodeId) use ($pdo): array {
    $st = $pdo->prepare('SELECT id, port_role, port_num FROM map_ports WHERE node_id = ? ORDER BY port_role, port_num');
    $st->execute([$nodeId]);
    $out = [];
    foreach ($st->fetchAll() as $p) {
        $out[$p['port_role'] . $p['port_num']] = (int) $p['id'];
    }

    return $out;
};

try {
    // áreas e rotas
    $areaSede = $call('/areas', ['name' => 'Sede'])['area']['id'];
    $areaLade = $call('/areas', ['name' => 'Lade / Patricia'])['area']['id'];
    $routes = [];
    foreach ([['R-01', 'Lade / Russo', '#2563eb'], ['R-02', 'Patricia / Sô Renato', '#c2410c']] as [$rc, $rn, $col]) {
        $routes[$rc] = $call('/rotas', ['name' => $rn, 'color' => $col])['route']['id'];
    }

    // POP, torre e equipamentos
    $ids['POP-001'] = $call('/nos', ['node_type' => 'pop', 'code' => 'POP-001', 'name' => 'Loja iEvo', 'lat' => '-20.850597727466944', 'lng' => '-42.803838201502344', 'area_id' => $areaSede])['node']['id'];
    $ids['TOR-001'] = $call('/nos', ['node_type' => 'tower', 'code' => 'TOR-001', 'name' => 'Torre da loja', 'parent_node_id' => $ids['POP-001'], 'lat' => '-20.850597727466944', 'lng' => '-42.803838201502344'])['node']['id'];
    $ids['OLT-01'] = $call('/nos', ['node_type' => 'olt', 'code' => 'OLT-01', 'name' => 'Hioso 192.168.0.87', 'parent_node_id' => $ids['POP-001'], 'ports_pon' => '4', 'ports_sfp' => '2',
        'notes' => 'Só cadastro no mapa (sem vínculo com coleta/telemetria).', 'attrs' => json_encode(['tx_padrao_dbm' => '7', 'fabricante' => 'Hioso', 'modelo' => 'OLT 4 PON', 'ip' => '192.168.0.87'])])['node']['id'];
    $ids['DIO-01'] = $call('/nos', ['node_type' => 'dio', 'code' => 'DIO-01', 'name' => 'DIO 24', 'parent_node_id' => $ids['POP-001'], 'attrs' => '{"capacidade":24}'])['node']['id'];
    $ids['SW-01'] = $call('/nos', ['node_type' => 'switch', 'code' => 'SW-01', 'name' => 'Switch 8p + 2 SFP', 'parent_node_id' => $ids['POP-001'], 'ports_eth' => '8', 'ports_sfp' => '2'])['node']['id'];
    $ids['RD-01'] = $call('/nos', ['node_type' => 'radio', 'code' => 'RD-01', 'name' => 'Rádio PtP 5 GHz', 'parent_node_id' => $ids['TOR-001'], 'ports_eth' => '1'])['node']['id'];
    [$tLat, $tLng] = $ll(918, 500);
    $ids['TOR-002'] = $call('/nos', ['node_type' => 'tower', 'code' => 'TOR-002', 'name' => 'Antena Lade', 'lat' => (string) $tLat, 'lng' => (string) $tLng, 'area_id' => $areaLade])['node']['id'];
    $ids['RD-02'] = $call('/nos', ['node_type' => 'radio', 'code' => 'RD-02', 'name' => 'AP setorial 5 GHz', 'parent_node_id' => $ids['TOR-002'], 'ports_eth' => '1'])['node']['id'];

    // D13: equipamentos ligados à telemetria voltam para dentro do POP-001 (mesmo lugar físico: a Loja)
    foreach ($keep as $k) {
        $call('/nos/editar', ['id' => $k, 'parent_node_id' => $ids['POP-001']]);
    }

    // CTOs com splitters (cascata por porta = cordão de saída para entrada)
    $S = static fn (string $id, string $k, int $r, string $in): array => ['id' => $id, 'k' => $k, 'r' => $r, 'in' => $in];
    $ctos = [
        ['CTO-001', 'Encruzilhada', 945, 452, [$S('SP-1', 'desb', 50, 'entrada'), $S('SP-2', 'desb', 20, 'SP-1:o1'), $S('SP-3', 'bal', 4, 'SP-2:o1')]],
        ['CTO-002', 'Esquina Marquinhos', 947, 516, [$S('SP-1', 'desb', 50, 'entrada'), $S('SP-2', 'bal', 4, 'SP-1:o1'), $S('SP-3', 'bal', 4, 'SP-2:p1')]],
        ['CTO-003', 'Toninho', 953, 623, [$S('SP-1', 'bal', 2, 'entrada')]],
        ['CTO-004', 'Pesque pague Lade', 905, 519, [$S('SP-1', 'bal', 2, 'entrada')]],
        ['CTO-005', 'Chegada Russo', 765, 704, [$S('SP-1', 'bal', 2, 'entrada')]],
        ['CTO-006', 'Delizete', 772, 681, [$S('SP-1', 'bal', 2, 'entrada')]],
        ['CTO-007', 'Edilaine / Ronildo', 797, 709, [$S('SP-1', 'bal', 2, 'entrada')]],
        ['CTO-008', 'Jardel / Russo / Vanessa', 715, 704, [$S('SP-1', 'bal', 4, 'entrada')]],
        ['CTO-009', 'Vanessa', 728, 818, []],
        ['CTO-010', 'Encruzilhada Patricia', 168, 307, [$S('SP-1', 'desb', 20, 'entrada'), $S('SP-2', 'bal', 2, 'SP-1:o1')]],
        ['CTO-011', 'Patricia', 34, 262, [$S('SP-1', 'bal', 4, 'entrada')]],
        ['CTO-012', 'Alto Caixa virada', 203, 400, [$S('SP-1', 'desb', 5, 'entrada')]],
        ['CTO-013', 'Caixa antes Adão', 245, 526, [$S('SP-1', 'desb', 5, 'entrada')]],
        ['CTO-014', 'Adão sofá', 282, 586, [$S('SP-1', 'desb', 20, 'entrada'), $S('SP-2', 'bal', 4, 'SP-1:o1')]],
        ['CTO-015', 'Brejo Sô Renato', 388, 642, [$S('SP-1', 'bal', 2, 'entrada'), $S('SP-2', 'desb', 50, 'SP-1:p1'), $S('SP-3', 'bal', 4, 'SP-2:o1')]],
        ['CTO-016', 'Tidinho', 429, 576, [$S('SP-1', 'bal', 4, 'entrada')]],
        ['CTO-017', 'Neima', 353, 666, [$S('SP-1', 'desb', 15, 'entrada'), $S('SP-2', 'bal', 2, 'SP-1:o1')]],
        ['CTO-018', 'Depois Neima', 298, 695, [$S('SP-1', 'desb', 40, 'entrada'), $S('SP-2', 'bal', 4, 'SP-1:o1')]],
        ['CTO-019', 'Última caixa', 280, 704, [$S('SP-1', 'bal', 4, 'entrada')]],
    ];
    $spl = []; // "CTO-001/SP-1" => node id
    $port = static function (string $box, string $p) use (&$spl, $ports): array {
        // "SP-1:in" | "SP-1:o1" | "SP-2:p3"
        [$sp, $pp] = explode(':', $p);
        $sid = $spl[$box . '/' . $sp] ?? null;
        $map = $ports($sid);
        $key = $pp === 'in' ? 'spl_in1' : 'spl_out' . (int) substr($pp, 1);

        return [$sid, $map[$key]];
    };
    foreach ($ctos as [$code, $name, $x, $y, $splitters]) {
        [$lat, $lng] = $ll($x, $y);
        $ids[$code] = $call('/nos', ['node_type' => 'cto', 'code' => $code, 'name' => $name, 'lat' => (string) $lat, 'lng' => (string) $lng, 'area_id' => $areaLade])['node']['id'];
        foreach ($splitters as $s) {
            $razao = $s['k'] === 'bal' ? '1x' . $s['r'] : $s['r'] . '/' . (100 - $s['r']);
            $spl[$code . '/' . $s['id']] = $call('/nos', ['node_type' => 'splitter', 'code' => $s['id'], 'name' => 'Splitter ' . $razao, 'parent_node_id' => $ids[$code], 'attrs' => json_encode(['razao' => $razao])])['node']['id'];
        }
        foreach ($splitters as $s) {
            if ($s['in'] === 'entrada') {
                continue;
            }
            [$fromSpl, $fromPort] = $port($code, $s['in']);
            [$toSpl, $toPort] = $port($code, $s['id'] . ':in');
            $call('/links', ['link_type' => 'cordao', 'from_node_id' => $fromSpl, 'from_port_id' => $fromPort, 'to_node_id' => $toSpl, 'to_port_id' => $toPort]);
        }
    }

    // ligações internas do POP (cordão PON 2 → DIO F6; SFP uplink → switch; ethernet switch → rádio da torre)
    $po = $ports($ids['OLT-01']);
    $pd = $ports($ids['DIO-01']);
    $ps = $ports($ids['SW-01']);
    $pr = $ports($ids['RD-01']);
    $call('/links', ['link_type' => 'cordao', 'from_node_id' => $ids['OLT-01'], 'from_port_id' => $po['pon2'], 'to_node_id' => $ids['DIO-01'], 'to_port_id' => $pd['dio6'], 'label' => 'cordão óptico']);
    $call('/links', ['link_type' => 'cordao', 'from_node_id' => $ids['OLT-01'], 'from_port_id' => $po['sfp1'], 'to_node_id' => $ids['SW-01'], 'to_port_id' => $ps['sfp1'], 'label' => 'SFP']);
    $call('/portas/editar', ['id' => $ps['eth1'], 'is_external' => '1']);
    $call('/portas/editar', ['id' => $pr['eth1'], 'is_external' => '1']);
    $call('/links', ['link_type' => 'ethernet', 'from_node_id' => $ids['SW-01'], 'from_port_id' => $ps['eth1'], 'to_node_id' => $ids['RD-01'], 'to_port_id' => $pr['eth1']]);

    // cabos CB-001..CB-020 (traçado reto do protótipo; fibras; rotas). Folga: sem valor próprio, seguem o padrão do provedor (5 %),
    // gravado aqui em provider_settings (map.cable.slack_pct), igual ao padrão do código.
    $pdo->prepare("INSERT INTO provider_settings (provider_id, setting_key, setting_value, is_secret, updated_at) VALUES (?, 'map.cable.slack_pct', '5', 0, NOW()) ON DUPLICATE KEY UPDATE setting_value = '5', updated_at = NOW()")->execute([$provider]);
    $E = static fn (string $n, string $p = ''): array => [$n, $p];
    $L = static fn (string $id, string $kind, array $a, array $b, array $o = []): array => ['id' => $id, 'kind' => $kind, 'a' => $a, 'b' => $b] + $o + ['fo' => $kind === 'drop' ? 1 : 12, 'route' => '', 'fib' => [1], 'res' => []];
    $links = [
        $L('CB-001', 'backbone', $E('DIO-01', 'f6'), $E('CTO-001', 'SP-1:in'), ['route' => 'R-01', 'fib' => [6], 'res' => [[0.48, 30]]]),
        $L('CB-002', 'distribuicao', $E('CTO-001', 'SP-2:o2'), $E('CTO-002', 'SP-1:in'), ['route' => 'R-01', 'fo' => 2, 'fib' => [1]]),
        $L('CB-003', 'drop', $E('CTO-002', 'SP-1:o2'), $E('CTO-005', 'SP-1:in'), ['route' => 'R-01']),
        $L('CB-004', 'drop', $E('CTO-002', 'SP-2:p2'), $E('CTO-003', 'SP-1:in'), ['route' => 'R-01']),
        $L('CB-005', 'distribuicao', $E('CTO-002', 'SP-2:p3'), $E('CTO-004', 'SP-1:in'), ['route' => 'R-01', 'fo' => 2]),
        $L('CB-006', 'drop', $E('CTO-004', 'SP-1:p1'), $E('TOR-002'), ['route' => 'R-01']),
        $L('CB-007', 'drop', $E('CTO-005', 'SP-1:p1'), $E('CTO-006', 'SP-1:in'), ['route' => 'R-01']),
        $L('CB-008', 'drop', $E('CTO-006', 'SP-1:p1'), $E('CTO-007', 'SP-1:in'), ['route' => 'R-01']),
        $L('CB-009', 'drop', $E('CTO-005', 'SP-1:p2'), $E('CTO-008', 'SP-1:in'), ['route' => 'R-01']),
        $L('CB-010', 'drop', $E('CTO-008', 'SP-1:p1'), $E('CTO-009'), ['route' => 'R-01']),
        $L('CB-011', 'backbone', $E('CTO-001', 'SP-1:o2'), $E('CTO-010', 'SP-1:in'), ['route' => 'R-02', 'fib' => [6]]),
        $L('CB-012', 'drop', $E('CTO-010', 'SP-2:p1'), $E('CTO-011', 'SP-1:in'), ['route' => 'R-02']),
        $L('CB-013', 'drop', $E('CTO-010', 'SP-1:o2'), $E('CTO-012', 'SP-1:in'), ['route' => 'R-02']),
        $L('CB-014', 'drop', $E('CTO-012', 'SP-1:o2'), $E('CTO-013', 'SP-1:in'), ['route' => 'R-02']),
        $L('CB-015', 'drop', $E('CTO-013', 'SP-1:o2'), $E('CTO-014', 'SP-1:in'), ['route' => 'R-02']),
        $L('CB-016', 'drop', $E('CTO-014', 'SP-1:o2'), $E('CTO-015', 'SP-1:in'), ['route' => 'R-02']),
        $L('CB-017', 'drop', $E('CTO-015', 'SP-2:o2'), $E('CTO-016', 'SP-1:in'), ['route' => 'R-02']),
        $L('CB-018', 'drop', $E('CTO-015', 'SP-1:p2'), $E('CTO-017', 'SP-1:in'), ['route' => 'R-02']),
        $L('CB-019', 'drop', $E('CTO-017', 'SP-1:o2'), $E('CTO-018', 'SP-1:in'), ['route' => 'R-02']),
        $L('CB-020', 'drop', $E('CTO-018', 'SP-1:o2'), $E('CTO-019', 'SP-1:in'), ['route' => 'R-02']),
    ];
    $end = static function (array $e) use ($ids, $port, $pd): array {
        [$n, $p] = $e;
        if ($p === '') {
            return [$ids[$n], ''];
        }
        if ($n === 'DIO-01') {
            return [$ids[$n], $pd['dio' . (int) substr($p, 1)]];
        }

        return $port($n, $p);
    };
    $fc = $pdo->prepare('INSERT INTO map_fiber_connections (provider_id, box_node_id, a_link_id, a_fiber, b_port_id, splice, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())');
    foreach ($links as $l) {
        [$fn, $fp] = $end($l['a']);
        [$tn, $tp] = $end($l['b']);
        $body = ['link_type' => $l['kind'], 'code' => $l['id'], 'from_node_id' => $fn, 'from_port_id' => $fp, 'to_node_id' => $tn, 'to_port_id' => $tp,
            'fiber_count' => (string) $l['fo'], 'route_id' => $routes[$l['route']] ?? '', 'path' => json_encode(['pontos' => [], 'reservas' => []])];
        $lid = $call('/links', $body)['link']['id'];
        foreach ($l['res'] as [$t, $m]) {
            $call('/reservas', ['link_id' => $lid, 't' => (string) $t, 'meters' => (string) $m]);
        }
        // fibra ativa (protótipo: fib): a fibra liga na porta de cada ponta que tem porta, dentro da caixa/site daquela ponta
        foreach ([[$fn, $fp], [$tn, $tp]] as [$nid, $pid]) {
            if ($pid === '') {
                continue;
            }
            $box = (int) $pdo->query('SELECT COALESCE(n.parent_node_id, n.id) FROM map_nodes n WHERE n.id = ' . (int) $nid)->fetchColumn();
            $fc->execute([$provider, $box, $lid, $l['fib'][0], $pid, $nid === $ids['DIO-01'] ? 'conector' : 'fusao']);
        }
    }

    // medições do técnico (planilha): CTO-011 em 22/06/2026; as outras sem data na planilha (data = execução do seed)
    $_SESSION['user'] = ['id' => 0, 'login' => 'tecnico_planilha', 'name' => 'Técnico (planilha)', 'role' => 'manager'];
    $today = date('Y-m-d');
    $sp015 = $ports($spl['CTO-015/SP-1']);
    foreach ([['CTO-010', '-11', $today, '', 'valor da planilha; data real não informada'], ['CTO-011', '-21', '2026-06-22', '', 'planilha'],
        ['CTO-012', '-16.5', $today, '', 'valor da planilha; data real não informada'], ['CTO-015', '-10', $today, (string) $sp015['spl_out1'], 'valor da planilha (no SP-1); data real não informada']] as [$c, $v, $d, $p, $note]) {
        $call('/medicoes', ['node_id' => $ids[$c], 'value_dbm' => $v, 'measured_on' => $d, 'port_id' => $p, 'note' => $note]);
    }
} catch (\Throwable $e) {
    fwrite(STDERR, 'Falhou no meio: ' . $e->getMessage() . "\nO mapa ficou parcial: rode de novo (o script apaga e recria tudo).\n");
    exit(1);
}

$counts = [];
foreach (['map_nodes', 'map_ports', 'map_links', 'map_routes', 'map_areas', 'map_link_reserves', 'map_measurements', 'map_fiber_connections'] as $t) {
    $counts[$t] = (int) $pdo->query("SELECT COUNT(*) FROM {$t} WHERE provider_id = {$provider}")->fetchColumn();
}
echo "Demonstração recriada: " . json_encode($counts) . "\n";
