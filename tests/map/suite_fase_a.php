<?php
// Fase A do /mapa (A3): código automático, ponta solta/troca, duplicidade por porta, CTO dentro de POP, técnico,
// revisão (409), histórico + desfazer, remover e soltar cabos, reservas com t, sangria tudo-ou-nada, DIO, cordão,
// medição/pendência, rotas e áreas. Mesmas regras de fixtures dos outros harnesses (ZZ TESTE, limpeza no fim).
require __DIR__ . '/common.php';

$tec = ['id' => 0, 'login' => 'zz_teste_tec', 'role' => 'technician'];
$g2 = ['id' => 0, 'login' => 'zz_teste_technician', 'role' => 'manager']; // segundo gestor fictício (para conflito)
$L = fn ($f) => $P('/links', $f);
$LE = fn ($f) => $P('/links/editar', $f);
$T = fn ($path, $f) => call($app, 'POST', '/api/mapa' . $path, $f, $tok, $tec);
$P2 = fn ($path, $f) => call($app, 'POST', '/api/mapa' . $path, $f, $tok, $g2);
$lid = fn ($r) => $r[1]['data']['link']['id'] ?? 0;
$node = fn ($nid) => $pdo->query('SELECT * FROM map_nodes WHERE id=' . (int) $nid)->fetch();
$link = fn ($x) => $pdo->query('SELECT * FROM map_links WHERE id=' . (int) $x)->fetch();
$undo = fn () => $P('/desfazer', []);
$created = [];
$C = 'ZZ TESTE ';
$ll = [-20.85, -42.80];

try {
    // ---------- código automático ----------
    $r1 = $c(['node_type' => 'cto', 'name' => $C . 'cto1', 'lat' => '-20.850', 'lng' => '-42.800', 'attrs' => '{"capacity":8}']);
    $r2 = $c(['node_type' => 'cto', 'name' => $C . 'cto2', 'lat' => '-20.852', 'lng' => '-42.802', 'attrs' => '{"capacity":8}']);
    $cto1 = $id($r1);
    $cto2 = $id($r2);
    $code1 = $r1[1]['data']['node']['code'] ?? '';
    $code2 = $r2[1]['data']['node']['code'] ?? '';
    chk('CTO sem código ganha CTO-nnn', preg_match('/^CTO-\d{3}$/', $code1) === 1, $code1);
    chk('sequencial', (int) substr($code2, 4) === (int) substr($code1, 4) + 1, "$code1 → $code2");
    $r = $c(['node_type' => 'cto', 'name' => $C . 'dup', 'code' => $code1, 'lat' => '-20.85', 'lng' => '-42.8']);
    chk('código duplicado no mesmo tipo 409', $r[0] === 409, $msg($r));
    $r = $c(['node_type' => 'ceo', 'name' => $C . 'ceo1', 'code' => $code1, 'lat' => '-20.851', 'lng' => '-42.801']);
    $ceo = $id($r);
    chk('mesmo código em outro tipo é permitido', $r[0] === 200, $msg($r));
    $e(['id' => $cto1, 'name' => $C . 'cto1 renomeada', 'lat' => '-20.8501', 'lng' => '-42.8001']);
    chk('código não muda ao mover/renomear', $node($cto1)['code'] === $code1);
    $r = $e(['id' => $cto2, 'code' => $code1]);
    chk('editar para código de outra CTO 409', $r[0] === 409, $msg($r));

    // ---------- cabo: código, descrição, ponta solta, troca de ponta ----------
    $r = $L(['link_type' => 'distribuicao', 'from_node_id' => $cto1, 'to_node_id' => $cto2, 'description' => 'Encruzilhada', 'fiber_count' => '12']);
    $l1 = $lid($r);
    $created[] = $l1;
    chk('cabo ganha CB-nnn e descrição', preg_match('/^CB-\d{3}$/', $r[1]['data']['link']['code'] ?? '') === 1 && $r[1]['data']['link']['description'] === 'Encruzilhada', $msg($r));
    $r = $L(['link_type' => 'distribuicao', 'from_node_id' => $cto1, 'to_node_id' => $cto2]);
    chk('segundo cabo igual sem porta 409', $r[0] === 409, $msg($r));
    $pc1 = $ports($cto1, 'fo')[0]['id'] ?? null;
    $r = $L(['link_type' => 'distribuicao', 'from_node_id' => $cto1, 'to_node_id' => $cto2, 'from_port_id' => (string) $pc1]);
    $created[] = $lid($r);
    chk('segundo cabo no mesmo par com porta 200 (decisão 5)', $r[0] === 200, $msg($r));
    $r = $L(['link_type' => 'drop', 'from_node_id' => $cto1, 'to_lat' => '-20.853', 'to_lng' => '-42.803']);
    $loose = $lid($r);
    $created[] = $loose;
    chk('cabo com ponta B solta 200', $r[0] === 200 && $r[1]['data']['link']['to_node_id'] === null && abs($r[1]['data']['link']['to_lat'] + 20.853) < 1e-6, $msg($r));
    $r = $L(['link_type' => 'drop', 'from_lat' => '-20.854', 'from_lng' => '-42.804', 'to_lat' => '-20.855', 'to_lng' => '-42.805']);
    $created[] = $lid($r);
    chk('cabo com as duas pontas soltas 200', $r[0] === 200, $msg($r));
    $r = $L(['link_type' => 'ethernet', 'from_node_id' => $cto1, 'to_lat' => '-20.85', 'to_lng' => '-42.8']);
    chk('ethernet com ponta solta 422', $r[0] === 422, $msg($r));
    $r = $L(['link_type' => 'drop', 'from_node_id' => $cto1]);
    chk('sem destino nem coordenada 422', $r[0] === 422, $msg($r));
    $r = $LE(['id' => $loose, 'to_node_id' => (string) $ceo]);
    chk('ligar a ponta solta numa caixa (troca de ponta)', $r[0] === 200 && $r[1]['data']['link']['to_node_id'] === $ceo && $r[1]['data']['link']['to_lat'] === null, $msg($r));
    $r = $LE(['id' => $loose, 'to_node_id' => '', 'to_lat' => '-20.856', 'to_lng' => '-42.806']);
    chk('soltar a ponta de novo', $r[0] === 200 && $r[1]['data']['link']['to_node_id'] === null, $msg($r));

    // ---------- CTO dentro de POP ----------
    $pop = $id($c(['node_type' => 'pop', 'name' => $C . 'POP', 'lat' => '-20.84', 'lng' => '-42.79']));
    $r = $c(['node_type' => 'cto', 'name' => $C . 'cto no pop', 'parent_node_id' => (string) $pop]);
    $ctoPop = $id($r);
    chk('CTO filha de POP sem coordenada própria', $r[0] === 200 && $r[1]['data']['node']['lat'] === null, $msg($r));

    // ---------- técnico ----------
    [$s, $rr] = call($app, 'GET', '/api/mapa', [], null, $tec);
    chk('técnico lê o mapa (200) como técnico', $s === 200 && ($rr['data']['user']['role'] ?? '') === 'tecnico' && ($rr['data']['user']['can_edit'] ?? true) === false, (string) $s);
    foreach ([['/nos', ['node_type' => 'cto', 'name' => $C . 'x', 'lat' => '1', 'lng' => '1']], ['/nos/editar', ['id' => $cto1, 'name' => 'x']], ['/nos/excluir', ['id' => $cto1]],
        ['/links', ['link_type' => 'drop', 'from_node_id' => $cto1, 'to_node_id' => $cto2]], ['/links/editar', ['id' => $l1, 'label' => 'x']], ['/links/excluir', ['id' => $l1]],
        ['/links/dividir', ['id' => $l1, 'lat' => '-20.851', 'lng' => '-42.801']], ['/portas/editar', ['id' => $pc1, 'label' => 'x']], ['/rotas', ['name' => 'x']],
        ['/reservas', ['link_id' => $l1, 'meters' => '10']], ['/desfazer', []], ['/pendencias/resolver', ['id' => 1]], ['/areas', ['name' => 'x']]] as [$path, $body]) {
        chk("técnico em $path → 403", $T($path, $body)[0] === 403);
    }
    $r = $T('/medicoes', ['node_id' => $cto1, 'value_dbm' => '-18,5', 'measured_on' => date('Y-m-d')]);
    chk('técnico lança medição', $r[0] === 200 && abs(($r[1]['data']['measurement']['value_dbm'] ?? 0) + 18.5) < 1e-9, $msg($r));
    chk('medição fora da faixa 422', $T('/medicoes', ['node_id' => $cto1, 'value_dbm' => '-60'])[0] === 422);
    chk('medição com data futura 422', $T('/medicoes', ['node_id' => $cto1, 'value_dbm' => '-20', 'measured_on' => date('Y-m-d', strtotime('+3 days'))])[0] === 422);
    chk('medição em POP 422', $T('/medicoes', ['node_id' => $pop, 'value_dbm' => '-20'])[0] === 422);
    $r = $T('/pendencias', ['node_id' => $cto1, 'description' => 'Tampa quebrada']);
    $issue = $r[1]['data']['issue']['id'] ?? 0;
    chk('técnico registra pendência', $r[0] === 200 && $issue > 0, $msg($r));
    chk('pendência sem alvo 422', $T('/pendencias', ['description' => 'x'])[0] === 422);
    chk('medição sem CSRF 419', call($app, 'POST', '/api/mapa/medicoes', ['node_id' => $cto1, 'value_dbm' => '-20'], null, $tec)[0] === 419);
    $r = $P('/pendencias/resolver', ['id' => $issue, 'note' => 'trocada']);
    chk('gestor resolve a pendência', $r[0] === 200 && $r[1]['data']['issue']['status'] === 'resolvida', $msg($r));
    [$s, $rr] = call($app, 'GET', '/api/mapa', [], null, $g);
    chk('GET traz medições, pendências, rotas, áreas, reservas e parâmetros', $s === 200 && isset($rr['data']['measurements'], $rr['data']['issues'], $rr['data']['routes'], $rr['data']['areas'], $rr['data']['reserves'], $rr['data']['power']['unbalanced']['20/80']));
    chk('parâmetros de potência (decisão 6)', ($rr['data']['power']['atten_db_km'] ?? 0) == 0.35 && ($rr['data']['power']['balanced']['1x8'] ?? 0) == 10.5 && ($rr['data']['power']['unbalanced']['5/95'][0] ?? 0) == 14.6);

    // ---------- revisão (409) ----------
    $rev = (int) $node($cto2)['revision'];
    $r = $e(['id' => $cto2, 'name' => $C . 'cto2 v2', 'revision' => (string) $rev]);
    chk('edição com revisão atual 200', $r[0] === 200, $msg($r));
    $r = $e(['id' => $cto2, 'name' => $C . 'cto2 v3', 'revision' => (string) $rev]);
    chk('edição com revisão velha 409', $r[0] === 409 && ($r[1]['conflict'] ?? false) === true, $msg($r));

    // ---------- histórico + desfazer ----------
    $pdo->exec("DELETE FROM map_history WHERE actor_key='zz_teste_manager'"); // começa limpo para contar
    $x = $id($c(['node_type' => 'cto', 'name' => $C . 'undo', 'lat' => '-20.857', 'lng' => '-42.807']));
    $e(['id' => $x, 'name' => $C . 'undo a']);
    $e(['id' => $x, 'name' => $C . 'undo ab']);
    $e(['id' => $x, 'name' => $C . 'undo abc']);
    $n = (int) $pdo->query("SELECT COUNT(DISTINCT group_id) FROM map_history WHERE actor_key='zz_teste_manager'")->fetchColumn();
    chk('três edições seguidas do nome viram uma entrada', $n === 2, "grupos=$n");
    $_GET = ['entidade' => 'node', 'id' => (string) $x];
    [$s, $h] = call($app, 'GET', '/api/mapa/historico?entidade=node&id=' . $x, [], null, $g);
    $_GET = [];
    chk('registro do elemento com quem/quando/o quê e desfazer na mais recente', $s === 200 && count($h['data']['rows']) === 2 && $h['data']['rows'][0]['can_undo'] === true && $h['data']['undo']['count'] === 2, json_encode($h['data']['undo'] ?? null));
    $r = $undo();
    chk('desfazer volta o nome original', $r[0] === 200 && $node($x)['name'] === $C . 'undo', $msg($r));
    $r = $undo();
    chk('desfazer de novo remove a CTO criada', $r[0] === 200 && $node($x) === false, $msg($r));
    $kept = (int) $pdo->query("SELECT COUNT(*) FROM map_history WHERE actor_key='zz_teste_manager'")->fetchColumn();
    chk('histórico nunca é apagado (2 originais + 2 desfazer)', $kept === 4, (string) $kept);
    // ---------- refazer (rodada 3, item 10): desfazer o desfazer mais recente, mesmas regras de conflito ----------
    $redo = fn () => $P('/refazer', []);
    $who = function () use ($app, $g) { [, $d] = call($app, 'GET', '/api/mapa', [], null, $g); return $d['data']['user'] ?? []; };
    $u = $who();
    chk('dados do mapa trazem o rótulo do refazer', ($u['redo_label'] ?? '') !== '' && str_contains((string) $u['redo_label'], 'criado'), json_encode([$u['undo_label'] ?? null, $u['redo_label'] ?? null]));
    $r = $redo();
    chk('refazer recria a CTO desfeita', $r[0] === 200 && $node($x) !== false && $node($x)['name'] === $C . 'undo' && str_starts_with((string) ($r[1]['data']['message'] ?? ''), 'Refeito: '), $msg($r));
    $r = $redo();
    chk('refazer de novo volta o nome "abc"', $r[0] === 200 && $node($x)['name'] === $C . 'undo abc', $msg($r));
    $r = $redo();
    chk('sem mais nada para refazer: 409', $r[0] === 409 && str_contains($msg($r), 'Nada para refazer'), $msg($r));
    $u = $who();
    chk('rótulo do desfazer aponta o refazer mais recente', str_starts_with((string) ($u['undo_label'] ?? ''), 'refeito: ') && ($u['redo_label'] ?? null) === null, json_encode([$u['undo_label'] ?? null, $u['redo_label'] ?? null]));
    $r = $undo();
    chk('desfazer depois de refazer volta o nome original', $r[0] === 200 && $node($x)['name'] === $C . 'undo', $msg($r));
    $r = $redo();
    chk('e o refazer volta "abc" de novo', $r[0] === 200 && $node($x)['name'] === $C . 'undo abc', $msg($r));
    $undo();
    $e(['id' => $x, 'notes' => 'alteração nova']);
    $r = $redo();
    chk('alteração nova descarta o refazer (409)', $r[0] === 409, $msg($r));
    $undo();
    $P2('/nos/editar', ['id' => $x, 'notes' => 'outro gestor mexeu']);
    $r = $redo();
    chk('não refaz se outro alterou depois (409, mesma regra do desfazer)', $r[0] === 409 && str_contains($msg($r), 'depois'), $msg($r));
    $pdo->exec("UPDATE map_history SET undone_by='x' WHERE actor_key='zz_teste_manager' AND undone_by IS NULL");
    // conflito: outro gestor mexe depois → não desfaz
    $e(['id' => $cto2, 'notes' => 'nota do gestor 1']);
    $P2('/nos/editar', ['id' => $cto2, 'notes' => 'nota do gestor 2']);
    $r = $undo();
    chk('não desfaz se outro alterou depois (409)', $r[0] === 409, $msg($r));
    $pdo->exec("UPDATE map_history SET undone_by='x' WHERE actor_key='zz_teste_manager' AND undone_by IS NULL"); // descarta o pendente

    // ---------- remover com cabos: bloqueia; "remover e soltar cabos" explícito; desfazer religa ----------
    $sp = $id($c(['node_type' => 'splitter', 'name' => $C . 'spl', 'parent_node_id' => (string) $cto2, 'attrs' => '{"razao":"1x4"}']));
    $r = $P('/nos/excluir', ['id' => $cto2]);
    chk('remover CTO com cabos e splitter 409 com opção de soltar', $r[0] === 409 && ($r[1]['can_release'] ?? false) === true, $msg($r));
    $r = $P('/nos/excluir', ['id' => $cto2, 'soltar_cabos' => '1']);
    $lk1 = $link($l1);
    chk('remover e soltar cabos: CTO e splitter saem, cabo fica com ponta solta na coordenada', $r[0] === 200 && $node($cto2) === false && $node($sp) === false && $lk1['to_node_id'] === null && abs((float) $lk1['to_lat'] + 20.852) < 1e-6, $msg($r));
    $r = $undo();
    $lk1 = $link($l1);
    chk('desfazer recria CTO, splitter e portas e religa o cabo', $r[0] === 200 && $node($cto2) !== false && $node($sp) !== false && (int) $lk1['to_node_id'] === $cto2 && count($ports($sp)) === 5, $msg($r));

    // ---------- reservas (t) e inversão ----------
    $r = $P('/reservas', ['link_id' => $l1, 't' => '0.25', 'meters' => '30', 'label' => 'poste']);
    $res1 = $r[1]['data']['reserve']['id'] ?? 0;
    chk('reserva com posição relativa', $r[0] === 200 && abs((float) $r[1]['data']['reserve']['t'] - 0.25) < 1e-9, $msg($r));
    chk('reserva com t fora de 0..1 422', $P('/reservas', ['link_id' => $l1, 't' => '1.5', 'meters' => '30'])[0] === 422);
    $L1 = $link($l1);
    $r = $LE(['id' => $l1, 'from_node_id' => (string) $L1['to_node_id'], 'to_node_id' => (string) $L1['from_node_id'], 'from_port_id' => '', 'to_port_id' => '']);
    $t = (float) $pdo->query('SELECT t FROM map_link_reserves WHERE id=' . (int) $res1)->fetchColumn();
    chk('inverter o sentido leva a reserva para 1 − t', $r[0] === 200 && abs($t - 0.75) < 1e-9, $msg($r) . " t=$t");

    // ---------- sangria ----------
    $na = $id($c(['node_type' => 'cto', 'name' => $C . 'sang A', 'lat' => '-20.860', 'lng' => '-42.810']));
    $nb = $id($c(['node_type' => 'cto', 'name' => $C . 'sang B', 'lat' => '-20.860', 'lng' => '-42.800']));
    $path = json_encode(['pontos' => [[-20.861, -42.8075], [-20.861, -42.8025]], 'reservas' => [], 'folga_pct' => 10]);
    $r = $L(['link_type' => 'backbone', 'from_node_id' => $na, 'to_node_id' => $nb, 'path' => $path, 'length_m' => '1000', 'fiber_count' => '12', 'code' => 'ZZT-1']);
    $ls = $lid($r);
    $created[] = $ls;
    $P('/reservas', ['link_id' => $ls, 't' => '0.2', 'meters' => '20']);
    $P('/reservas', ['link_id' => $ls, 't' => '0.8', 'meters' => '40']);
    $before = $link($ls);
    $ctrl = (function () { return $this->container; })->call($app)->get(App\Controllers\MapController::class);
    $ctrl->failSplitAt = 'meio';
    $cntN = $cnt('map_nodes');
    $cntL = $cnt('map_links');
    $r = $P('/links/dividir', ['id' => $ls, 'lat' => '-20.8611', 'lng' => '-42.805', 'node_type' => 'cto', 'name' => $C . 'sangria', 'splitter' => '1x8']);
    $ctrl->failSplitAt = null;
    chk('falha no meio da sangria: nada gravado (tudo-ou-nada)', $r[0] === 500 && $cnt('map_nodes') === $cntN && $cnt('map_links') === $cntL && $link($ls)['path_json'] === $before['path_json'], $msg($r));
    chk('sangria com fibra do splitter fora do cabo 422', $P('/links/dividir', ['id' => $ls, 'lat' => '-20.8611', 'lng' => '-42.805', 'node_type' => 'cto', 'name' => $C . 'sangria', 'splitter' => '1x8', 'fibra_splitter' => '13'])[0] === 422);
    chk('sangria com fibra para o splitter numa caixa sem splitter 422 (nada gravado)', $P('/links/dividir', ['id' => $ls, 'lat' => '-20.8611', 'lng' => '-42.805', 'node_type' => 'cto', 'name' => $C . 'sangria', 'splitter' => '', 'fibra_splitter' => '2'])[0] === 422 && $cnt('map_nodes') === $cntN);
    $r = $P('/links/dividir', ['id' => $ls, 'lat' => '-20.8611', 'lng' => '-42.805', 'node_type' => 'cto', 'name' => $C . 'sangria', 'splitter' => '1x8', 'fibra_splitter' => '2', 'revision' => (string) $before['revision']]);
    $A = $r[1]['data']['a'] ?? [];
    $B = $r[1]['data']['b'] ?? [];
    $box = $r[1]['data']['box']['id'] ?? 0;
    $created[] = $B['id'] ?? 0;
    chk('sangria cria a caixa e divide em -A/-B', $r[0] === 200 && $A['code'] === 'ZZT-1-A' && $B['code'] === 'ZZT-1-B' && $A['id'] === $ls, $msg($r));
    $spl = (int) $pdo->query("SELECT id FROM map_nodes WHERE parent_node_id=" . (int) $box . " AND node_type='splitter'")->fetchColumn();
    chk('A chega na entrada do splitter novo; B sai da caixa (passante)', $A['to_node_id'] === $spl && $A['to_port_id'] !== null && $B['from_node_id'] === $box && $B['from_port_id'] === null && $B['to_node_id'] === $nb);
    $fcs = $pdo->query('SELECT a_link_id, a_fiber, a_port_id, b_link_id, b_fiber, b_port_id, splice FROM map_fiber_connections WHERE box_node_id=' . (int) $box . ' ORDER BY a_fiber')->fetchAll();
    $pass = array_filter($fcs, static fn ($x) => $x['splice'] === 'passante' && (int) $x['a_link_id'] === $ls && (int) $x['b_link_id'] === (int) $B['id'] && $x['a_fiber'] === $x['b_fiber']);
    $toSpl = array_values(array_filter($fcs, static fn ($x) => $x['splice'] === 'fusao' && (int) $x['a_link_id'] === $ls && (int) $x['a_fiber'] === 2 && (int) $x['b_port_id'] === (int) $A['to_port_id']));
    chk('sangria: 11 fibras passantes número com número (F2 fora) e F2 de A fundida na entrada do splitter', count($fcs) === 12 && count($pass) === 11 && !array_filter($pass, static fn ($x) => (int) $x['a_fiber'] === 2) && count($toSpl) === 1, json_encode($fcs));
    chk('rodada 4: sangria marca a ponta de sangria de cada trecho (A.sangria_to = B.sangria_from = caixa)', (int) ($A['attrs_json']['sangria_to'] ?? 0) === (int) $box && (int) ($B['attrs_json']['sangria_from'] ?? 0) === (int) $box && !isset($A['attrs_json']['sangria_from']) && !isset($B['attrs_json']['sangria_to']), json_encode([$A['attrs_json'], $B['attrs_json']]));
    chk('traçado repartido (1 ponto em cada)', count($A['path_json']['pontos']) === 1 && count($B['path_json']['pontos']) === 1 && ($A['path_json']['folga_pct'] ?? null) == 10);
    chk('comprimento manual rateado pela geometria (soma 1000)', abs($A['length_m'] + $B['length_m'] - 1000) < 0.02 && abs($A['length_m'] - 500) < 15, $A['length_m'] . ' + ' . $B['length_m']);
    $resA = $pdo->query('SELECT meters, t FROM map_link_reserves WHERE link_id=' . (int) $ls)->fetchAll();
    $resB = $pdo->query('SELECT meters, t FROM map_link_reserves WHERE link_id=' . (int) $B['id'])->fetchAll();
    chk('reservas repartidas pelo corte (20 m em A, 40 m em B, t reescalado)', count($resA) === 1 && (float) $resA[0]['meters'] == 20 && abs((float) $resA[0]['t'] - 0.4) < 0.03 && count($resB) === 1 && (float) $resB[0]['meters'] == 40 && abs((float) $resB[0]['t'] - 0.6) < 0.03, json_encode([$resA, $resB]));
    chk('sangria perto da ponta 422', $P('/links/dividir', ['id' => $B['id'], 'lat' => '-20.86', 'lng' => '-42.80001'])[0] === 422);
    chk('sangria longe do cabo 422', $P('/links/dividir', ['id' => $B['id'], 'lat' => '-20.87', 'lng' => '-42.803'])[0] === 422);
    $r = $undo();
    $after = $link($ls);
    chk('desfazer a sangria recompõe o cabo original', $r[0] === 200 && $after['code'] === 'ZZT-1' && (int) $after['to_node_id'] === $nb && $after['path_json'] === $before['path_json'] && (float) $after['length_m'] == 1000 && $link($B['id']) === false && $node($box) === false && $node($spl) === false, $msg($r));
    chk('rodada 4: desfazer a sangria tira a marca de sangria do cabo original', !isset(($after['attrs_json'] ?? [])['sangria_to']), json_encode($after['attrs_json']));
    chk('desfazer a sangria remove a fibra a fibra da caixa', (int) $pdo->query('SELECT COUNT(*) FROM map_fiber_connections WHERE box_node_id=' . (int) $box)->fetchColumn() === 0);
    $rs = $pdo->query('SELECT meters, t FROM map_link_reserves WHERE link_id=' . (int) $ls . ' ORDER BY t')->fetchAll();
    chk('reservas voltam ao cabo original com o t original', count($rs) === 2 && abs((float) $rs[0]['t'] - 0.2) < 1e-9 && abs((float) $rs[1]['t'] - 0.8) < 1e-9, json_encode($rs));
    // encaixar caixa existente (solta) no cabo
    $solta = $id($c(['node_type' => 'ceo', 'name' => $C . 'solta', 'lat' => '-20.8612', 'lng' => '-42.8051']));
    $r = $P('/links/dividir', ['id' => $ls, 'lat' => '-20.8612', 'lng' => '-42.8051', 'node_id' => (string) $solta]);
    $created[] = $r[1]['data']['b']['id'] ?? 0;
    chk('encaixar caixa solta no cabo (sangria com caixa existente) move a caixa para a linha', $r[0] === 200 && $r[1]['data']['a']['to_node_id'] === $solta && abs((float) $node($solta)['lat'] + 20.861) < 0.0001, $msg($r));
    $np = (int) $pdo->query("SELECT COUNT(*) FROM map_fiber_connections WHERE box_node_id=" . (int) $solta . " AND splice='passante' AND a_fiber=b_fiber")->fetchColumn();
    chk('encaixar sem fibra do splitter: as 12 fibras passam (passante) e A fica na caixa sem porta', $np === 12 && $r[1]['data']['a']['to_port_id'] === null, (string) $np);
    $A2 = $r[1]['data']['a'];
    $B2 = $r[1]['data']['b'];
    $r2 = $P('/links/dividir', ['id' => $B2['id'], 'lat' => '-20.8612', 'lng' => '-42.8030', 'node_type' => 'cto', 'name' => $C . 'sangria2']);
    $created[] = $r2[1]['data']['b']['id'] ?? 0;
    $box2 = (int) ($r2[1]['data']['box']['id'] ?? 0);
    chk('rodada 4: sangria de um trecho B: o novo A mantém a ponta de origem marcada e ganha a nova; o novo B só tem a nova', $r2[0] === 200 && (int) ($r2[1]['data']['a']['attrs_json']['sangria_from'] ?? 0) === $solta && (int) ($r2[1]['data']['a']['attrs_json']['sangria_to'] ?? 0) === $box2 && (int) ($r2[1]['data']['b']['attrs_json']['sangria_from'] ?? 0) === $box2 && !isset($r2[1]['data']['b']['attrs_json']['sangria_to']), $msg($r2) . json_encode([$A2['attrs_json'] ?? null, $r2[1]['data']['a']['attrs_json'] ?? null, $r2[1]['data']['b']['attrs_json'] ?? null]));

    // ---------- DIO: cordão interno + cabo externo na mesma porta; cordão só dentro do site ----------
    $olt = $id($c(['node_type' => 'olt', 'name' => $C . 'OLT', 'parent_node_id' => (string) $pop, 'ports_pon' => '4']));
    $dio = $id($c(['node_type' => 'dio', 'name' => $C . 'DIO', 'parent_node_id' => (string) $pop, 'attrs' => '{"capacidade":12}']));
    $pon2 = $ports($olt, 'pon')[1]['id'];
    $f6 = $ports($dio, 'dio')[5]['id'];
    $r = $L(['link_type' => 'cordao', 'from_node_id' => $olt, 'to_node_id' => $dio, 'from_port_id' => (string) $pon2, 'to_port_id' => (string) $f6]);
    $created[] = $lid($r);
    chk('cordão PON → DIO F6 (mesmo site)', $r[0] === 200 && str_starts_with($r[1]['data']['link']['code'], 'CD-'), $msg($r));
    $sa = $id($c(['node_type' => 'splitter', 'name' => $C . 'spl A', 'parent_node_id' => (string) $na, 'attrs' => '{"razao":"20/80"}']));
    $inA = $ports($sa, 'spl_in')[0]['id'];
    $r = $L(['link_type' => 'backbone', 'from_node_id' => $dio, 'to_node_id' => $sa, 'from_port_id' => (string) $f6, 'to_port_id' => (string) $inA]);
    $created[] = $lid($r);
    chk('cabo externo na mesma porta do DIO (D4)', $r[0] === 200, $msg($r));
    $r = $L(['link_type' => 'backbone', 'from_node_id' => $dio, 'to_node_id' => $nb, 'from_port_id' => (string) $f6]);
    chk('segundo cabo externo na mesma porta do DIO 409', $r[0] === 409, $msg($r));
    $r = $L(['link_type' => 'cordao', 'from_node_id' => $sa, 'to_node_id' => $nb]);
    chk('cordão entre caixas diferentes 422', $r[0] === 422, $msg($r));
    $sb = $id($c(['node_type' => 'splitter', 'name' => $C . 'spl A2', 'parent_node_id' => (string) $na, 'attrs' => '{"razao":"1x8"}']));
    $r = $L(['link_type' => 'cordao', 'from_node_id' => $sa, 'to_node_id' => $sb, 'from_port_id' => (string) $ports($sa, 'spl_out')[0]['id'], 'to_port_id' => (string) $ports($sb, 'spl_in')[0]['id']]);
    $created[] = $lid($r);
    chk('cascata: cordão da saída 20% para a entrada de outro splitter da caixa', $r[0] === 200, $msg($r));

    // ---------- rotas e áreas ----------
    $r = $P('/rotas', ['name' => 'ZZ TESTE rota', 'color' => '#2563eb', 'link_id' => (string) $ls]);
    $rt = $r[1]['data']['route']['id'] ?? 0;
    chk('nova rota (R-nn) já atribuída ao cabo', $r[0] === 200 && preg_match('/^R-\d{2}$/', $r[1]['data']['route']['code']) === 1 && (int) $link($ls)['route_id'] === $rt, $msg($r));
    chk('cor inválida 422', $P('/rotas', ['name' => 'x', 'color' => 'azul'])[0] === 422);
    $r = $undo();
    chk('desfazer a nova rota tira a rota do cabo e apaga a rota', $r[0] === 200 && $link($ls)['route_id'] === null && (int) $pdo->query('SELECT COUNT(*) FROM map_routes WHERE id=' . (int) $rt)->fetchColumn() === 0, $msg($r));
    $r = $P('/areas', ['name' => $C . 'Cidade']);
    $ar1 = $r[1]['data']['area']['id'] ?? 0;
    $r = $P('/areas', ['name' => $C . 'Bairro', 'parent_area_id' => (string) $ar1]);
    $ar2 = $r[1]['data']['area']['id'] ?? 0;
    chk('área hierárquica', $r[0] === 200 && (int) $r[1]['data']['area']['parent_area_id'] === $ar1, $msg($r));
    chk('área-mãe gerando ciclo 422', $P('/areas/editar', ['id' => $ar1, 'parent_area_id' => (string) $ar2])[0] === 422);
    $r = $e(['id' => $na, 'area_id' => (string) $ar2]);
    chk('caixa recebe área', $r[0] === 200 && $r[1]['data']['node']['area_id'] === $ar2, $msg($r));
    $r = $e(['id' => $olt, 'area_id' => (string) $ar2]);
    chk('equipamento não guarda área própria (vem do site)', $r[0] === 200 && $r[1]['data']['node']['area_id'] === null, $msg($r));
    chk('excluir área com área dentro 409', $P('/areas/excluir', ['id' => $ar1])[0] === 409);
    // ---------- cor da área (rodada 3, item 17): guardada junto da geometria, sem migration ----------
    $areaOf = function (int $aid) use ($app, $g): ?array { [, $d] = call($app, 'GET', '/api/mapa', [], null, $g); foreach ($d['data']['areas'] ?? [] as $a) { if ((int) $a['id'] === $aid) { return $a; } } return null; };
    $poly = json_encode([[-20.85, -42.80], [-20.85, -42.79], [-20.86, -42.79]]);
    $r = $P('/areas', ['name' => $C . 'Colorida', 'geometry' => $poly, 'color' => '#2563EB']);
    $ac = (int) ($r[1]['data']['area']['id'] ?? 0);
    $a = $areaOf($ac);
    chk('área criada com cor: API devolve color e a geometria como lista', $r[0] === 200 && ($a['color'] ?? null) === '#2563eb' && is_array($a['geometry_json'] ?? null) && count($a['geometry_json']) === 3, json_encode($a));
    $rev = fn (int $aid) => (int) $pdo->query('SELECT revision FROM map_areas WHERE id=' . $aid)->fetchColumn();
    $r = $P('/areas/editar', ['id' => $ac, 'revision' => (string) $rev($ac), 'color' => '#c2410c']);
    $a = $areaOf($ac);
    chk('trocar só a cor mantém o polígono', $r[0] === 200 && $a['color'] === '#c2410c' && count($a['geometry_json']) === 3, json_encode($a));
    $r = $P('/areas/editar', ['id' => $ac, 'revision' => (string) $rev($ac), 'geometry' => json_encode([[-20.85, -42.80], [-20.85, -42.79], [-20.86, -42.79], [-20.86, -42.80]])]);
    $a = $areaOf($ac);
    chk('trocar só o polígono mantém a cor', $r[0] === 200 && $a['color'] === '#c2410c' && count($a['geometry_json']) === 4, json_encode($a));
    $r = $undo();
    $a = $areaOf($ac);
    chk('desfazer volta o polígono anterior com a cor', $r[0] === 200 && $a['color'] === '#c2410c' && count($a['geometry_json']) === 3, json_encode($a));
    chk('cor inválida 422', $P('/areas/editar', ['id' => $ac, 'revision' => (string) $rev($ac), 'color' => 'azul'])[0] === 422);
    $r = $P('/areas/editar', ['id' => $ac, 'revision' => (string) $rev($ac), 'color' => '']);
    $raw = (string) $pdo->query('SELECT geometry_json FROM map_areas WHERE id=' . $ac)->fetchColumn();
    chk('cor vazia volta ao padrão e grava a lista no formato antigo', $r[0] === 200 && $areaOf($ac)['color'] === null && str_starts_with($raw, '[['), $raw);
    $r = $P('/areas', ['name' => $C . 'Sem contorno', 'color' => '#7c3aed']);
    $a = $areaOf((int) ($r[1]['data']['area']['id'] ?? 0));
    chk('área sem polígono com cor: geometria nula, cor guardada', $r[0] === 200 && $a['geometry_json'] === null && $a['color'] === '#7c3aed', json_encode($a));
    $P('/areas/excluir', ['id' => (int) $a['id']]);
    $P('/areas/excluir', ['id' => $ac]);
    $P('/areas/excluir', ['id' => $ar2]);
    $P('/areas/excluir', ['id' => $ar1]);
} catch (Throwable $ex) {
    chk('exceção', false, $ex->getMessage() . ' @' . $ex->getLine());
} finally {
    // cabos com ponta solta não saem pela limpeza padrão (que procura por nós ZZ TESTE)
    foreach (array_filter($created) as $x) {
        $pdo->prepare('DELETE FROM map_links WHERE id = ?')->execute([$x]);
    }
    $pdo->exec("DELETE FROM map_routes WHERE name LIKE 'ZZ TESTE%'");
    $pdo->exec("DELETE FROM map_areas WHERE name LIKE 'ZZ TESTE%' AND parent_area_id IS NOT NULL");
    $pdo->exec("DELETE FROM map_areas WHERE name LIKE 'ZZ TESTE%'");
    $pdo->exec("DELETE FROM map_fiber_connections WHERE box_node_id IN (SELECT id FROM map_nodes WHERE name LIKE 'ZZ TESTE%')");
    cleanup($pdo, $cnt, $b);
    echo $ok ? "TUDO OK\n" : "HOUVE FALHAS\n";
}
