<?php
// A6: diagrama da caixa — trava (5 min), rascunho por usuário+caixa, salvar (splitters, cordões, fibra a fibra,
// porta do cabo no mapa), conflito de revisão, desfazer, troca de razão, remoção, técnico. Fixtures ZZ TESTE.
require __DIR__ . '/common.php';
$tec = ['id' => 0, 'login' => 'zz_teste_tec', 'role' => 'technician'];
$g2 = ['id' => 0, 'login' => 'zz_teste_technician', 'role' => 'manager'];
$D = fn ($path, $f, $s = null) => call($app, 'POST', '/api/mapa/diagrama' . $path, $f, $tok, $s ?? $g);
$get = function ($box, $s = null) use ($app, $g) { $_GET = ['caixa' => (string) $box]; $r = call($app, 'GET', '/api/mapa/diagrama?caixa=' . $box, [], null, $s ?? $g); $_GET = []; return $r; };
$link = fn ($x) => $pdo->query('SELECT * FROM map_links WHERE id=' . (int) $x)->fetch();
$created = [];
try {
    $pop = $id($c(['node_type' => 'pop', 'name' => 'ZZ TESTE POP', 'lat' => '-20.84', 'lng' => '-42.79']));
    $olt = $id($c(['node_type' => 'olt', 'name' => 'ZZ TESTE OLT', 'parent_node_id' => (string) $pop, 'ports_pon' => '2', 'attrs' => '{"tx_padrao_dbm":"7"}']));
    $cto = $id($c(['node_type' => 'cto', 'name' => 'ZZ TESTE CTO D', 'lat' => '-20.85', 'lng' => '-42.80', 'attrs' => '{"capacity":4}']));
    $cto2 = $id($c(['node_type' => 'cto', 'name' => 'ZZ TESTE CTO D2', 'lat' => '-20.86', 'lng' => '-42.81']));
    $r = $P('/links', ['link_type' => 'backbone', 'from_node_id' => $olt, 'from_port_id' => (string) $ports($olt, 'pon')[0]['id'], 'to_node_id' => $cto, 'fiber_count' => '12']);
    $cab = $r[1]['data']['link']['id']; $created[] = $cab;
    $r = $P('/links', ['link_type' => 'drop', 'from_node_id' => $cto, 'to_node_id' => $cto2, 'fiber_count' => '2']);
    $cab2 = $r[1]['data']['link']['id']; $created[] = $cab2;

    [$s, $r] = $get($cto);
    chk('GET diagrama da caixa (sem layout ainda)', $s === 200 && $r['data']['revision'] === 0 && $r['data']['lock'] === null, (string) $s);
    [$s, $r] = $get($cto, $tec); chk('técnico lê o diagrama', $s === 200 && $r['data']['can_edit'] === false);
    chk('técnico não trava 403', $D('/trava', ['caixa' => $cto, 'acao' => 'adquirir'], $tec)[0] === 403);
    $r = $D('/trava', ['caixa' => $cto, 'acao' => 'adquirir']); $token = $r[1]['data']['token'] ?? '';
    chk('gestor trava a caixa', $r[0] === 200 && strlen($token) > 20);
    $r2 = $D('/trava', ['caixa' => $cto, 'acao' => 'adquirir'], $g2);
    chk('outro gestor: 409 "Fulano está editando desde hh:mm"', $r2[0] === 409 && ($r2[1]['locked'] ?? false) && str_contains($r2[1]['message'], 'está editando desde'), $r2[1]['message'] ?? '');
    chk('renovar com o token', $D('/trava', ['caixa' => $cto, 'acao' => 'renovar', 'token' => $token])[0] === 200);
    chk('renovar com token errado 409', $D('/trava', ['caixa' => $cto, 'acao' => 'renovar', 'token' => 'x'])[0] === 409);
    $tokenHash = $pdo->query("SELECT token_hash FROM map_diagram_locks WHERE box_node_id = {$cto}")->fetchColumn();
    chk('só o hash do token fica no banco', $tokenHash === hash('sha256', $token));
    // rascunho
    $payload = ['v' => 1, 'layout' => ['c:' . $cab => [0, 0, 'l'], 's:new1' => [400, 10]], 'splitters' => [['key' => 's:new1', 'id' => null, 'razao' => '1x4'], ['key' => 's:new2', 'id' => null, 'razao' => '1x2']],
        'conns' => [['a' => ['t' => 'f', 'l' => $cab, 'f' => 3], 'b' => ['t' => 'sp', 's' => 's:new1', 'r' => 'in', 'n' => 1], 'splice' => 'fusao'],
                    ['a' => ['t' => 'sp', 's' => 's:new1', 'r' => 'out', 'n' => 1], 'b' => ['t' => 'sp', 's' => 's:new2', 'r' => 'in', 'n' => 1], 'splice' => 'conector'],
                    ['a' => ['t' => 'sp', 's' => 's:new1', 'r' => 'out', 'n' => 2], 'b' => ['t' => 'f', 'l' => $cab2, 'f' => 1], 'splice' => 'fusao'],
                    ['a' => ['t' => 'sp', 's' => 's:new2', 'r' => 'out', 'n' => 1], 'b' => ['t' => 'p', 'p' => $ports($cto, 'fo')[0]['id']], 'splice' => 'conector'],
                    ['a' => ['t' => 'f', 'l' => $cab, 'f' => 4], 'b' => ['t' => 'f', 'l' => $cab2, 'f' => 2], 'splice' => 'passante']], 'cable_ports' => []];
    chk('rascunho do gestor guardado', $D('/rascunho', ['caixa' => $cto, 'base_revision' => 0, 'payload' => json_encode($payload)])[0] === 200);
    $D('/rascunho', ['caixa' => $cto, 'base_revision' => 0, 'payload' => json_encode(['v' => 1, 'splitters' => [], 'conns' => []])], $g2);
    [$s, $r] = $get($cto); chk('ao reabrir, o rascunho é do próprio usuário', ($r['data']['draft']['payload']['splitters'][0]['razao'] ?? '') === '1x4' && $r['data']['lock']['mine'] === true);
    $D('/rascunho/descartar', ['caixa' => $cto], $g2);
    chk('"Descartar" apaga só o rascunho do próprio usuário', (int) $pdo->query("SELECT COUNT(*) FROM map_diagram_drafts WHERE box_node_id = {$cto}")->fetchColumn() === 1);
    // salvar
    chk('salvar sem token 409', $D('/salvar', ['caixa' => $cto, 'base_revision' => 0, 'payload' => json_encode($payload)])[0] === 409);
    chk('salvar sem a trava (outro gestor) 409', $D('/salvar', ['caixa' => $cto, 'token' => $token, 'base_revision' => 0, 'payload' => json_encode($payload)], $g2)[0] === 409);
    $bad = $payload; $bad['conns'][] = ['a' => ['t' => 'f', 'l' => $cab, 'f' => 3], 'b' => ['t' => 'f', 'l' => $cab2, 'f' => 2], 'splice' => 'fusao'];
    $nb = (int) $pdo->query('SELECT COUNT(*) FROM map_nodes')->fetchColumn();
    $r = $D('/salvar', ['caixa' => $cto, 'token' => $token, 'base_revision' => 0, 'payload' => json_encode($bad)]);
    chk('pino ligado duas vezes 422 e nada gravado', $r[0] === 422 && (int) $pdo->query('SELECT COUNT(*) FROM map_nodes')->fetchColumn() === $nb, $msg($r));
    $r = $D('/salvar', ['caixa' => $cto, 'token' => $token, 'base_revision' => 0, 'payload' => json_encode($payload)]);
    chk('salvar o diagrama', $r[0] === 200 && $r[1]['data']['revision'] === 1, $msg($r));
    $sp1 = $r[1]['data']['keys']['s:new1'] ?? 0; $sp2 = $r[1]['data']['keys']['s:new2'] ?? 0;
    chk('splitters persistidos como filhos da caixa', $sp1 > 0 && $sp2 > 0 && (int) $pdo->query("SELECT COUNT(*) FROM map_nodes WHERE parent_node_id = {$cto} AND node_type='splitter'")->fetchColumn() === 2);
    chk('cascata por porta virou cordão (SP saída 1 → SP2 entrada) e SP2 → porta do cliente', (int) $pdo->query("SELECT COUNT(*) FROM map_links WHERE link_type='cordao' AND (from_node_id IN ({$sp1},{$sp2}) OR to_node_id IN ({$sp1},{$sp2}))")->fetchColumn() === 2);
    chk('fibra a fibra gravada (3 ligações com cabo)', (int) $pdo->query("SELECT COUNT(*) FROM map_fiber_connections WHERE box_node_id = {$cto}")->fetchColumn() === 3);
    $L1 = $link($cab); $L2 = $link($cab2);
    chk('o cabo que chega passa a terminar na entrada do splitter (mapa segue o diagrama)', (int) $L1['to_node_id'] === $sp1 && $L1['to_port_id'] !== null);
    chk('o cabo que sai passa a sair da saída 2 do splitter', (int) $L2['from_node_id'] === $sp1 && (int) $pdo->query("SELECT port_num FROM map_ports WHERE id = " . (int) $L2['from_port_id'])->fetchColumn() === 2);
    $lj = json_decode((string) $pdo->query("SELECT layout_json FROM map_diagrams WHERE box_node_id = {$cto}")->fetchColumn(), true);
    chk('posição do splitter criado gravada com a chave definitiva (s:<id>)', ($lj['s:' . $sp1] ?? null) === [400, 10] && !isset($lj['s:new1']) && ($lj['c:' . $cab] ?? null) === [0, 0, 'l'], json_encode($lj));
    chk('salvar apagou o meu rascunho', (int) $pdo->query("SELECT COUNT(*) FROM map_diagram_drafts WHERE box_node_id = {$cto}")->fetchColumn() === 0);
    [$s, $mp] = call($app, 'GET', '/api/mapa', [], null, $g); $mp = $mp['data'];
    chk('GET /api/mapa traz as ligações fibra a fibra da caixa', count(array_filter($mp['fiber_connections'], fn ($x) => $x['box_node_id'] === $cto)) === 3);
    chk('salvar com revisão-base velha 409', $D('/salvar', ['caixa' => $cto, 'token' => $token, 'base_revision' => 0, 'payload' => json_encode($payload)])[0] === 409);
    // desfazer o salvamento do diagrama
    $u = $P('/desfazer', []);
    $L1 = $link($cab);
    chk('desfazer o diagrama remove splitters/cordões/fibra a fibra e devolve o cabo à caixa', $u[0] === 200 && (int) $L1['to_node_id'] === $cto && $L1['to_port_id'] === null
        && (int) $pdo->query("SELECT COUNT(*) FROM map_nodes WHERE parent_node_id = {$cto}")->fetchColumn() === 0 && (int) $pdo->query("SELECT COUNT(*) FROM map_fiber_connections WHERE box_node_id = {$cto}")->fetchColumn() === 0, $msg($u));
    // salvar de novo e trocar a razão do SP1 (religando)
    $r = $D('/salvar', ['caixa' => $cto, 'token' => $token, 'base_revision' => 1, 'payload' => json_encode($payload)]);
    $sp1 = $r[1]['data']['keys']['s:new1'] ?? 0; $sp2 = $r[1]['data']['keys']['s:new2'] ?? 0;
    $p2 = $payload; $p2['splitters'] = [['key' => 's:' . $sp1, 'id' => $sp1, 'razao' => '1x8'], ['key' => 's:' . $sp2, 'id' => $sp2, 'razao' => '1x2']];
    $p2['conns'] = array_map(function ($cn) use ($sp1, $sp2) { foreach (['a', 'b'] as $k) { if (($cn[$k]['s'] ?? '') === 's:new1') { $cn[$k]['s'] = 's:' . $sp1; } if (($cn[$k]['s'] ?? '') === 's:new2') { $cn[$k]['s'] = 's:' . $sp2; } } return $cn; }, $payload['conns']);
    $r = $D('/salvar', ['caixa' => $cto, 'token' => $token, 'base_revision' => 2, 'payload' => json_encode($p2)]);
    chk('trocar a razão do splitter (1x4 → 1x8) mantendo as ligações', $r[0] === 200 && (int) $pdo->query("SELECT COUNT(*) FROM map_ports WHERE node_id = {$sp1} AND port_role='spl_out'")->fetchColumn() === 8 && (int) $link($cab)['to_node_id'] === $sp1, $msg($r));
    // remover o splitter que recebe o cabo: o cabo volta para a caixa (passante)
    $p3 = $p2; $p3['splitters'] = [['key' => 's:' . $sp2, 'id' => $sp2, 'razao' => '1x2']];
    $p3['conns'] = array_values(array_filter($p2['conns'], fn ($cn) => ($cn['a']['s'] ?? '') !== 's:' . $sp1 && ($cn['b']['s'] ?? '') !== 's:' . $sp1));
    $r = $D('/salvar', ['caixa' => $cto, 'token' => $token, 'base_revision' => 3, 'payload' => json_encode($p3)]);
    chk('remover splitter no diagrama devolve o cabo à caixa (passante)', $r[0] === 200 && (int) $link($cab)['to_node_id'] === $cto && $link($cab)['to_port_id'] === null && $pdo->query("SELECT COUNT(*) FROM map_nodes WHERE id = {$sp1}")->fetchColumn() == 0, $msg($r));
    chk('liberar a trava', $D('/trava', ['caixa' => $cto, 'acao' => 'liberar', 'token' => $token])[0] === 200 && $get($cto)[1]['data']['lock'] === null);
    chk('com a trava liberada, outro gestor trava', $D('/trava', ['caixa' => $cto, 'acao' => 'adquirir'], $g2)[0] === 200);
    // rodada 3, item 2: splitter balanceado criado com a CTO liga a saída n na porta n (cordão), num só "desfazer"
    $cw = $id($c(['node_type' => 'cto', 'name' => 'ZZ TESTE CTO W', 'lat' => '-20.87', 'lng' => '-42.82', 'attrs' => '{"capacity":4}']));
    $r = $P('/nos', ['node_type' => 'splitter', 'name' => 'ZZ TESTE spl W', 'parent_node_id' => (string) $cw, 'attrs' => '{"razao":"1x8"}', 'ligar_portas' => '1']);
    $sw = $r[1]['data']['node']['id'] ?? 0;
    $cords = $pdo->query("SELECT o.port_num o, p.port_num p FROM map_links l JOIN map_ports o ON o.id = l.from_port_id JOIN map_ports p ON p.id = l.to_port_id WHERE l.link_type = 'cordao' AND l.from_node_id = {$sw} AND l.to_node_id = {$cw} ORDER BY o.port_num")->fetchAll();
    chk('CTO nova: saídas 1–4 do 1x8 ligadas às portas 1–4 (cordão; 4 portas na CTO)', $r[0] === 200 && count($cords) === 4 && array_reduce($cords, fn ($ok, $x) => $ok && (int) $x['o'] === (int) $x['p'], true), json_encode($cords));
    $u = $P('/desfazer', []);
    chk('desfazer a criação do splitter tira os cordões junto', $u[0] === 200 && (int) $pdo->query("SELECT COUNT(*) FROM map_nodes WHERE id = {$sw}")->fetchColumn() === 0 && (int) $pdo->query("SELECT COUNT(*) FROM map_links WHERE link_type='cordao' AND to_node_id = {$cw}")->fetchColumn() === 0, $msg($u));
    $r = $P('/nos', ['node_type' => 'splitter', 'name' => 'ZZ TESTE spl W2', 'parent_node_id' => (string) $cw, 'attrs' => '{"razao":"20/80"}', 'ligar_portas' => '1']);
    chk('desbalanceado não é ligado às portas', $r[0] === 200 && (int) $pdo->query("SELECT COUNT(*) FROM map_links WHERE link_type='cordao' AND to_node_id = {$cw}")->fetchColumn() === 0);
} catch (Throwable $ex) {
    chk('exceção', false, $ex->getMessage() . ' @' . $ex->getLine());
} finally {
    foreach (array_filter($created) as $x) { $pdo->prepare('DELETE FROM map_links WHERE id = ?')->execute([$x]); }
    $pdo->exec("DELETE FROM map_diagram_locks WHERE box_node_id IN (SELECT id FROM map_nodes WHERE name LIKE 'ZZ TESTE%')");
    $pdo->exec("DELETE FROM map_diagram_drafts WHERE box_node_id IN (SELECT id FROM map_nodes WHERE name LIKE 'ZZ TESTE%')");
    $pdo->exec("DELETE FROM map_diagrams WHERE box_node_id IN (SELECT id FROM map_nodes WHERE name LIKE 'ZZ TESTE%')");
    $pdo->exec("DELETE FROM map_fiber_connections WHERE box_node_id IN (SELECT id FROM map_nodes WHERE name LIKE 'ZZ TESTE%')");
    // splitters criados pelo diagrama não têm o prefixo: saem com as ligações deles antes da limpeza padrão
    $kids = $pdo->query("SELECT k.id FROM map_nodes k JOIN map_nodes p ON p.id = k.parent_node_id WHERE p.name LIKE 'ZZ TESTE%' AND k.name NOT LIKE 'ZZ TESTE%'")->fetchAll(PDO::FETCH_COLUMN);
    if ($kids) { $in = implode(',', array_map('intval', $kids)); $pdo->exec("DELETE FROM map_links WHERE from_node_id IN ({$in}) OR to_node_id IN ({$in})"); $pdo->exec("DELETE FROM map_nodes WHERE id IN ({$in})"); }
    cleanup($pdo, $cnt, $b);
    echo $ok ? "TUDO OK\n" : "HOUVE FALHAS\n";
}
