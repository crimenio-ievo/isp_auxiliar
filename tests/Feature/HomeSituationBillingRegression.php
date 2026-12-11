<?php

declare(strict_types=1);

use App\Infrastructure\MkAuth\MkAuthDatabase;

require dirname(__DIR__, 2) . '/backend/bootstrap/autoload.php';

/**
 * Dados de cobrança dos cartões das listas da Home (/clientes?situacao=...), com casos controlados.
 *
 * 1) Texto do motivo (sem banco): atraso, vence hoje, vence no futuro, várias faturas, sem fatura.
 * 2) O SQL real de MkAuthDatabase (derivada agregada + ordem) contra um schema MySQL DESCARTÁVEL
 *    (`isp_auxiliar_home_cobranca_sim`, criado e apagado aqui; datas relativas a CURDATE()).
 *    Nunca toca o MkAuth: o banco do .89 está desatualizado e o MkAuth é somente leitura.
 */

$n = 0;
$assert = static function (bool $ok, string $msg) use (&$n): void {
    if (!$ok) {
        throw new RuntimeException("Verificação falhou: {$msg}");
    }
    $n++;
};
$eq = static function (string $got, string $expected, string $msg) use ($assert): void {
    $assert($got === $expected, "{$msg}\n  esperado: {$expected}\n  veio:     {$got}");
};

// 1) Texto (linhas cruas como o banco devolve: tudo string).
$r = static fn (array $row, int $grace = 5): string => MkAuthDatabase::situationReason($row, $grace);
$eq($r(['bloqueado' => 'sim', 'blocked_days' => '12', 'overdue_days' => '31', 'oldest_due' => '2026-11-10', 'oldest_value' => '149.90', 'overdue_count' => '3', 'next_days' => '20']),
    'Bloqueado há 12 dias · fatura vencida há 31 dias (venc. 10/11/2026, R$ 149,90) · 3 faturas vencidas', 'bloqueado com atraso e várias faturas');
$eq($r(['bloqueado' => 'sim', 'blocked_days' => '1', 'overdue_days' => '17', 'oldest_due' => '2026-11-24', 'oldest_value' => '1500', 'overdue_count' => '1']),
    'Bloqueado há 1 dia · fatura vencida há 17 dias (venc. 24/11/2026, R$ 1.500,00)', 'bloqueado singular, uma fatura, milhar');
$eq($r(['bloqueado' => 'sim', 'blocked_days' => null, 'overdue_days' => null, 'overdue_count' => '0', 'next_days' => null]),
    'Bloqueado', 'bloqueado sem data de bloqueio e sem fatura vencida');
$eq($r(['bloqueado' => 'nao', 'status_corte' => 'down', 'overdue_days' => '20', 'oldest_due' => '2026-11-21', 'oldest_value' => '99.9', 'overdue_count' => '1']),
    'Velocidade reduzida · fatura vencida há 20 dias (venc. 21/11/2026, R$ 99,90)', 'reduzido (sem dias de bloqueio)');
$eq($r(['bloqueado' => 'nao', 'overdue_days' => '40', 'oldest_due' => '2026-11-01', 'oldest_value' => '50.00', 'overdue_count' => '2']),
    'Fatura vencida há 40 dias (venc. 01/11/2026, R$ 50,00) · 2 faturas vencidas', 'atenção com duas faturas');
$eq($r(['bloqueado' => 'nao', 'overdue_days' => '1', 'oldest_due' => '2026-12-10', 'oldest_value' => '70', 'overdue_count' => '1', 'next_days' => '29']),
    'Em dia · fatura vencida há 1 dia, dentro do prazo (venc. 10/12/2026, R$ 70,00)', 'em dia: vencida dentro da tolerância tem prioridade sobre a próxima');
$eq($r(['bloqueado' => 'nao', 'overdue_days' => '6', 'oldest_due' => '2026-12-05', 'oldest_value' => '70', 'overdue_count' => '1']),
    'Fatura vencida há 6 dias (venc. 05/12/2026, R$ 70,00)', 'tolerância 5: 6 dias já é atenção');
$eq($r(['bloqueado' => 'nao', 'overdue_days' => '5', 'oldest_due' => '2026-12-06', 'oldest_value' => '70', 'overdue_count' => '1']),
    'Em dia · fatura vencida há 5 dias, dentro do prazo (venc. 06/12/2026, R$ 70,00)', 'tolerância 5: 5 dias ainda é em dia');
$eq($r(['bloqueado' => 'nao', 'overdue_days' => null, 'overdue_count' => '0', 'next_due' => '2026-12-11', 'next_days' => '0', 'next_value' => '120.00']),
    'Em dia · próxima fatura vence hoje (venc. 11/12/2026, R$ 120,00)', 'vence hoje');
$eq($r(['bloqueado' => 'nao', 'overdue_days' => null, 'overdue_count' => '0', 'next_due' => '2026-12-15', 'next_days' => '4', 'next_value' => '80.5']),
    'Em dia · próxima fatura vence em 4 dias (venc. 15/12/2026, R$ 80,50)', 'vence no futuro');
$eq($r(['bloqueado' => 'nao', 'overdue_days' => null, 'overdue_count' => '0', 'next_due' => '2026-12-12', 'next_days' => '1', 'next_value' => '']),
    'Em dia · próxima fatura vence em 1 dia (venc. 12/12/2026)', 'vence amanhã, sem valor');
$eq($r(['bloqueado' => 'nao', 'overdue_days' => null, 'overdue_count' => null, 'next_due' => null, 'next_days' => null, 'next_value' => null]),
    'Em dia · sem fatura em aberto', 'sem fatura');

// 2) SQL real contra schema descartável.
$schema = 'isp_auxiliar_home_cobranca_sim';
$pdo = new PDO('mysql:unix_socket=/run/mysqld/mysqld.sock;charset=utf8mb4', 'root', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
if ((int) $pdo->query("SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='{$schema}'")->fetchColumn() > 0) {
    throw new RuntimeException("Schema descartável {$schema} já existe: preservar e parar.");
}
$pdo->exec("CREATE DATABASE `{$schema}`");

try {
    $pdo->exec("USE `{$schema}`");
    // Só as colunas que a lista e a contagem leem (tipos como no MkAuth).
    $pdo->exec("CREATE TABLE sis_cliente (id INT AUTO_INCREMENT PRIMARY KEY, uuid_cliente VARCHAR(48) DEFAULT '', nome VARCHAR(100), login VARCHAR(64),
        cpf_cnpj VARCHAR(20) DEFAULT '', fone VARCHAR(20) DEFAULT '', celular VARCHAR(20) DEFAULT '', bairro VARCHAR(60) DEFAULT '', cidade VARCHAR(60) DEFAULT '',
        estado VARCHAR(2) DEFAULT '', cep VARCHAR(10) DEFAULT '', venc VARCHAR(2) DEFAULT '10', plano VARCHAR(64) DEFAULT 'P', cli_ativado VARCHAR(1) DEFAULT 's',
        bloqueado ENUM('sim','nao') DEFAULT 'nao', status_corte ENUM('full','down','bloq') DEFAULT 'full', data_bloq DATETIME NULL,
        endereco VARCHAR(100) DEFAULT '', numero VARCHAR(10) DEFAULT '', complemento VARCHAR(60) DEFAULT '', cadastro DATETIME NULL, last_update DATETIME NULL)");
    $pdo->exec("CREATE TABLE sis_plano (nome VARCHAR(64), uuid_plano VARCHAR(48), valor VARCHAR(20), tecnologia VARCHAR(20))");
    $pdo->exec("CREATE TABLE sis_lanc (id INT AUTO_INCREMENT PRIMARY KEY, login VARCHAR(255), datavenc DATETIME, datapag DATETIME NULL,
        status VARCHAR(255), valor VARCHAR(50), deltitulo TINYINT(1) NULL)");
    $pdo->exec("INSERT INTO sis_plano VALUES ('P', 'u-p', '149.90', 'fibra')");

    $client = $pdo->prepare('INSERT INTO sis_cliente (nome, login, cli_ativado, bloqueado, status_corte, data_bloq) VALUES (?, ?, ?, ?, ?, ' . "IF(? IS NULL, NULL, CURDATE() - INTERVAL ? DAY + INTERVAL 8 HOUR))");
    $addClient = static function (string $nome, string $login, string $ativo = 's', string $bloq = 'nao', string $corte = 'full', ?int $bloqDaysAgo = null) use ($client): void {
        $client->execute([$nome, $login, $ativo, $bloq, $corte, $bloqDaysAgo, $bloqDaysAgo]);
    };
    $title = $pdo->prepare('INSERT INTO sis_lanc (login, datavenc, datapag, status, valor, deltitulo) VALUES (?, CURDATE() + INTERVAL ? DAY, ' . "IF(? = 1, NOW(), NULL), ?, ?, ?)");
    $addTitle = static function (string $login, int $offsetDays, string $valor, string $status = 'aberto', bool $paid = false, int $deleted = 0) use ($title): void {
        $title->execute([$login, $offsetDays, $paid ? 1 : 0, $status, $valor, $deleted]);
    };

    // Bloqueado há 12 dias, 2 vencidas (a mais antiga é a que gerou o atraso) + 1 futura.
    $addClient('Ana Bloqueada', 'ana_bloq', 's', 'sim', 'bloq', 12);
    $addTitle('ana_bloq', -31, '149.90', 'vencido');
    $addTitle('ana_bloq', -20, '99.90', 'vencido');
    $addTitle('ana_bloq', 10, '149.90');
    // Reduzido, 20 dias de atraso (menos que Ana: vem depois).
    $addClient('Beto Reduzido', 'beto_down', 's', 'nao', 'down');
    $addTitle('beto_down', -20, '79.90', 'vencido');
    // Bloqueado manual sem fatura vencida e sem data de bloqueio: fim da lista.
    $addClient('Aldo Bloqueio Manual', 'aldo_man', 's', 'sim', 'bloq', null);
    // Atenção: 40 dias; título pago e título excluído mais antigos não contam; login com caixa/espaço diferente casa.
    $addClient('Carla Atencao', 'carla_at');
    $addTitle(' CARLA_AT ', -40, '50.00', 'vencido');
    $addTitle('carla_at', -9, '60.00', 'vencido');
    $addTitle('carla_at', -70, '50.00', 'pago', true);
    $addTitle('carla_at', -100, '50.00', 'vencido', false, 1);
    $addTitle('carla_at', -200, '50.00', 'cancelado'); // cancelado não é fatura em aberto
    // Atenção: 6 dias (menos que Carla).
    $addClient('Davi Atencao', 'davi_at');
    $addTitle('davi_at', -6, '70.00', 'vencido');
    // Em dia: vence hoje.
    $addClient('Edu Vence Hoje', 'edu_hoje');
    $addTitle('edu_hoje', 0, '120.00');
    // Em dia: vence em 4 dias (+ carnê futuro que não conta como vencida).
    $addClient('Fabi Futuro', 'fabi_fut');
    $addTitle('fabi_fut', 4, '80.50');
    $addTitle('fabi_fut', 34, '80.50');
    $addTitle('fabi_fut', 64, '80.50');
    // Em dia: vencida há 1 dia (dentro da tolerância) + próxima em 29.
    $addClient('Gabi Tolerancia', 'gabi_tol');
    $addTitle('gabi_tol', -1, '70.00', 'vencido');
    $addTitle('gabi_tol', 29, '70.00');
    // Em dia: sem nenhum título.
    $addClient('Hugo Sem Fatura', 'hugo_sem');
    $addTitle('hugo_sem', -90, '10.00', 'cancelado'); // só cancelada: segue sem fatura em aberto
    $addTitle('hugo_sem', 40, '10.00', 'cancelado');
    // Desativado (cancelado) com atraso: fora de todas as listas.
    $addClient('Ivo Cancelado', 'ivo_cancel', 'n', 'sim', 'bloq', 30);
    $addTitle('ivo_cancel', -60, '149.90', 'vencido');

    $db = new MkAuthDatabase('localhost', '3306', $schema, 'root', '');
    $list = static function (string $situation) use ($db): array {
        $out = [];
        foreach ($db->listClientsBySituation($situation, 5, 50, 0) as $row) {
            $out[$row['login']] = $row['situation_reason'];
        }

        return $out;
    };
    $today = new DateTimeImmutable((string) $pdo->query('SELECT CURDATE()')->fetchColumn());
    $d = static fn (int $offset): string => $today->modify(($offset >= 0 ? '+' : '') . $offset . ' days')->format('d/m/Y');

    $counts = $db->homeSituationCounts(5);
    $assert($counts === ['bloqueados' => 3, 'atencao' => 2, 'em_dia' => 4], 'contagens: ' . json_encode($counts));

    $blocked = $list('bloqueados');
    $assert(array_keys($blocked) === ['ana_bloq', 'beto_down', 'aldo_man'], 'bloqueados por maior atraso: ' . implode(',', array_keys($blocked)));
    $eq($blocked['ana_bloq'], 'Bloqueado há 12 dias · fatura vencida há 31 dias (venc. ' . $d(-31) . ', R$ 149,90) · 2 faturas vencidas', 'SQL: bloqueado');
    $eq($blocked['beto_down'], 'Velocidade reduzida · fatura vencida há 20 dias (venc. ' . $d(-20) . ', R$ 79,90)', 'SQL: reduzido');
    $eq($blocked['aldo_man'], 'Bloqueado', 'SQL: bloqueio manual sem data');

    $attention = $list('atencao');
    $assert(array_keys($attention) === ['carla_at', 'davi_at'], 'atenção por maior atraso: ' . implode(',', array_keys($attention)));
    $eq($attention['carla_at'], 'Fatura vencida há 40 dias (venc. ' . $d(-40) . ', R$ 50,00) · 2 faturas vencidas', 'SQL: atenção ignora pago e excluído');
    $eq($attention['davi_at'], 'Fatura vencida há 6 dias (venc. ' . $d(-6) . ', R$ 70,00)', 'SQL: atenção 6 dias');

    $ok = $list('em_dia');
    $assert(array_keys($ok) === ['gabi_tol', 'edu_hoje', 'fabi_fut', 'hugo_sem'], 'em dia por vencimento mais próximo: ' . implode(',', array_keys($ok)));
    $eq($ok['gabi_tol'], 'Em dia · fatura vencida há 1 dia, dentro do prazo (venc. ' . $d(-1) . ', R$ 70,00)', 'SQL: tolerância');
    $eq($ok['edu_hoje'], 'Em dia · próxima fatura vence hoje (venc. ' . $d(0) . ', R$ 120,00)', 'SQL: vence hoje');
    $eq($ok['fabi_fut'], 'Em dia · próxima fatura vence em 4 dias (venc. ' . $d(4) . ', R$ 80,50)', 'SQL: futuro');
    $eq($ok['hugo_sem'], 'Em dia · sem fatura em aberto', 'SQL: sem fatura');

    $assert(!isset($blocked['ivo_cancel']) && !isset($attention['ivo_cancel']) && !isset($ok['ivo_cancel']), 'cancelado fora das listas');

    // Paginação mantém a ordem (página 2 começa onde a 1 parou).
    $page2 = $db->listClientsBySituation('em_dia', 5, 2, 2);
    $assert(array_column($page2, 'login') === ['fabi_fut', 'hugo_sem'], 'paginação em dia');
} finally {
    $pdo->exec("DROP DATABASE IF EXISTS `{$schema}`");
}

echo "HomeSituationBillingRegression: {$n} checks passed\n";
