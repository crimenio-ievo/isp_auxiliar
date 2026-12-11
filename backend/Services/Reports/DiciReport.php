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
     * SCM/SICI do MkAuth: D = FWA, H = FTTH). O código de tecnologia do rádio ainda NÃO foi definido pelo dono:
     * enquanto for TECNOLOGIA_PENDENTE o CSV sai com esse texto e a tela avisa.
     */
    public const TECNOLOGIA_PENDENTE = '[PREENCHER]';
    public const TECNOLOGIAS = [
        'H' => ['meio' => 'fibra', 'tecnologia' => 'FTTH'],
        'D' => ['meio' => 'radio', 'tecnologia' => self::TECNOLOGIA_PENDENTE],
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
        'cidade_x_ibge' => 'Cidade diferente das demais com o mesmo IBGE',
    ];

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

        // Cidade x IBGE: mesmo IBGE com nomes de cidade diferentes (sem acento/caixa); lista os fora do padrão.
        $byIbge = [];
        foreach ($detail as $i => $d) {
            if ($d['cliente_id'] !== null && $d['ibge'] !== '') {
                $byIbge[$d['ibge']][$this->normalizeCity($d['cidade'])][] = $i;
            }
        }
        foreach ($byIbge as $ibge => $cities) {
            if (count($cities) < 2) {
                continue;
            }
            $names = array_map('count', $cities);
            arsort($names);
            $dominant = (string) array_key_first($names);
            $dominantLabel = (string) ($detail[$cities[$dominant][0]]['cidade']);
            foreach ($cities as $name => $indexes) {
                if ((string) $name === $dominant) {
                    continue;
                }
                foreach ($indexes as $i) {
                    $detail[$i]['pendencias'][] = 'cidade_x_ibge';
                    $detail[$i]['pendencia_texto']['cidade_x_ibge'] = sprintf(
                        'IBGE %s: cadastro "%s", predominante "%s" (%d)',
                        $ibge,
                        $detail[$i]['cidade'],
                        $dominantLabel,
                        $names[$dominant]
                    );
                }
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
                    'numero' => $d['numero'],
                    'login' => $d['login'],
                    'nome' => $d['nome'],
                    'detalhe' => $d['pendencia_texto'][$type] ?? '',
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
                'cnpj' => $d['cnpj'], 'ano' => $year, 'mes' => $mm, 'cod_ibge' => $d['ibge'], 'tipo_cliente' => $d['tipo_cliente'],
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
        if ($processing > 0) {
            $alerts[] = sprintf('Há %d nota(s) PROCESSANDO neste mês: o relatório pode estar incompleto (elas entram quando virarem CONCLUIDO).', $processing);
        }
        foreach ($groups as $g) {
            foreach ($g['rows'] as $r) {
                if ($r['tipo_tecnologia'] === self::TECNOLOGIA_PENDENTE) {
                    $alerts[] = 'O código de tipo_tecnologia do rádio (plano D) ainda não foi definido: o CSV Anatel sai com "' . self::TECNOLOGIA_PENDENTE . '" nessas linhas.';
                    break 2;
                }
            }
        }
        if ($duplicateRows > 0) {
            $alerts[] = sprintf('%d linha(s) repetida(s) da mesma nota foram ignoradas.', $duplicateRows);
        }

        usort($pending, static fn (array $a, array $b): int => [$a['tipo'], $a['login'], $a['numero']] <=> [$b['tipo'], $b['login'], $b['numero']]);

        return [
            'month' => $month,
            'year' => $year,
            'mes' => $mm,
            'groups' => $groups,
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
        }
        if ($clientId === null) {
            $d['pendencias'][] = 'nota_sem_cliente';
            $d['pendencia_texto']['nota_sem_cliente'] = 'Cliente da nota: ' . ($clientText !== '' ? $clientText : '(vazio)');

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
            $d['pendencia_texto']['documento_invalido'] = 'Documento com ' . strlen($doc) . ' dígitos';
        }

        $ibge = trim((string) ($row['cidade_ibge'] ?? ''));
        if (preg_match('/^\d{7}$/', $ibge) === 1) {
            $d['ibge'] = $ibge;
        } else {
            $d['pendencias'][] = 'sem_ibge';
        }

        $local = strtolower(trim((string) ($row['local_dici'] ?? '')));
        if (isset(self::ATENDIMENTO[$local])) {
            $d['local'] = $local;
            $d['atendimento'] = self::ATENDIMENTO[$local];
        } else {
            $d['pendencias'][] = 'sem_local_dici';
        }

        $tec = strtoupper($d['tecnologia_plano']);
        if (isset(self::TECNOLOGIAS[$tec])) {
            $d['meio'] = self::TECNOLOGIAS[$tec]['meio'];
            $d['tecnologia'] = self::TECNOLOGIAS[$tec]['tecnologia'];
        } else {
            $d['pendencias'][] = 'tecnologia_desconhecida';
            $d['pendencia_texto']['tecnologia_desconhecida'] = 'Plano "' . $d['plano'] . '", tecnologia "' . $d['tecnologia_plano'] . '"';
        }

        if ((int) ($row['plano_matches'] ?? 1) > 1) {
            $d['pendencias'][] = 'plano_ambiguo';
            $d['pendencia_texto']['plano_ambiguo'] = 'Plano "' . $d['plano'] . '"';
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
                $d['pendencia_texto']['sem_velocidade'] = 'Plano "' . $d['plano'] . '", veldown "' . (string) ($d['veldown'] ?? '') . '", nota R$ ' . $value;
            }
        }

        return $d;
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

    /** CSV detalhado, uma linha por nota/cliente, para conferência (sem o número do CPF/CNPJ do cliente). */
    public function detailCsv(array $result): string
    {
        $header = ['cnpj', 'ano', 'mes', 'numero_nota', 'emissao', 'login', 'nome', 'cidade', 'cod_ibge', 'local_dici', 'tipo_atendimento', 'tipo_cliente', 'documento_digitos',
            'plano', 'tecnologia_plano', 'tipo_meio', 'tipo_tecnologia', 'veldown_kbps', 'velocidade_mbps', 'origem_velocidade', 'valor_nota', 'pendencias', 'no_agregado'];
        $rows = [];
        foreach ($result['detail'] as $d) {
            $blocked = array_intersect($d['pendencias'], self::EXCLUDING) !== [];
            $rows[] = [$d['cnpj'], $result['year'], $result['mes'], $d['numero'], $d['emissao'], $d['login'], $d['nome'], $d['cidade'], $d['ibge'], $d['local'], $d['atendimento'], $d['tipo_cliente'],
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
