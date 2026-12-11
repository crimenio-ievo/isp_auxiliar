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
$assert($divergent[0]['problema'] === 'Cidade "COIMBRA", mas código IBGE 3124005 (Ervália). Hoje ele conta em Ervália.' && $divergent[0]['login'] !== '', 'divergência pelo nome oficial do IBGE: ' . $divergent[0]['problema']);
$assert($divergent[0]['grupo'] === 'confira' && $divergent[0]['acao'] === 'Corrigir a cidade ou o código IBGE no cadastro do MkAuth.', 'divergência é aviso, com o que fazer');
foreach ($res['pending'] as $p) {
    $assert($p['problema'] !== '' && $p['acao'] !== '' && in_array($p['grupo'], ['fora', 'confira'], true), 'toda pendência tem problema, ação e grupo: ' . $p['tipo']);
    $assert(($p['grupo'] === 'fora') === ($p['tipo'] !== 'cidade_x_ibge' && $p['tipo'] !== 'ibge_sem_nome'), 'grupo certo: ' . $p['tipo']);
}
$assert(count($res['alerts']) === 1 && str_contains($res['alerts'][0], 'repetida'), 'alertas: só a nota repetida (processando e rádio vão para o checklist)');
$assert(DiciReport::TECNOLOGIAS['D'] === ['meio' => 'radio', 'tecnologia' => 'FWA'] && DiciReport::TECNOLOGIAS['H'] === ['meio' => 'fibra', 'tecnologia' => 'FTTH'], 'códigos: rádio = FWA, fibra = FTTH');
$assert($report->radioCodePending($res) === false, 'rádio com código definido: arquivo da Anatel liberado');
$fake = $res;
$fake['groups'][$cnpj]['rows'][0]['tipo_tecnologia'] = DiciReport::TECNOLOGIA_PENDENTE;
$assert($report->radioCodePending($fake) === true, 'trava continua funcionando se algum código voltar ao marcador');
$assert(!in_array(DiciReport::TECNOLOGIA_PENDENTE, array_column(DiciReport::TECNOLOGIAS, 'tecnologia'), true), 'nenhum código provisório na constante');
$assert($res['month_label'] === 'setembro de 2026' && $res['mes'] === '9', 'mês por extenso e mês Anatel sem zero');

// Tabela por cidade: nome oficial, PF+PJ somados, subtotal por cidade, cartões.
$ci = $res['cities'];
$assert($ci['total'] === $c['acessos'] && $ci['fibra'] + $ci['radio'] === $ci['total'], 'cidades: total e fibra+rádio');
$assert($ci['pj'] === 1 && $ci['urbanos'] === 1 && $ci['cidades'] === 3, 'cartões: 1 PJ, 1 urbano, 3 cidades (' . json_encode([$ci['pj'], $ci['urbanos'], $ci['cidades']]) . ')');
$coimbra = array_values(array_filter($ci['rows'], static fn (array $r): bool => $r['cod_ibge'] === '3116704'));
$assert($coimbra[0]['cidade'] === 'Coimbra' && $coimbra[0]['primeira_da_cidade'] && !$coimbra[1]['primeira_da_cidade'], 'cidade oficial e marca de 1ª linha');
$assert($coimbra[0]['subtotal_cidade'] === array_sum(array_column($coimbra, 'clientes')), 'subtotal da cidade');
$fibra100 = array_values(array_filter($coimbra, static fn (array $r): bool => $r['servico'] === 'Fibra' && $r['velocidade'] === 100.0 && $r['area'] === 'Rural'));
$assert(count($fibra100) === 1 && $fibra100[0]['clientes'] === 3, 'PF e PJ somados na tabela por cidade (2 PF + 1 PJ)');
$names = array_values(array_unique(array_column($ci['rows'], 'cidade')));
$assert($names === ['Coimbra', 'Ervália', 'Paula Cândido'], 'cidades em ordem alfabética: ' . implode(',', $names));
$cityCsv = $report->cityCsv($res);
$assert(str_starts_with($cityCsv, "\xEF\xBB\xBFCidade;\"Código IBGE\";Área;Serviço;Velocidade;\"Tipo de cliente\";Clientes\r\n"), 'planilha por cidade: cabeçalho com Tipo de cliente antes de Clientes, BOM e CRLF');
$assert(str_contains($cityCsv, "Coimbra;3116704;Rural;Fibra;\"100 Mbps\";PF;2\r\nCoimbra;3116704;Rural;Fibra;\"100 Mbps\";PJ;1\r\n"), 'planilha por cidade: PF e PJ em linhas separadas');
$assert(str_ends_with($cityCsv, "Total;;;;;;{$ci['total']}\r\n"), 'planilha por cidade: total');
$assert(substr_count($cityCsv, "\r\n") === count($ci['rows']) + 3, 'planilha: cabeçalho + combinações (PJ separado em 1 linha a mais) + total');
$assert(!isset($ci['rows'][0]['tipo_cliente']) || $ci['rows'][0]['tipo_cliente'] === '', 'tela continua sem PF/PJ na tabela por cidade');

// Código IBGE fora da lista oficial: aviso, mas continua no arquivo.
$unknown = $report->analyze('2026-06', [$row(['cidade_ibge' => '3199999', 'cidade' => 'Lugar Nenhum'])], 0);
$assert($unknown['controls']['acessos'] === 1 && $unknown['pending'][0]['tipo'] === 'ibge_sem_nome' && $unknown['pending'][0]['grupo'] === 'confira', 'IBGE sem nome oficial = aviso, no arquivo');
$assert($unknown['cities']['rows'][0]['cidade'] === '(código 3199999)' && $unknown['month_label'] === 'junho de 2026', 'cidade sem nome oficial mostra o código');
$assert($report->officialName('3124005') === 'Ervália' && $report->officialName('0000000') === '', 'lista oficial do IBGE carregada');
$ibgeFile = json_decode((string) file_get_contents($root . '/' . DiciReport::MUNICIPIOS_FILE), true);
$assert(($ibgeFile['total'] ?? 0) === 853 && count($ibgeFile['municipios']) === 853 && str_contains((string) $ibgeFile['fonte'], 'servicodados.ibge.gov.br'), 'arquivo IBGE MG: 853 municípios e fonte');
$group = $res['groups'][$cnpj];
$byKey = [];
foreach ($group['rows'] as $r) {
    $byKey[$r['cod_ibge'] . '|' . $r['tipo_cliente'] . '|' . $r['tipo_atendimento'] . '|' . $r['tipo_meio'] . '|' . $r['tipo_tecnologia'] . '|' . $report->formatSpeed((float) $r['velocidade'])] = $r['acessos'];
}
$assert(($byKey['3116704|PF|RURAL|fibra|FTTH|100'] ?? 0) === 2, 'PF rural fibra 100 = 2');
$assert(($byKey['3148301|PF|URBANO|radio|' . 'FWA|10'] ?? 0) === 1, 'PF urbano rádio 10');
$assert(($byKey['3116704|PF|RURAL|radio|' . 'FWA|2'] ?? 0) === 1, 'PF rural rádio 2');
$assert(($byKey['3116704|PF|RURAL|radio|' . 'FWA|10'] ?? 0) === 1, 'fallback 149,90 rural => 10 Mbps');
$assert(($byKey['3116704|PJ|RURAL|fibra|FTTH|100'] ?? 0) === 1, 'PJ = documento de 14 dígitos');
$assert($group['acessos'] === $c['acessos'], 'total do grupo = acessos');

// Mais de um CNPJ: grupos separados e alerta.
$two = $report->analyze('2026-09', [$row(), $row(['cnpj' => '11222333000181'])], 0);
$assert(count($two['groups']) === 2 && str_contains(implode(' ', $two['alerts']), 'mais de um CNPJ'), 'dois CNPJ => dois agregados e alerta');
$assert($report->analyze('2026-09', [$row(['cnpj' => ''])], 0)['controls']['acessos'] === 0, 'nota sem CNPJ não entra no agregado');

// CSV Anatel: BOM, ';', CRLF, cabeçalho minúsculo, velocidade com vírgula.
$csv = $report->anatelCsv($report->analyze('2026-09', [$row(['tecnologia' => 'D', 'veldown' => '500']), $row()], 0), $cnpj);
$assert(str_starts_with($csv, "\xEF\xBB\xBFcnpj;ano;mes;cod_ibge;tipo_cliente;tipo_atendimento;tipo_meio;tipo_produto;tipo_tecnologia;velocidade;acessos\r\n"), 'cabeçalho com BOM e CRLF');
$assert(str_contains($csv, "{$cnpj};2026;9;3116704;PF;RURAL;radio;internet;FWA;0,5;1\r\n") && str_contains($csv, ";fibra;internet;FTTH;100;1\r\n"), 'linhas do CSV Anatel');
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

// Exportação: formatos, bloqueio do rádio no servidor e auditoria.
$controller = (string) file_get_contents($root . '/backend/Controllers/ReportController.php');
$assert(str_contains($controller, "['anatel', 'cidades', 'clientes']") && str_contains($controller, 'radioCodePending($result)') && str_contains($controller, ', 409,'), 'exportação: 3 formatos e arquivo Anatel recusado com rádio pendente');
$assert(str_contains($controller, "'report.dici.exported'") && str_contains($controller, '\'mes\' => $month') && str_contains($controller, '\'formato\' => $format') && str_contains($controller, '\'cnpj\' => $cnpj'), 'auditoria com mês, formato e CNPJ');
$assert(App\Services\Logs\AuditEventCatalog::label('report.dici.exported') === 'Relatório DICI exportado.' && App\Services\Logs\AuditEventCatalog::category('report.dici.exported') === App\Services\Logs\AuditEventCatalog::SECURITY, 'evento de auditoria catalogado');

// Tela: sem tabela no layout Anatel, mês gera ao mudar, botão da Anatel desativado com motivo quando o rádio está pendente.
$view = (string) file_get_contents($root . '/backend/Views/reports/dici.php');
$assert(!str_contains($view, 'ANATEL_HEADER') && !str_contains($view, '>Gerar</button></form>') && str_contains($view, 'data-submit-on-change'), 'tela sem tabela Anatel e sem botão Gerar');
$assert(str_contains($view, 'disabled aria-describedby="dici-anatel-reason"') && str_contains($view, 'falta definir o código de tecnologia do rádio'), 'botão da Anatel desativado com o motivo');
foreach (['Relatórios</a> › DICI', 'DICI — acessos de internet (Anatel)', 'Planilha por cidade (financeiro)', 'Lista de clientes', 'Conferir antes de enviar', 'Nada para conferir.', 'Ficaram fora do arquivo', 'Estão no arquivo, mas confira', '<details class="card dici-how">', 'Como este número é calculado', 'class="table-wrap"'] as $needle) {
    $assert(str_contains($view, $needle), 'tela contém: ' . $needle);
}
$js = (string) file_get_contents($root . '/public/assets/js/app.js');
$assert(str_contains($js, "form[data-submit-on-change]"), 'JS envia o mês ao mudar');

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
