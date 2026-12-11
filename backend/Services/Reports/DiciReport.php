<?php

declare(strict_types=1);

namespace App\Services\Reports;

use App\Infrastructure\MkAuth\MkAuthDatabase;
use DateTimeImmutable;

/**
 * Relatório DICI (Anatel, acessos SCM): um acesso por nota NFCom válida do mês.
 *
 * Regras (definidas pelo dono em 2026-12-11):
 *  - Universo: sis_nfcom status CONCLUIDO, chave e protocolo preenchidos, emissão no mês. 1 nota = 1 acesso.
 *    SEM filtro cli_ativado (o status atual distorce meses passados); sis_adicional fora.
 *  - cnpj: opcoes.cnpj da nota (só dígitos). Mais de um CNPJ no mês => alerta e agregado/CSV por CNPJ.
 *  - tipo_cliente: PF = cpf_cnpj com 11 dígitos, PJ = 14; outro => pendência (sis_cliente.tipo_cliente é ignorado).
 *  - tipo_atendimento: sis_cliente.local_dici (u = URBANO, r = RURAL).
 *  - tipo_meio / tipo_tecnologia: de sis_plano.tecnologia, pela constante TECNOLOGIAS; outro valor => pendência.
 *  - tipo_produto: internet.
 *  - velocidade: sis_plano.veldown (kbps) / 1000 = Mbps; se veldown = 0, fallback por valor da nota (constante
 *    FALLBACK_RURAL_POR_VALOR, só em local rural); sem velocidade => pendência.
 * Nada é corrigido automaticamente: as pendências só são listadas.
 */
final class DiciReport implements Report
{
    /**
     * CÓDIGOS ÚNICOS tipo_meio / tipo_tecnologia por sis_plano.tecnologia (D e H seguem a codificação histórica
     * SCM/SICI do MkAuth: D = FWA, H = FTTH).
     * Rádio (D) = "FWA": padrão adotado; confirmar com a GBX/Anatel — trocar aqui se necessário.
     * TECNOLOGIA_PENDENTE é só uma trava: se algum código voltar a ser esse marcador, o arquivo da Anatel é
     * bloqueado (tela e servidor) até ser definido.
     */
    public const TECNOLOGIA_PENDENTE = '[PREENCHER]';
    public const TECNOLOGIAS = [
        'H' => ['meio' => 'fibra', 'tecnologia' => 'FTTH'],
        'D' => ['meio' => 'radio', 'tecnologia' => 'FWA'],
    ];

    public const TIPO_PRODUTO = 'internet';
    public const ATENDIMENTO = ['u' => 'URBANO', 'r' => 'RURAL'];

    /**
     * FALLBACK DE VELOCIDADE POR VALOR DA NOTA (Mbps). Só vale quando sis_plano.veldown = 0 (ex.: plano
     * "Suspenso") e o local é rural. Chave = total_itens da nota com 2 casas. Origem: regra operacional do dono
     * (plano rural de R$ 149,90 = 10 Mbps e de R$ 99,90 = 2 Mbps); revisar se os preços mudarem.
     */
    public const FALLBACK_RURAL_POR_VALOR = ['149.90' => 10.0, '99.90' => 2.0];

    public const ANATEL_HEADER = ['cnpj', 'ano', 'mes', 'cod_ibge', 'tipo_cliente', 'tipo_atendimento', 'tipo_meio', 'tipo_produto', 'tipo_tecnologia', 'velocidade', 'acessos'];

    public const PENDING_LABELS = [
        'nota_sem_cliente' => 'Nota sem cliente (uuid não encontrado)',
        'cnpj_ausente' => 'CNPJ ausente ou inválido na nota',
        'documento_invalido' => 'CPF/CNPJ inválido (não tem 11 nem 14 dígitos)',
        'sem_ibge' => 'Sem código IBGE (ou inválido)',
        'sem_local_dici' => 'Sem local DICI válido (u/r)',
        'tecnologia_desconhecida' => 'Tecnologia do plano desconhecida',
        'plano_ambiguo' => 'Plano duplicado em sis_plano (mesmo nome)',
        'sem_velocidade' => 'Velocidade não identificada',
        'cidade_x_ibge' => 'Cidade do cadastro diferente do nome oficial do código IBGE',
        'ibge_sem_nome' => 'Código IBGE fora da lista oficial de municípios',
    ];

    /** "O que fazer" de cada pendência, em linguagem simples. */
    public const PENDING_ACTIONS = [
        'nota_sem_cliente' => 'Conferir a nota no MkAuth: o cliente pode ter sido excluído ou trocado.',
        'cnpj_ausente' => 'Conferir a nota no MkAuth.',
        'documento_invalido' => 'Corrigir o CPF/CNPJ no cadastro do MkAuth.',
        'sem_ibge' => 'Preencher o código IBGE da cidade no cadastro do MkAuth.',
        'sem_local_dici' => 'Preencher o "Local DICI" (urbano ou rural) no cadastro do MkAuth.',
        'tecnologia_desconhecida' => 'Ajustar a tecnologia do plano no MkAuth (H = fibra, D = rádio).',
        'plano_ambiguo' => 'Deixar só um plano com esse nome no MkAuth.',
        'sem_velocidade' => 'Ajustar a velocidade do plano ou trocar o plano do cliente no MkAuth.',
        'cidade_x_ibge' => 'Corrigir a cidade ou o código IBGE no cadastro do MkAuth.',
        'ibge_sem_nome' => 'Conferir o código IBGE no cadastro do MkAuth.',
    ];

    /** Lista oficial código -> nome (gerada uma vez da API do IBGE; ver "fonte" no arquivo). */
    public const MUNICIPIOS_FILE = 'config/ibge_municipios_mg.json';

    private const MESES = [1 => 'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

    /** @var array<string,string>|null */
    private ?array $municipios = null;

    /** Pendências que tiram a nota do agregado (as demais só avisam). */
    private const EXCLUDING = ['nota_sem_cliente', 'cnpj_ausente', 'documento_invalido', 'sem_ibge', 'sem_local_dici', 'tecnologia_desconhecida', 'plano_ambiguo', 'sem_velocidade'];

    public function __construct(private MkAuthDatabase $mkauth)
    {
    }

    public function id(): string
    {
        return 'dici';
    }

    public function name(): string
    {
        return 'DICI (Anatel)';
    }

    public function description(): string
    {
        return 'Acessos SCM do mês por município, tipo de cliente, atendimento, meio, tecnologia e velocidade, com pendências e exportação em CSV.';
    }

    public function permission(): string
    {
        return 'financeiro';
    }

    public function filters(): array
    {
        return [['name' => 'mes', 'label' => 'Mês de referência', 'type' => 'month', 'default' => $this->defaultMonth()]];
    }

    public function defaultMonth(?DateTimeImmutable $now = null): string
    {
        return ($now ?? new DateTimeImmutable('now'))->modify('first day of last month')->format('Y-m');
    }

    public function normalizeMonth(?string $month): string
    {
        $month = trim((string) $month);

        return preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $month) === 1 ? $month : $this->defaultMonth();
    }

    /** Consulta o MkAuth (READ ONLY) e analisa o mês AAAA-MM. */
    public function generate(string $month): array
    {
        $month = $this->normalizeMonth($month);
        $start = $month . '-01';
        $end = (new DateTimeImmutable($start))->modify('first day of next month')->format('Y-m-d');
        $data = $this->mkauth->diciInvoicesForPeriod($start, $end);

        return $this->analyze($month, $data['invoices'], $data['processing']);
    }

    /**
     * Análise pura (sem banco), testável com linhas fabricadas.
     *
     * @param list<array<string,mixed>> $rows linhas de MkAuthDatabase::diciInvoicesForPeriod()['invoices']
     */
    public function analyze(string $month, array $rows, int $processing): array
    {
        [$year, $mm] = explode('-', $month);
        $mesAnatel = (string) (int) $mm; // Anatel: mês sem zero à esquerda (9, não 09)
        $detail = [];
        $pending = [];
        $seen = [];
        $duplicateRows = 0;

        foreach ($rows as $row) {
            $key = (string) ($row['uuid_nfcom'] ?? '');
            if ($key !== '' && isset($seen[$key])) {
                $duplicateRows++;
                continue;
            }
            $seen[$key] = true;
            $detail[] = $this->evaluate($row);
        }

        // Cidade x IBGE: a cidade do cadastro é comparada (sem acento/caixa) com o nome OFICIAL do código IBGE.
        // Só avisa: a nota continua no arquivo, contando no município do código.
        foreach ($detail as $i => $d) {
            if ($d['cliente_id'] === null || $d['ibge'] === '') {
                continue;
            }
            $official = $this->officialName($d['ibge']);
            if ($official === '') {
                $detail[$i]['pendencias'][] = 'ibge_sem_nome';
                $detail[$i]['pendencia_texto']['ibge_sem_nome'] = sprintf('O código IBGE %s (cidade "%s" no cadastro) não está na lista oficial de municípios de MG. Ele está no arquivo com esse código.', $d['ibge'], $d['cidade']);
            } elseif ($this->normalizeCity($d['cidade']) !== $this->normalizeCity($official)) {
                $detail[$i]['pendencias'][] = 'cidade_x_ibge';
                $detail[$i]['pendencia_texto']['cidade_x_ibge'] = sprintf('Cidade "%s", mas código IBGE %s (%s). Hoje ele conta em %s.', $d['cidade'], $d['ibge'], $official, $official);
            }
        }

        $aggregates = [];
        $excluded = 0;
        $withoutClient = 0;
        $fallbacks = 0;
        $cnpjs = [];
        foreach ($detail as $d) {
            if ($d['cnpj'] !== '') {
                $cnpjs[$d['cnpj']] = ($cnpjs[$d['cnpj']] ?? 0) + 1;
            }
            foreach ($d['pendencias'] as $type) {
                $pending[] = [
                    'tipo' => $type,
                    'grupo' => in_array($type, self::EXCLUDING, true) ? 'fora' : 'confira',
                    'numero' => $d['numero'],
                    'login' => $d['login'],
                    'nome' => $d['nome'],
                    'detalhe' => $d['pendencia_texto'][$type] ?? '',
                    'problema' => $d['pendencia_texto'][$type] ?? (self::PENDING_LABELS[$type] ?? $type),
                    'acao' => self::PENDING_ACTIONS[$type] ?? '',
                ];
            }
            $blocked = array_intersect($d['pendencias'], self::EXCLUDING) !== [];
            if ($d['cliente_id'] === null) {
                $withoutClient++;
            } elseif ($blocked) {
                $excluded++;
            }
            if ($blocked) {
                continue;
            }
            if ($d['origem_velocidade'] === 'fallback_valor') {
                $fallbacks++;
            }
            $k = implode('|', [$d['cnpj'], $d['ibge'], $d['tipo_cliente'], $d['atendimento'], $d['meio'], $d['tecnologia'], sprintf('%.3f', $d['velocidade'])]);
            $aggregates[$d['cnpj']][$k] ??= [
                'cnpj' => $d['cnpj'], 'ano' => $year, 'mes' => $mesAnatel, 'cod_ibge' => $d['ibge'], 'tipo_cliente' => $d['tipo_cliente'],
                'tipo_atendimento' => $d['atendimento'], 'tipo_meio' => $d['meio'], 'tipo_produto' => self::TIPO_PRODUTO,
                'tipo_tecnologia' => $d['tecnologia'], 'velocidade' => $d['velocidade'], 'acessos' => 0,
            ];
            $aggregates[$d['cnpj']][$k]['acessos']++;
        }

        $groups = [];
        $totalAccesses = 0;
        foreach ($aggregates as $cnpj => $items) {
            $items = array_values($items);
            usort($items, static fn (array $a, array $b): int => [$a['cod_ibge'], $a['tipo_cliente'], $a['tipo_atendimento'], $a['tipo_meio'], $a['tipo_tecnologia'], $a['velocidade']]
                <=> [$b['cod_ibge'], $b['tipo_cliente'], $b['tipo_atendimento'], $b['tipo_meio'], $b['tipo_tecnologia'], $b['velocidade']]);
            $sum = array_sum(array_column($items, 'acessos'));
            $groups[(string) $cnpj] = ['cnpj' => (string) $cnpj, 'rows' => $items, 'acessos' => $sum];
            $totalAccesses += $sum;
        }
        ksort($groups);

        $alerts = [];
        if (count($cnpjs) > 1) {
            $alerts[] = 'Há mais de um CNPJ nas notas do mês (' . implode(', ', array_keys($cnpjs)) . '): o agregado e o CSV Anatel são gerados separadamente por CNPJ.';
        }
        // Notas PROCESSANDO e código do rádio pendente aparecem no checklist da tela (controls / radioCodePending()).
        if ($duplicateRows > 0) {
            $alerts[] = sprintf('%d linha(s) repetida(s) da mesma nota foram ignoradas.', $duplicateRows);
        }

        usort($pending, static fn (array $a, array $b): int => [$a['grupo'], $a['tipo'], $a['login'], $a['numero']] <=> [$b['grupo'], $b['tipo'], $b['login'], $b['numero']]);

        return [
            'month' => $month,
            'year' => $year,
            'mes' => $mesAnatel,
            'month_label' => self::MESES[(int) $mm] . ' de ' . $year,
            'groups' => $groups,
            'cities' => $this->cityTable($groups),
            'pending' => $pending,
            'alerts' => $alerts,
            'detail' => $detail,
            'controls' => [
                'notas_validas' => count($detail),
                'acessos' => $totalAccesses,
                'notas_sem_cliente' => $withoutClient,
                'excluidas_por_pendencia' => $excluded,
                'processando' => $processing,
                'fallback_valor' => $fallbacks,
                'cnpjs' => $cnpjs,
                'confere' => count($detail) === $totalAccesses + $withoutClient + $excluded,
            ],
        ];
    }

    /** Classifica uma nota. @param array<string,mixed> $row @return array<string,mixed> */
    private function evaluate(array $row): array
    {
        $cnpj = preg_replace('/\D/', '', (string) ($row['cnpj'] ?? '')) ?? '';
        $cnpj = strlen($cnpj) === 14 ? $cnpj : '';
        $clientText = (string) ($row['cliente_texto'] ?? '');
        $clientId = isset($row['cliente_id']) && $row['cliente_id'] !== null && $row['cliente_id'] !== '' ? (int) $row['cliente_id'] : null;
        $parts = explode('|', $clientText);
        $value = number_format((float) str_replace(',', '.', (string) ($row['total_itens'] ?? '0')), 2, '.', '');

        $d = [
            'numero' => (string) ($row['numero'] ?? ''), 'emissao' => (string) ($row['emissao'] ?? ''), 'cnpj' => $cnpj,
            'cliente_id' => $clientId,
            'login' => trim((string) ($row['login'] ?? '')),
            'nome' => $clientId !== null ? trim((string) ($row['nome'] ?? '')) : trim((string) ($parts[1] ?? '')),
            'cidade' => trim((string) ($row['cidade'] ?? '')),
            'ibge' => '', 'local' => '', 'atendimento' => '', 'tipo_cliente' => '', 'doc_digitos' => 0,
            'plano' => trim((string) ($row['plano_nome'] ?? $row['cliente_plano'] ?? '')),
            'tecnologia_plano' => trim((string) ($row['tecnologia'] ?? '')), 'meio' => '', 'tecnologia' => '',
            'veldown' => $row['veldown'] ?? null, 'velocidade' => 0.0, 'origem_velocidade' => '', 'valor_nota' => $value,
            'pendencias' => [], 'pendencia_texto' => [],
        ];

        if ($cnpj === '') {
            $d['pendencias'][] = 'cnpj_ausente';
            $d['pendencia_texto']['cnpj_ausente'] = 'A nota não traz o CNPJ de quem emitiu.';
        }
        if ($clientId === null) {
            $d['pendencias'][] = 'nota_sem_cliente';
            $d['pendencia_texto']['nota_sem_cliente'] = 'A nota aponta para um cliente que não existe no cadastro (' . ($clientText !== '' ? $clientText : 'vazio') . '). Ela ficou fora do arquivo.';

            return $d;
        }

        $doc = preg_replace('/\D/', '', (string) ($row['cpf_cnpj'] ?? '')) ?? '';
        $d['doc_digitos'] = strlen($doc);
        if (strlen($doc) === 11) {
            $d['tipo_cliente'] = 'PF';
        } elseif (strlen($doc) === 14) {
            $d['tipo_cliente'] = 'PJ';
        } else {
            $d['pendencias'][] = 'documento_invalido';
            $d['pendencia_texto']['documento_invalido'] = 'O CPF/CNPJ tem ' . strlen($doc) . ' dígitos: não dá para saber se é pessoa física ou empresa.';
        }

        $ibge = trim((string) ($row['cidade_ibge'] ?? ''));
        if (preg_match('/^\d{7}$/', $ibge) === 1) {
            $d['ibge'] = $ibge;
        } else {
            $d['pendencias'][] = 'sem_ibge';
            $d['pendencia_texto']['sem_ibge'] = 'Cidade "' . $d['cidade'] . '" sem código IBGE válido no cadastro' . ($ibge !== '' ? ' ("' . $ibge . '")' : '') . '.';
        }

        $local = strtolower(trim((string) ($row['local_dici'] ?? '')));
        if (isset(self::ATENDIMENTO[$local])) {
            $d['local'] = $local;
            $d['atendimento'] = self::ATENDIMENTO[$local];
        } else {
            $d['pendencias'][] = 'sem_local_dici';
            $d['pendencia_texto']['sem_local_dici'] = 'A área (urbana ou rural) não está informada no cadastro.';
        }

        $tec = strtoupper($d['tecnologia_plano']);
        if (isset(self::TECNOLOGIAS[$tec])) {
            $d['meio'] = self::TECNOLOGIAS[$tec]['meio'];
            $d['tecnologia'] = self::TECNOLOGIAS[$tec]['tecnologia'];
        } else {
            $d['pendencias'][] = 'tecnologia_desconhecida';
            $d['pendencia_texto']['tecnologia_desconhecida'] = 'O plano "' . $d['plano'] . '" não diz se é fibra ou rádio (tecnologia "' . $d['tecnologia_plano'] . '").';
        }

        if ((int) ($row['plano_matches'] ?? 1) > 1) {
            $d['pendencias'][] = 'plano_ambiguo';
            $d['pendencia_texto']['plano_ambiguo'] = 'Há mais de um plano chamado "' . $d['plano'] . '" no MkAuth.';
        } else {
            $kbps = is_numeric($d['veldown']) ? (float) $d['veldown'] : null;
            if ($kbps !== null && $kbps > 0) {
                $d['velocidade'] = $kbps / 1000;
                $d['origem_velocidade'] = 'plano';
            } elseif ($kbps !== null && $kbps == 0.0 && $local === 'r' && isset(self::FALLBACK_RURAL_POR_VALOR[$value])) {
                $d['velocidade'] = self::FALLBACK_RURAL_POR_VALOR[$value];
                $d['origem_velocidade'] = 'fallback_valor';
            } else {
                $d['pendencias'][] = 'sem_velocidade';
                $d['pendencia_texto']['sem_velocidade'] = 'O plano "' . $d['plano'] . '" está sem velocidade e o valor da nota (R$ ' . str_replace('.', ',', $value) . ') não permite deduzir.';
            }
        }

        return $d;
    }

    /** Nome oficial do município pelo código IBGE ('' se não estiver na lista). */
    public function officialName(string $code): string
    {
        if ($this->municipios === null) {
            $raw = @file_get_contents(dirname(__DIR__, 3) . '/' . self::MUNICIPIOS_FILE);
            $data = is_string($raw) ? json_decode($raw, true) : null;
            $this->municipios = is_array($data['municipios'] ?? null) ? array_map('strval', $data['municipios']) : [];
        }

        return $this->municipios[$code] ?? '';
    }

    /** O código de tecnologia do rádio ainda não foi definido e há rádio no agregado? (bloqueia o arquivo da Anatel) */
    public function radioCodePending(array $result): bool
    {
        foreach ($result['groups'] as $g) {
            foreach ($g['rows'] as $r) {
                if ($r['tipo_tecnologia'] === self::TECNOLOGIA_PENDENTE) {
                    return true;
                }
            }
        }

        return false;
    }

    /**
     * Tabela "Clientes por cidade": soma todos os CNPJ por cidade, área, serviço e velocidade. Na tela PF e PJ
     * são somados; com $byClientType (planilha do financeiro) PF e PJ viram linhas separadas.
     *
     * @return array{rows: list<array<string,mixed>>, total: int, fibra: int, radio: int, cidades: int, urbanos: int, pj: int}
     */
    private function cityTable(array $groups, bool $byClientType = false): array
    {
        $rows = [];
        $fibra = $radio = $urbanos = $pj = 0;
        foreach ($groups as $g) {
            foreach ($g['rows'] as $r) {
                $k = implode('|', [$r['cod_ibge'], $r['tipo_atendimento'], $r['tipo_meio'], sprintf('%.3f', $r['velocidade']), $byClientType ? $r['tipo_cliente'] : '']);
                $rows[$k] ??= [
                    'cidade' => $this->officialName($r['cod_ibge']) ?: '(código ' . $r['cod_ibge'] . ')',
                    'cod_ibge' => $r['cod_ibge'],
                    'area' => $r['tipo_atendimento'] === 'URBANO' ? 'Urbano' : 'Rural',
                    'servico' => $r['tipo_meio'] === 'fibra' ? 'Fibra' : 'Rádio',
                    'velocidade' => (float) $r['velocidade'],
                    'tipo_cliente' => $byClientType ? $r['tipo_cliente'] : '',
                    'clientes' => 0,
                ];
                $rows[$k]['clientes'] += $r['acessos'];
                if ($r['tipo_meio'] === 'fibra') {
                    $fibra += $r['acessos'];
                } else {
                    $radio += $r['acessos'];
                }
                $urbanos += $r['tipo_atendimento'] === 'URBANO' ? $r['acessos'] : 0;
                $pj += $r['tipo_cliente'] === 'PJ' ? $r['acessos'] : 0;
            }
        }
        $rows = array_values($rows);
        $collate = fn (string $v): string => $this->normalizeCity($v);
        usort($rows, static fn (array $a, array $b): int => [$collate($a['cidade']), $a['cod_ibge'], $a['area'], $a['servico'], $a['velocidade'], $a['tipo_cliente']]
            <=> [$collate($b['cidade']), $b['cod_ibge'], $b['area'], $b['servico'], $b['velocidade'], $b['tipo_cliente']]);
        $subtotals = [];
        foreach ($rows as $r) {
            $subtotals[$r['cod_ibge']] = ($subtotals[$r['cod_ibge']] ?? 0) + $r['clientes'];
        }
        $previous = null;
        foreach ($rows as $i => $r) {
            $rows[$i]['primeira_da_cidade'] = $r['cod_ibge'] !== $previous;
            $rows[$i]['subtotal_cidade'] = $subtotals[$r['cod_ibge']];
            $previous = $r['cod_ibge'];
        }

        return ['rows' => $rows, 'total' => array_sum($subtotals), 'fibra' => $fibra, 'radio' => $radio, 'cidades' => count($subtotals), 'urbanos' => $urbanos, 'pj' => $pj];
    }

    /** "Planilha por cidade" (financeiro): colunas da tabela da tela + "Tipo de cliente" (PF/PJ), uma linha por combinação + total. */
    public function cityCsv(array $result): string
    {
        $table = $this->cityTable($result['groups'], true);
        $rows = [];
        foreach ($table['rows'] as $r) {
            $rows[] = [$r['cidade'], $r['cod_ibge'], $r['area'], $r['servico'], $this->formatSpeed($r['velocidade']) . ' Mbps', $r['tipo_cliente'], (string) $r['clientes']];
        }
        $rows[] = ['Total', '', '', '', '', '', (string) $table['total']];

        return $this->csv(['Cidade', 'Código IBGE', 'Área', 'Serviço', 'Velocidade', 'Tipo de cliente', 'Clientes'], $rows, true);
    }

    /** Minúsculas, sem acento e com espaços colapsados (para comparar nomes de cidade). */
    public function normalizeCity(string $city): string
    {
        $city = strtr(mb_strtolower(trim($city), 'UTF-8'), [
            'á' => 'a', 'à' => 'a', 'â' => 'a', 'ã' => 'a', 'ä' => 'a', 'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e',
            'í' => 'i', 'ì' => 'i', 'î' => 'i', 'ï' => 'i', 'ó' => 'o', 'ò' => 'o', 'ô' => 'o', 'õ' => 'o', 'ö' => 'o',
            'ú' => 'u', 'ù' => 'u', 'û' => 'u', 'ü' => 'u', 'ç' => 'c', 'ñ' => 'n',
        ]);

        return preg_replace('/\s+/', ' ', $city) ?? $city;
    }

    /** Velocidade em Mbps com vírgula decimal e sem zeros à direita (10 => "10", 0,5 => "0,5"). */
    public function formatSpeed(float $mbps): string
    {
        return rtrim(rtrim(number_format($mbps, 3, ',', ''), '0'), ',');
    }

    /** CSV Anatel de um CNPJ: UTF-8 com BOM, ';', CRLF. */
    public function anatelCsv(array $result, string $cnpj): string
    {
        $rows = [];
        foreach (($result['groups'][$cnpj]['rows'] ?? []) as $r) {
            $rows[] = [$r['cnpj'], $r['ano'], $r['mes'], $r['cod_ibge'], $r['tipo_cliente'], $r['tipo_atendimento'], $r['tipo_meio'], $r['tipo_produto'], $r['tipo_tecnologia'], $this->formatSpeed((float) $r['velocidade']), (string) $r['acessos']];
        }

        return $this->csv(self::ANATEL_HEADER, $rows);
    }

    /** "Lista de clientes": CSV detalhado, uma linha por nota/cliente, para conferência (sem o número do CPF/CNPJ do cliente). */
    public function detailCsv(array $result): string
    {
        $header = ['cnpj', 'ano', 'mes', 'numero_nota', 'emissao', 'login', 'nome', 'cidade', 'cidade_oficial_ibge', 'cod_ibge', 'local_dici', 'tipo_atendimento', 'tipo_cliente', 'documento_digitos',
            'plano', 'tecnologia_plano', 'tipo_meio', 'tipo_tecnologia', 'veldown_kbps', 'velocidade_mbps', 'origem_velocidade', 'valor_nota', 'pendencias', 'no_agregado'];
        $rows = [];
        foreach ($result['detail'] as $d) {
            $blocked = array_intersect($d['pendencias'], self::EXCLUDING) !== [];
            $rows[] = [$d['cnpj'], $result['year'], $result['mes'], $d['numero'], $d['emissao'], $d['login'], $d['nome'], $d['cidade'], $d['ibge'] !== '' ? $this->officialName($d['ibge']) : '', $d['ibge'], $d['local'], $d['atendimento'], $d['tipo_cliente'],
                (string) $d['doc_digitos'], $d['plano'], $d['tecnologia_plano'], $d['meio'], $d['tecnologia'], (string) ($d['veldown'] ?? ''),
                $d['origem_velocidade'] === '' ? '' : $this->formatSpeed((float) $d['velocidade']), $d['origem_velocidade'], str_replace('.', ',', $d['valor_nota']),
                implode(',', $d['pendencias']), $blocked ? 'nao' : 'sim'];
        }

        return $this->csv($header, $rows, true);
    }

    /** @param list<string> $header @param list<list<string>> $rows */
    private function csv(array $header, array $rows, bool $guardFormulas = false): string
    {
        $handle = fopen('php://temp', 'r+');
        fputcsv($handle, $header, ';', '"', '\\', "\r\n");
        foreach ($rows as $row) {
            if ($guardFormulas) {
                // Evita que o Excel execute como fórmula um texto vindo do cadastro (=, +, -, @).
                $row = array_map(static fn (string $v): string => $v !== '' && strpbrk($v[0], "=+-@\t\r") !== false && !is_numeric(str_replace(',', '.', $v)) ? "'" . $v : $v, $row);
            }
            fputcsv($handle, $row, ';', '"', '\\', "\r\n");
        }
        rewind($handle);
        $body = (string) stream_get_contents($handle);
        fclose($handle);

        return "\xEF\xBB\xBF" . $body;
    }
}
