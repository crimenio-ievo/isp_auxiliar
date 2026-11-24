<?php
// Banco descartável para as suítes que escrevem (A1/D1 da fase A do mapa): cria isp_auxiliar_mapa_sim pelo socket
// local como root (sem criar usuário nem GRANT), aplica todas as migrations e copia só o mínimo do banco do app
// (providers e provider_settings não secretos), para as suítes não gravarem no banco real.
// Uso: php tests/map/scratch_db.php up | down        (run_all.sh usa com MAP_TESTS_SCRATCH=1)
declare(strict_types=1);
$root = dirname(__DIR__, 2);
require $root . '/backend/bootstrap/autoload.php';
require $root . '/tests/support/ScratchSchema.php';
$name = 'isp_auxiliar_mapa_sim';
$pdo = new PDO('mysql:unix_socket=/run/mysqld/mysqld.sock;charset=utf8mb4', 'root', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$cmd = $argv[1] ?? '';
if ($cmd === 'down') {
    $pdo->exec("DROP DATABASE IF EXISTS `{$name}`");
    echo "schema {$name} removido\n";
    exit(0);
}
if ($cmd !== 'up') {
    fwrite(STDERR, "uso: up | down\n");
    exit(1);
}
$src = getenv('MAP_TESTS_SOURCE_DB') ?: 'isp_auxiliar';
$s = (new Tests\Support\ScratchSchema($root, 'mapa'))->create();
// O app identifica o provedor pela configuração; copia providers e as configurações não secretas.
$pdo->exec("SET FOREIGN_KEY_CHECKS=0");
$pdo->exec("DELETE FROM `{$name}`.provider_settings");
$pdo->exec("DELETE FROM `{$name}`.providers");
$pdo->exec("INSERT INTO `{$name}`.providers SELECT * FROM `{$src}`.providers");
$pdo->exec("INSERT INTO `{$name}`.provider_settings SELECT * FROM `{$src}`.provider_settings WHERE is_secret = 0 AND setting_key NOT LIKE '%password%' AND setting_key NOT LIKE '%token%' AND setting_key NOT LIKE '%secret%'");
$pdo->exec("SET FOREIGN_KEY_CHECKS=1");
echo "schema {$name} pronto (migrations aplicadas; providers e provider_settings não secretos copiados de {$src})\n";
