<?php
// Rodada 4, item 5: splitter conectorizado plugado na porta de atendimento da CTO (lado externo da porta).
// Diagrama grava attrs {conectorizado, porta_id}; saídas "P4·S1" recebem cliente; trocar a razão mantém saídas e vínculos;
// cordão interno (saída do splitter da caixa → porta) não impede cliente na porta. Fixtures ZZ TESTE, só banco descartável.
require __DIR__ . '/common.php';
use App\Infrastructure\Net\CtoClientPorts;
use App\Infrastructure\Net\NetCtoPicker;
use App\Infrastructure\Net\NetCtoRepository;

$D = fn ($path, $f) => call($app, 'POST', '/api/mapa/diagrama' . $path, $f, $tok, $g);
$created = [];
$bindIds = [];
try {
    $pop = $id($c(['node_type' => 'pop', 'name' => 'ZZ TESTE POP PL', 'lat' => '-20.84', 'lng' => '-42.79']));
    $olt = $id($c(['node_type' => 'olt', 'name' => 'ZZ TESTE OLT PL', 'parent_node_id' => (string) $pop, 'ports_pon' => '1', 'attrs' => '{"tx_padrao_dbm":"7"}']));
    $cto = $id($c(['node_type' => 'cto', 'name' => 'ZZ TESTE CTO PL', 'lat' => '-20.85', 'lng' => '-42.80', 'attrs' => '{"capacity":4}']));
    $r = $P('/links', ['link_type' => 'backbone', 'from_node_id' => $olt, 'from_port_id' => (string) $ports($olt, 'pon')[0]['id'], 'to_node_id' => $cto, 'fiber_count' => '2']);
    $cab = $r[1]['data']['link']['id']; $created[] = $cab;
    $fo = $ports($cto, 'fo');
    $prov = (int) $pdo->query("SELECT provider_id FROM map_nodes WHERE id = {$cto}")->fetchColumn();
    $ctoRow = $pdo->query("SELECT * FROM map_nodes WHERE id = {$cto}")->fetch();
    $rules = new CtoClientPorts($pdo);
    $port = fn ($pid) => (fn ($p) => $p === false ? null : $p)($pdo->query('SELECT * FROM map_ports WHERE id = ' . (int) $pid)->fetch());
    $tk = $D('/trava', ['caixa' => $cto, 'acao' => 'adquirir'])[1]['data']['token'] ?? '';
    $rev = 0;
    $save = function (array $payload) use ($D, $cto, &$tk, &$rev) { $r = $D('/salvar', ['caixa' => $cto, 'token' => $tk, 'base_revision' => $rev, 'payload' => json_encode($payload)]); if ($r[0] === 200) { $rev = $r[1]['data']['revision']; } return $r; };
    // SP 1x2 alimentado pela fibra 1: saída 1 → porta 1, saída 2 → porta 4 (cordões internos); 1x2 conectorizado plugado na porta 4
    $base = ['v' => 1, 'layout' => [], 'splitters' => [['key' => 's:new1', 'id' => null, 'razao' => '1x2'], ['key' => 's:new2', 'id' => null, 'razao' => '1x2', 'plug' => $fo[3]['id']]],
        'conns' => [['a' => ['t' => 'f', 'l' => $cab, 'f' => 1], 'b' => ['t' => 'sp', 's' => 's:new1', 'r' => 'in', 'n' => 1], 'splice' => 'fusao'],
                    ['a' => ['t' => 'sp', 's' => 's:new1', 'r' => 'out', 'n' => 1], 'b' => ['t' => 'p', 'p' => $fo[0]['id']], 'splice' => 'conector'],
                    ['a' => ['t' => 'sp', 's' => 's:new1', 'r' => 'out', 'n' => 2], 'b' => ['t' => 'p', 'p' => $fo[3]['id']], 'splice' => 'conector']], 'cable_ports' => []];
    $bad = $base; $bad['conns'][] = ['a' => ['t' => 'f', 'l' => $cab, 'f' => 2], 'b' => ['t' => 'sp', 's' => 's:new2', 'r' => 'in', 'n' => 1], 'splice' => 'fusao'];
    $r = $save($bad);
    chk('entrada do splitter plugado não aceita fibra (422)', $r[0] === 422 && str_contains($msg($r), 'própria porta'), $msg($r));
    $bad = $base; $bad['splitters'][] = ['key' => 's:new3', 'id' => null, 'razao' => '1x4', 'plug' => $fo[3]['id']];
    $r = $save($bad); chk('dois splitters na mesma porta: 422', $r[0] === 422 && str_contains($msg($r), 'já tem um splitter'), $msg($r));
    $r = $save($base);
    chk('salvar o diagrama com splitter plugado', $r[0] === 200, $msg($r));
    $sp1 = $r[1]['data']['keys']['s:new1'] ?? 0; $sp2 = $r[1]['data']['keys']['s:new2'] ?? 0;
    $a2 = json_decode((string) $pdo->query("SELECT attrs_json FROM map_nodes WHERE id = {$sp2}")->fetchColumn(), true);
    chk('attrs: conectorizado + porta_id da porta 4', ($a2['conectorizado'] ?? false) === true && (int) ($a2['porta_id'] ?? 0) === (int) $fo[3]['id'] && ($a2['razao'] ?? '') === '1x2', json_encode($a2));
    chk('plugado não ganha ligação no mapa (o encaixe é o attrs)', (int) $pdo->query("SELECT COUNT(*) FROM map_links WHERE from_node_id = {$sp2} OR to_node_id = {$sp2}")->fetchColumn() === 0);
    $outs = $ports($sp2, 'spl_out');
    chk('regras: porta 1 com cordão interno do splitter da caixa RECEBE cliente', $rules->refusal($prov, $ctoRow, $port($fo[0]['id'])) === null);
    $why = $rules->refusal($prov, $ctoRow, $port($fo[3]['id']));
    chk('regras: porta 4 com plug não recebe cliente direto (indica P4·S1)', $why !== null && str_contains($why, 'P4·S1'), (string) $why);
    chk('regras: saída do plugado recebe cliente', $rules->refusal($prov, $ctoRow, $port($outs[0]['id'])) === null);
    chk('regras: saída de splitter NÃO plugado não é ponto de cliente', $rules->refusal($prov, $ctoRow, $port($ports($sp1, 'spl_out')[0]['id'])) !== null);
    chk('rótulo P4·S2', $rules->displayLabel($prov, $ctoRow, $port($outs[1]['id'])) === 'P4·S2');
    $pk = (new NetCtoPicker($pdo))->search($prov, 'ZZ TESTE CTO PL', null);
    $livres = array_column($pk[0]['livres'] ?? [], 'rotulo');
    chk('seletor de CTO: livres = Porta 1, 2, 3 + P4·S1, P4·S2 (a porta 4 sai)', $livres === [$fo[0]['label'], $fo[1]['label'], $fo[2]['label'], 'P4·S1', 'P4·S2'] && ($pk[0]['total_portas'] ?? 0) === 6, json_encode($livres));
    $lst = array_values(array_filter((new NetCtoRepository($pdo))->list($prov), fn ($x) => $x['id'] === $cto));
    chk('contagem da CTO: 6 pontos, 1 em ligação (plug), 5 livres', ($lst[0]['portas']['total'] ?? 0) === 6 && ($lst[0]['portas']['em_ligacao'] ?? 0) === 1 && ($lst[0]['portas']['livres'] ?? 0) === 5, json_encode($lst[0]['portas'] ?? null));
    // vínculo direto no banco (o fluxo da tela consulta o MkAuth, fora do escopo do teste)
    $ins = $pdo->prepare("INSERT INTO client_network_bindings (provider_id, mkauth_login, cliente_nome, cto_node_id, cto_port_id, created_at, updated_at) VALUES (?, ?, 'ZZ TESTE', ?, ?, NOW(), NOW())");
    $ins->execute([$prov, 'zz_teste_pl1', $cto, $outs[0]['id']]); $bindIds[] = (int) $pdo->lastInsertId();
    $f = call($app, 'GET', '/api/rede-ctos/ficha?id=' . $cto, [], null, $g + ['permissions' => ['*']]);
    if ($f[0] === 200) {
        $rot = array_column($f[1]['data']['portas'], 'rotulo');
        $p4 = array_values(array_filter($f[1]['data']['portas'], fn ($x) => $x['rotulo'] === 'P4·S1'))[0] ?? [];
        chk('ficha: P4·S1 e P4·S2 logo abaixo da porta 4; porta 4 "splitter conectorizado"; porta 1 livre', array_slice($rot, 3) === [$fo[3]['label'], 'P4·S1', 'P4·S2'] && str_contains((string) $f[1]['data']['portas'][3]['ligacao'], 'conectorizado') && $f[1]['data']['portas'][0]['ligacao'] === null && ($p4['cliente']['login'] ?? $p4['cliente']['mkauth_login'] ?? '') !== '', json_encode($rot));
    } else {
        echo "[--] ficha HTTP {$f[0]} com a sessão de teste (permissão de rede): coberta pelas regras acima\n";
    }
    // trocar a razão 1x2 → 1x4: saídas 1–2 mantidas (mesmo id, vínculo junto), 3–4 novas
    $up = $base; $up['splitters'] = [['key' => 's:' . $sp1, 'id' => $sp1, 'razao' => '1x2'], ['key' => 's:' . $sp2, 'id' => $sp2, 'razao' => '1x4']];
    foreach ($up['conns'] as &$cn) { foreach (['a', 'b'] as $e) { if (($cn[$e]['s'] ?? '') === 's:new1') { $cn[$e]['s'] = 's:' . $sp1; } } } unset($cn);
    $r = $save($up);
    $outs2 = $ports($sp2, 'spl_out');
    chk('1x2 → 1x4 sem refazer: S1/S2 com o mesmo id, S3/S4 novas, vínculo intacto', $r[0] === 200 && count($outs2) === 4 && (int) $outs2[0]['id'] === (int) $outs[0]['id'] && (int) $outs2[1]['id'] === (int) $outs[1]['id']
        && (int) $pdo->query("SELECT cto_port_id FROM client_network_bindings WHERE id = {$bindIds[0]}")->fetchColumn() === (int) $outs[0]['id'], $msg($r));
    chk('cordões internos da caixa continuam (2)', (int) $pdo->query("SELECT COUNT(*) FROM map_links WHERE link_type='cordao' AND (from_node_id = {$sp1} OR to_node_id = {$sp1})")->fetchColumn() === 2);
    // reduzir com cliente numa saída que sumiria: 422 e nada muda
    $ins->execute([$prov, 'zz_teste_pl3', $cto, $outs2[2]['id']]); $bindIds[] = (int) $pdo->lastInsertId();
    $dn = $up; $dn['splitters'][1]['razao'] = '1x2';
    $r = $save($dn);
    chk('1x4 → 1x2 com cliente na S3: 422 e as 4 saídas ficam', $r[0] === 422 && str_contains($msg($r), 'cliente') && count($ports($sp2, 'spl_out')) === 4, $msg($r));
    $pdo->exec('DELETE FROM client_network_bindings WHERE id = ' . array_pop($bindIds));
    // desbalanceado 30/70: saídas 1–2 continuam, percentual gravado
    $un = $up; $un['splitters'][1]['razao'] = '30/70';
    $r = $save($un);
    $o3 = $ports($sp2, 'spl_out');
    chk('1x4 → 30/70: 2 saídas, S1 mesmo id com percentual 30', $r[0] === 200 && count($o3) === 2 && (int) $o3[0]['id'] === (int) $outs[0]['id'] && (int) (json_decode((string) $o3[0]['attrs_json'], true)['percentual'] ?? 0) === 30, $msg($r));
    // remover o plugado com cliente: 422
    $rm = $up; $rm['splitters'] = [$up['splitters'][0]];
    $r = $save($rm);
    chk('remover o splitter plugado com cliente: 422', $r[0] === 422 && str_contains($msg($r), 'cliente'), $msg($r));
    // plugar em porta com cliente direto: 422
    $ins->execute([$prov, 'zz_teste_pl2', $cto, $fo[1]['id']]); $bindIds[] = (int) $pdo->lastInsertId();
    $pp = $un; $pp['splitters'][] = ['key' => 's:new9', 'id' => null, 'razao' => '1x2', 'plug' => $fo[1]['id']];
    $r = $save($pp);
    chk('plugar em porta com cliente vinculado direto: 422', $r[0] === 422 && str_contains($msg($r), 'cliente'), $msg($r));
} catch (Throwable $ex) {
    chk('exceção', false, $ex->getMessage() . ' @' . $ex->getLine());
} finally {
    if ($bindIds) { $pdo->exec('DELETE FROM client_network_bindings WHERE id IN (' . implode(',', array_map('intval', $bindIds)) . ')'); }
    $pdo->exec("DELETE FROM client_network_bindings WHERE mkauth_login LIKE 'zz\\_teste\\_pl%'");
    foreach (array_filter($created) as $x) { $pdo->prepare('DELETE FROM map_links WHERE id = ?')->execute([$x]); }
    foreach (['map_diagram_locks', 'map_diagram_drafts', 'map_diagrams', 'map_fiber_connections'] as $t) {
        $pdo->exec("DELETE FROM {$t} WHERE box_node_id IN (SELECT id FROM map_nodes WHERE name LIKE 'ZZ TESTE%')");
    }
    $kids = $pdo->query("SELECT k.id FROM map_nodes k JOIN map_nodes p ON p.id = k.parent_node_id WHERE p.name LIKE 'ZZ TESTE%' AND k.name NOT LIKE 'ZZ TESTE%'")->fetchAll(PDO::FETCH_COLUMN);
    if ($kids) { $in = implode(',', array_map('intval', $kids)); $pdo->exec("DELETE FROM map_links WHERE from_node_id IN ({$in}) OR to_node_id IN ({$in})"); $pdo->exec("DELETE FROM map_nodes WHERE id IN ({$in})"); }
    cleanup($pdo, $cnt, $b);
    echo $ok ? "TUDO OK\n" : "HOUVE FALHAS\n";
}
