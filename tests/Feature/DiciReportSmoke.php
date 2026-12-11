<?php

declare(strict_types=1);

// Smoke do relatório DICI: análise pura (sem banco), CSVs, permissão do menu e rotas. Rodar: php tests/Feature/DiciReportSmoke.php

require dirname(__DIR__, 2) . '/backend/bootstrap/autoload.php';

use App\Infrastructure\MkAuth\MkAuthDatabase;
use App\Services\Reports\DiciReport;

$root = dirname(__DIR__, 2);
$checks = 0;
$assert = static function (bool $ok, string $msg) use (&$checks): void {
    if (!$ok) {
        throw new RuntimeException($msg);
    }
    $checks++;
};

$report = new DiciReport(new MkAuthDatabase('', '', '', '', ''));
$cnpj = '21731819000107';
$n = 0;
$row = static function (array $over = []) use (&$n, $cnpj): array {
    $n++;

    return $over + [
        'uuid_nfcom' => 'N' . $n, 'numero' => (string) (100 + $n), 'emissao' => '2026-09-30 00:00:00', 'cnpj' => $cnpj, 'total_itens' => '99.90',
        'cliente_texto' => 'U' . $n . '|Cliente ' . $n . '|3|000', 'cliente_id' => $n, 'login' => 'login' . $n, 'nome' => 'Cliente ' . $n,
        'cidade' => 'Coimbra', 'cidade_ibge' => '3116704', 'local_dici' => 'r', 'cpf_cnpj' => '123.456.789-09', 'cliente_plano' => 'P',
        'plano_nome' => 'P', 'tecnologia' => 'H', 'veldown' => '100000', 'plano_matches' => 1,
    ];
};

// Mês padrão = mês anterior; mês inválido cai no padrão.
$assert($report->defaultMonth(new DateTimeImmutable('2026-12-11')) === '2026-11', 'mês padrão é o anterior');
$assert($report->defaultMonth(new DateTimeImmutable('2027-01-05')) === '2026-12', 'mês padrão cruza o ano');
$assert($report->normalizeMonth('2026-13') === $report->defaultMonth() && $report->normalizeMonth('2026-09') === '2026-09', 'mês validado');
$assert($report->formatSpeed(10.0) === '10' && $report->formatSpeed(0.5) === '0,5' && $report->formatSpeed(2.0) === '2' && $report->formatSpeed(1024.0) === '1024', 'velocidade com vírgula e sem zeros');

// Cenário base: PF fibra 100, PF rádio 10 e 2, PJ, fallback por valor, e todas as pendências.
$rows = [
    $row(), $row(),
    $row(['tecnologia' => 'D', 'veldown' => '10000', 'local_dici' => 'u', 'cidade' => 'Paula Cândido', 'cidade_ibge' => '3148301']),
    $row(['tecnologia' => 'D', 'veldown' => '2000']),
    $row(['cpf_cnpj' => '12.345.678/0001-95']),
    $row(['tecnologia' => 'D', 'veldown' => '0', 'total_itens' => '149.90', 'plano_nome' => 'Suspenso']), // fallback rural 149,90 => 10
    $row(['veldown' => '0', 'total_itens' => '120.00']),                       // sem velocidade
    $row(['veldown' => '0', 'total_itens' => '149.90', 'local_dici' => 'u']), // fallback só rural => sem velocidade
    $row(['tecnologia' => 'X']),                                               // tecnologia desconhecida
    $row(['cpf_cnpj' => '123']),                                               // documento inválido
    $row(['cidade_ibge' => '']),                                               // sem IBGE
    $row(['local_dici' => '']),                                                // sem local
    $row(['cliente_id' => null, 'login' => null, 'nome' => null, 'cliente_texto' => 'ZZ|Fulano Sem Cadastro|3|1']), // sem cliente
    $row(['plano_matches' => 2]),                                              // plano ambíguo
    $row(['cidade' => 'COIMBRA ', 'cidade_ibge' => '3124005']),                // cidade x IBGE (Ervália predominante)
    $row(['cidade' => 'Ervália', 'cidade_ibge' => '3124005']),
    $row(['cidade' => 'Ervalia', 'cidade_ibge' => '3124005']),
];
$rows[] = $rows[0]; // nota repetida (mesmo uuid_nfcom) é ignorada
$res = $report->analyze('2026-09', $rows, 3);
$c = $res['controls'];
$assert($c['notas_validas'] === 17, 'notas válidas (sem a repetida): ' . $c['notas_validas']);
$assert($c['notas_sem_cliente'] === 1, 'notas sem cliente');
$assert($c['processando'] === 3 && $c['confere'] === true, 'processando e conferência');
$assert($c['acessos'] + $c['notas_sem_cliente'] + $c['excluidas_por_pendencia'] === $c['notas_validas'], 'totais fecham');
$assert($c['fallback_valor'] === 1, 'um fallback por valor (rural 149,90)');
$types = array_count_values(array_column($res['pending'], 'tipo'));
foreach (['sem_velocidade' => 2, 'tecnologia_desconhecida' => 1, 'documento_invalido' => 1, 'sem_ibge' => 1, 'sem_local_dici' => 1, 'nota_sem_cliente' => 1, 'plano_ambiguo' => 1, 'cidade_x_ibge' => 1] as $type => $qty) {
    $assert(($types[$type] ?? 0) === $qty, "pendência {$type}: esperado {$qty}, obtido " . ($types[$type] ?? 0));
}
$divergent = array_values(array_filter($res['pending'], static fn (array $p): bool => $p['tipo'] === 'cidade_x_ibge'));
$assert(str_contains($divergent[0]['detalhe'], 'predominante') && $divergent[0]['login'] !== '', 'divergência cidade x IBGE traz login e detalhe');
$assert(count($res['alerts']) >= 2, 'alertas: processando e rádio sem código');
$group = $res['groups'][$cnpj];
$byKey = [];
foreach ($group['rows'] as $r) {
    $byKey[$r['cod_ibge'] . '|' . $r['tipo_cliente'] . '|' . $r['tipo_atendimento'] . '|' . $r['tipo_meio'] . '|' . $r['tipo_tecnologia'] . '|' . $report->formatSpeed((float) $r['velocidade'])] = $r['acessos'];
}
$assert(($byKey['3116704|PF|RURAL|fibra|FTTH|100'] ?? 0) === 2, 'PF rural fibra 100 = 2');
$assert(($byKey['3148301|PF|URBANO|radio|' . DiciReport::TECNOLOGIA_PENDENTE . '|10'] ?? 0) === 1, 'PF urbano rádio 10');
$assert(($byKey['3116704|PF|RURAL|radio|' . DiciReport::TECNOLOGIA_PENDENTE . '|2'] ?? 0) === 1, 'PF rural rádio 2');
$assert(($byKey['3116704|PF|RURAL|radio|' . DiciReport::TECNOLOGIA_PENDENTE . '|10'] ?? 0) === 1, 'fallback 149,90 rural => 10 Mbps');
$assert(($byKey['3116704|PJ|RURAL|fibra|FTTH|100'] ?? 0) === 1, 'PJ = documento de 14 dígitos');
$assert($group['acessos'] === $c['acessos'], 'total do grupo = acessos');

// Mais de um CNPJ: grupos separados e alerta.
$two = $report->analyze('2026-09', [$row(), $row(['cnpj' => '11222333000181'])], 0);
$assert(count($two['groups']) === 2 && str_contains(implode(' ', $two['alerts']), 'mais de um CNPJ'), 'dois CNPJ => dois agregados e alerta');
$assert($report->analyze('2026-09', [$row(['cnpj' => ''])], 0)['controls']['acessos'] === 0, 'nota sem CNPJ não entra no agregado');

// CSV Anatel: BOM, ';', CRLF, cabeçalho minúsculo, velocidade com vírgula.
$csv = $report->anatelCsv($report->analyze('2026-09', [$row(['tecnologia' => 'D', 'veldown' => '500']), $row()], 0), $cnpj);
$assert(str_starts_with($csv, "\xEF\xBB\xBFcnpj;ano;mes;cod_ibge;tipo_cliente;tipo_atendimento;tipo_meio;tipo_produto;tipo_tecnologia;velocidade;acessos\r\n"), 'cabeçalho com BOM e CRLF');
$assert(str_contains($csv, "{$cnpj};2026;09;3116704;PF;RURAL;radio;internet;" . DiciReport::TECNOLOGIA_PENDENTE . ";0,5;1\r\n") && str_contains($csv, ";fibra;internet;FTTH;100;1\r\n"), 'linhas do CSV Anatel');
$assert(substr_count($csv, "\r\n") === 3 && !str_contains(str_replace("\r\n", '', $csv), "\n"), 'só CRLF');

// CSV detalhado: uma linha por nota, sem o número do documento, com proteção contra fórmula.
$detail = $report->detailCsv($report->analyze('2026-09', [$row(['nome' => '=HYPERLINK("x")']), $row(['cliente_id' => null, 'cliente_texto' => 'Z|Sem Cliente|3|1'])], 0));
$assert(substr_count($detail, "\r\n") === 3, 'detalhado: cabeçalho + 2 linhas');
$assert(!str_contains($detail, '123.456.789-09') && !str_contains($detail, '12345678909'), 'detalhado não traz o CPF');
$assert(str_contains($detail, "'=HYPERLINK") && str_contains($detail, 'nota_sem_cliente'), 'detalhado protege fórmula e lista pendência');

// Consulta: somente leitura e sem filtro cli_ativado.
$sql = (string) file_get_contents($root . '/backend/Infrastructure/MkAuth/MkAuthDatabase.php');
$start = strpos($sql, 'function diciInvoicesForPeriod');
$body = substr($sql, (int) $start, 2600);
$assert(str_contains($body, 'START TRANSACTION READ ONLY') && str_contains($body, "'COMMIT'") && !str_contains($body, 'cli_ativado'), 'consulta READ ONLY e sem cli_ativado');
$assert(preg_match('/\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP)\b/', $body) === 0, 'consulta sem escrita');

// Menu: item Relatórios só com permissão financeiro (gestor/admin também).
$render = static function (array $access) use ($root): string {
    $program = <<<'PHP'
require $argv[1] . '/backend/bootstrap/autoload.php';
App\Core\Url::setBasePath('/x');
$user = ['name' => 'U', 'role' => 'x', 'access' => json_decode($argv[2], true)];
$currentPath = '/dashboard';
$appName = 'ISP';
require $argv[1] . '/backend/Views/layouts/sidebar.php';
PHP;

    return (string) shell_exec(escapeshellarg(PHP_BINARY) . ' -r ' . escapeshellarg($program) . ' ' . escapeshellarg($root) . ' ' . escapeshellarg(json_encode($access)) . ' 2>&1');
};
$assert(str_contains($render(['is_manager' => true]), '>Relatórios<'), 'gestor vê Relatórios');
$assert(str_contains($render(['can_manage_financial' => true]), '>Relatórios<'), 'permissão financeiro vê Relatórios');
$assert(!str_contains($render(['can_search_clients' => true]), '>Relatórios<'), 'perfil enxuto não vê Relatórios');

// Anônimo é redirecionado ao login (o relatório traz nomes de clientes).
$router = new App\Core\Router();
(require $root . '/backend/routes.php')($router);
$_SESSION = [];
$app = new App\Core\Application(new App\Core\Config([]), new App\Core\Container(), $router);
foreach (['/relatorios', '/relatorios/dici', '/relatorios/dici/exportar'] as $path) {
    $response = $app->handle(new App\Core\Request('GET', $path));
    $assert($response->status() === 302 && $response->header('Location') === '/login' && $response->body() === '', "anônimo em {$path} vai para o login");
}

// Rotas registradas.
$routes = (string) file_get_contents($root . '/backend/routes.php');
foreach (['/relatorios', '/relatorios/dici', '/relatorios/dici/exportar'] as $path) {
    $assert(str_contains($routes, "'" . $path . "'"), "rota {$path}");
}

echo "DiciReportSmoke: {$checks} checks passed\n";
