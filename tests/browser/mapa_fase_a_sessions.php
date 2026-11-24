<?php
// Grava duas sessões de harness (gestor e técnico fictícios, sem usuário no banco) num diretório temporário.
// Imprime JSON {sessionDir, gestor, tecnico}. Remoção: o próprio teste apaga o diretório (prefixo mapa_harness_).
$dir = sys_get_temp_dir() . '/mapa_harness_' . bin2hex(random_bytes(4));
mkdir($dir, 0700);
session_save_path($dir);
session_name('isp_auxiliar_session');
$out = ['sessionDir' => $dir];
foreach (['gestor' => ['login' => 'zz_teste_manager', 'name' => 'Gestor teste', 'role' => 'manager', 'id' => 0], 'tecnico' => ['login' => 'zz_teste_tec', 'name' => 'Técnico teste', 'role' => 'technician', 'id' => 0], 'gestor2' => ['login' => 'zz_teste_technician', 'name' => 'Gestor dois', 'role' => 'manager', 'id' => 0]] as $k => $u) {
    $id = 'harness' . bin2hex(random_bytes(8));
    session_id($id);
    session_start();
    $_SESSION = ['user' => $u];
    session_write_close();
    $out[$k] = $id;
}
echo json_encode($out), "\n";
