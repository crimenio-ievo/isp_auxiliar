<?php

declare(strict_types=1);

namespace App\Infrastructure\MkAuth;

use PDO;
use PDOException;
use RuntimeException;

/**
 * Acesso de consulta ao banco do MkAuth.
 *
 * Esta camada deve ser usada com um usuario MySQL somente leitura, limitado
 * aos dados que o isp_auxiliar realmente precisa consultar.
 */
final class MkAuthDatabase implements ClientPlanReadRepository
{
    private ?PDO $pdo = null;

    public function __construct(
        private string $host,
        private string $port,
        private string $database,
        private string $username,
        private string $password,
        private string $charset = 'utf8mb4',
        private string $hashAlgos = 'sha256,sha1',
        private ?MkAuthWriteGuard $writeGuard = null,
        private int $timeoutSeconds = 10
    ) {
        $this->writeGuard ??= new MkAuthWriteGuard('unknown', false);
        $this->timeoutSeconds = max(1, min(30, $this->timeoutSeconds));
    }

    public function isConfigured(): bool
    {
        return $this->host !== '' && $this->database !== '' && $this->username !== '';
    }

    public function authenticateUser(string $login, string $password): ?array
    {
        $user = $this->findAccessUserByLogin($login);

        if ($user === null) {
            return null;
        }

        $storedHash = strtolower(trim((string) ($user['sha'] ?? '')));
        if ($storedHash === '') {
            return null;
        }

        if ($this->verifyStoredPassword($password, (string) ($user['sha'] ?? ''))) {
            return $user;
        }

        // A tela oficial do MkAuth envia SHA256(senha) para o backend.
        // O campo sis_acesso.sha guarda o bcrypt desse valor transformado.
        if ($this->verifyStoredPassword(hash('sha256', $password), (string) ($user['sha'] ?? ''))) {
            return $user;
        }

        foreach ($this->candidateHashes($password) as $candidate) {
            if (hash_equals($storedHash, strtolower($candidate))) {
                return $user;
            }
        }

        return null;
    }

    public function findAccessUserByLogin(string $login): ?array
    {
        $rows = $this->fetchAll(
            'SELECT * FROM sis_acesso WHERE LOWER(login) = LOWER(:login) LIMIT 1',
            ['login' => trim($login)]
        );

        return $rows[0] ?? null;
    }

    public function isStrongAdminUser(array $user): bool
    {
        $requiredFields = ['perm_inserir', 'perm_alterar', 'perm_excluir', 'perm_chaminserir', 'perm_chamInserir'];

        foreach ($requiredFields as $field) {
            if (!$this->normalizeBoolean($this->arrayGetCaseInsensitive($user, $field))) {
                return false;
            }
        }

        return true;
    }

    public function companyLegalProfile(): array
    {
        if (!$this->isConfigured()) {
            return [
                'source' => 'fallback',
                'table' => null,
                'data' => [],
                'complete' => false,
            ];
        }

        $tables = ['sis_provedor', 'sis_fornecedor'];

        foreach ($tables as $table) {
            try {
                $row = $this->fetchOne('SELECT * FROM ' . $table . ' ORDER BY id ASC LIMIT 1');
            } catch (\Throwable) {
                $row = null;
            }

            if (!is_array($row) || $row === []) {
                continue;
            }

            $data = $this->normalizeCompanyLegalRow($row);
            if ($data === []) {
                continue;
            }

            return [
                'source' => 'mkauth',
                'table' => $table,
                'data' => $data,
                'complete' => $this->companyLegalProfileIsComplete($data),
            ];
        }

        return [
            'source' => 'fallback',
            'table' => null,
            'data' => [],
            'complete' => false,
        ];
    }

    public function remotePermissionSummary(array $user): array
    {
        return [
            'perm_inserir' => $this->normalizeBoolean($this->arrayGetCaseInsensitive($user, 'perm_inserir')),
            'perm_alterar' => $this->normalizeBoolean($this->arrayGetCaseInsensitive($user, 'perm_alterar')),
            'perm_excluir' => $this->normalizeBoolean($this->arrayGetCaseInsensitive($user, 'perm_excluir')),
            'perm_chaminserir' => $this->normalizeBoolean($this->arrayGetCaseInsensitive($user, 'perm_chaminserir')),
            'perm_chamInserir' => $this->normalizeBoolean($this->arrayGetCaseInsensitive($user, 'perm_chamInserir')),
            'perm_cham_inserir' => $this->normalizeBoolean($this->arrayGetCaseInsensitive($user, 'perm_cham_inserir')),
        ];
    }

    public function listAccessUsers(int $limit = 100): array
    {
        $limit = max(1, min(500, $limit));
        return $this->fetchAll(
            'SELECT * FROM sis_acesso ORDER BY login ASC LIMIT ' . (int) $limit
        );
    }

    public function countAccessUsers(): int
    {
        return $this->countRows('SELECT COUNT(*) FROM sis_acesso');
    }

    public function countClients(): int
    {
        return $this->countRows('SELECT COUNT(*) FROM sis_cliente WHERE login IS NOT NULL AND login <> ""');
    }

    /**
     * Título em aberto em sis_lanc: não excluído, sem data de pagamento e status fora de
     * pago/quitado/baixado/cancelado. Filtro ÚNICO das duas derivadas abaixo (contagem e lista).
     */
    private const OPEN_TITLE_FILTER = '
        COALESCE(l.deltitulo, 0) = 0
          AND (l.datapag IS NULL OR l.datapag = "")
          AND LOWER(TRIM(COALESCE(l.status, ""))) NOT IN ("pago", "quitado", "baixado", "cancelado")';

    /**
     * Derivada com, por login normalizado, há quantos dias está vencido o título mais
     * antigo ainda em aberto — calculada UMA vez (GROUP BY) e ligada por LEFT JOIN, nunca
     * por subquery correlacionada por cliente (o EXISTS por linha com LOWER() nos dois
     * lados levava ~28s por contagem; o JOIN leva ~0,1s). Usada na contagem da Home.
     */
    private const OVERDUE_LOGINS_SUBQUERY = '
        SELECT LOWER(TRIM(l.login)) AS login_norm,
               DATEDIFF(CURDATE(), MIN(l.datavenc)) AS overdue_days
        FROM sis_lanc l
        WHERE ' . self::OPEN_TITLE_FILTER . '
          AND l.datavenc < CURDATE()
        GROUP BY LOWER(TRIM(l.login))
    ';

    /**
     * Mesma derivada, com os dados de cobrança dos cartões da lista (/clientes?situacao=).
     * overdue_days é idêntico ao de OVERDUE_LOGINS_SUBQUERY (login sem título vencido fica
     * NULL, o mesmo efeito do LEFT JOIN sem linha), então a regra dos blocos não muda.
     * - oldest_due/oldest_value: título vencido mais antigo, o que gerou o atraso;
     * - overdue_count: quantos títulos em aberto já venceram (títulos futuros de carnê não entram);
     * - next_due/next_days/next_value: próximo título em aberto com vencimento hoje ou depois.
     */
    private const OPEN_TITLES_SUBQUERY = '
        SELECT LOWER(TRIM(l.login)) AS login_norm,
               DATEDIFF(CURDATE(), MIN(CASE WHEN l.datavenc < CURDATE() THEN l.datavenc END)) AS overdue_days,
               DATE(MIN(CASE WHEN l.datavenc < CURDATE() THEN l.datavenc END)) AS oldest_due,
               SUBSTRING_INDEX(GROUP_CONCAT(CASE WHEN l.datavenc < CURDATE() THEN l.valor END ORDER BY l.datavenc, l.id SEPARATOR "|"), "|", 1) AS oldest_value,
               SUM(CASE WHEN l.datavenc < CURDATE() THEN 1 ELSE 0 END) AS overdue_count,
               DATE(MIN(CASE WHEN l.datavenc >= CURDATE() THEN l.datavenc END)) AS next_due,
               DATEDIFF(MIN(CASE WHEN l.datavenc >= CURDATE() THEN l.datavenc END), CURDATE()) AS next_days,
               SUBSTRING_INDEX(GROUP_CONCAT(CASE WHEN l.datavenc >= CURDATE() THEN l.valor END ORDER BY l.datavenc, l.id SEPARATOR "|"), "|", 1) AS next_value
        FROM sis_lanc l
        WHERE ' . self::OPEN_TITLE_FILTER . '
        GROUP BY LOWER(TRIM(l.login))
    ';

    private const SITUATION_ACTIVE = 'LOWER(TRIM(COALESCE(c.cli_ativado, ""))) IN ("s", "sim", "1", "true", "yes")';
    private const SITUATION_RED = '(LOWER(TRIM(COALESCE(c.bloqueado, ""))) = "sim" OR LOWER(TRIM(COALESCE(c.status_corte, ""))) = "down")';

    /**
     * Condição ÚNICA de cada bloco da Home, usada tanto na contagem quanto na lista
     * (o número do bloco é sempre igual ao tamanho da lista).
     *
     * - bloqueados: ativo E (bloqueado='sim' OU status_corte='down')
     * - atencao:    ativo, não vermelho, título vencido há MAIS de :grace dias
     * - em_dia:     ativo, não vermelho, não amarelo (vencido de até :grace dias entra aqui)
     * Desativados (cli_ativado='n') ficam fora de todos. Os três somam o total de ativos.
     */
    private function situationCondition(string $situation, string $graceParam): string
    {
        $active = self::SITUATION_ACTIVE;
        $red = self::SITUATION_RED;

        return match ($situation) {
            'bloqueados' => $active . ' AND ' . $red,
            'atencao' => $active . ' AND NOT ' . $red . ' AND overdue.overdue_days > ' . $graceParam,
            'em_dia' => $active . ' AND NOT ' . $red . ' AND (overdue.overdue_days IS NULL OR overdue.overdue_days <= ' . $graceParam . ')',
            default => throw new \InvalidArgumentException('Situação de cliente desconhecida.'),
        };
    }

    /**
     * Contagem dos três blocos em UMA consulta (mesmas condições da lista).
     *
     * @return array{bloqueados: int, atencao: int, em_dia: int}
     */
    public function homeSituationCounts(int $graceDays): array
    {
        $counts = ['bloqueados' => 0, 'atencao' => 0, 'em_dia' => 0];
        if (!$this->isConfigured()) {
            return $counts;
        }

        $params = [];
        $selects = [];
        foreach (array_keys($counts) as $index => $situation) {
            $name = 'grace' . $index;
            if ($situation !== 'bloqueados') {
                $params[$name] = max(0, $graceDays); // só as condições que usam :grace (PDO recusa parâmetro sobrando)
            }
            $selects[] = 'COALESCE(SUM(CASE WHEN ' . $this->situationCondition($situation, ':' . $name) . ' THEN 1 ELSE 0 END), 0) AS ' . $situation;
        }

        $row = $this->fetchOne(
            'SELECT ' . implode(', ', $selects) . '
             FROM sis_cliente c
             LEFT JOIN (' . self::OVERDUE_LOGINS_SUBQUERY . ') AS overdue
                ON overdue.login_norm = LOWER(TRIM(c.login))
             WHERE c.login IS NOT NULL AND c.login <> ""',
            $params
        ) ?? [];

        foreach (array_keys($counts) as $situation) {
            $counts[$situation] = (int) ($row[$situation] ?? 0);
        }

        return $counts;
    }

    public function countActivePlans(): int
    {
        return $this->countRows("SELECT COUNT(*) FROM sis_plano WHERE nome <> '' AND oculto = 'nao'");
    }

    public function clientExistsByLogin(string $login): bool
    {
        return $this->rowExists(
            'SELECT 1 FROM DUAL
             WHERE EXISTS (
                 SELECT 1 FROM sis_cliente WHERE LOWER(login) = LOWER(:login_cliente) LIMIT 1
             )
             OR EXISTS (
                 SELECT 1 FROM sis_adicional
                 WHERE LOWER(login) = LOWER(:login_adicional) OR LOWER(username) = LOWER(:username_adicional)
                 LIMIT 1
             )',
            [
                'login_cliente' => trim($login),
                'login_adicional' => trim($login),
                'username_adicional' => trim($login),
            ]
        );
    }

    public function radiusConnectionStatus(string $login): array
    {
        $login = trim($login);

        if ($login === '') {
            return [
                'online' => false,
                'session' => null,
                'last_auth' => null,
            ];
        }

        $session = $this->fetchOne(
            'SELECT username, framedipaddress, nasipaddress, callingstationid, acctstarttime, acctupdatetime
             FROM radacct
             WHERE LOWER(username) = LOWER(:login) AND acctstoptime IS NULL
             ORDER BY acctstarttime DESC
             LIMIT 1',
            ['login' => $login]
        );

        $lastAuth = $this->fetchOne(
            'SELECT username, reply, authdate, ip, mac, ramal
             FROM radpostauth
             WHERE LOWER(username) = LOWER(:login)
             ORDER BY authdate DESC
             LIMIT 1',
            ['login' => $login]
        );

        return [
            'online' => $session !== null,
            'session' => $session,
            'last_auth' => $lastAuth,
            'connected_seconds' => is_array($session) && !empty($session['acctstarttime'])
                ? max(0, time() - (int) strtotime((string) $session['acctstarttime']))
                : null,
        ];
    }

    public function clientFinancialSummary(string $login): array
    {
        $login = trim($login);
        if ($login === '') {
            return [];
        }

        $client = $this->fetchOne(
            'SELECT login, plano, venc, tipo_cob, conta, tit_abertos, tit_vencidos, parc_abertas, desconto, acrescimo, last_update
             FROM sis_cliente WHERE LOWER(login) = LOWER(:login) LIMIT 1',
            ['login' => $login]
        );
        if (!is_array($client)) {
            return [];
        }

        $titles = $this->fetchAll(
            'SELECT id, datavenc, datapag, status, tipo, tipocob, formapag, valor, valorpag, referencia
             FROM sis_lanc
             WHERE LOWER(login) = LOWER(:login)
               AND COALESCE(deltitulo, 0) = 0
             ORDER BY datavenc DESC, id DESC
             LIMIT 50',
            ['login' => $login]
        );

        $open = [];
        $overdue = [];
        $now = date('Y-m-d');
        foreach ($titles as $title) {
            $status = strtolower(trim((string) ($title['status'] ?? '')));
            $paid = trim((string) ($title['datapag'] ?? '')) !== '' || in_array($status, ['pago', 'quitado', 'baixado'], true);
            if ($paid) {
                continue;
            }
            $open[] = $title;
            $due = substr((string) ($title['datavenc'] ?? ''), 0, 10);
            if ($due !== '' && $due < $now) {
                $overdue[] = $title;
            }
        }

        usort($open, static fn (array $a, array $b): int => strcmp((string) ($a['datavenc'] ?? ''), (string) ($b['datavenc'] ?? '')));

        return [
            'due_day' => trim((string) ($client['venc'] ?? '')),
            'billing_type' => trim((string) ($client['tipo_cob'] ?? '')),
            'billing_account' => trim((string) ($client['conta'] ?? '')),
            'open_count' => count($open),
            'overdue_count' => count($overdue),
            'next_due' => $open[0] ?? null,
            'open_titles' => array_slice($open, 0, 20),
            'overdue_titles' => array_slice($overdue, 0, 20),
            'last_update' => trim((string) ($client['last_update'] ?? '')),
            'source' => 'MkAuth (somente leitura)',
        ];
    }

    public function clientExistsByCpfCnpj(string $cpfCnpj): bool
    {
        $digits = preg_replace('/\D+/', '', $cpfCnpj) ?? '';

        if ($digits === '') {
            return false;
        }

        return $this->rowExists(
            'SELECT 1 FROM sis_cliente WHERE REPLACE(REPLACE(REPLACE(cpf_cnpj, ".", ""), "-", ""), "/", "") = :cpf_cnpj LIMIT 1',
            ['cpf_cnpj' => $digits]
        );
    }

    public function findClientByLoginOrCpfCnpj(string $login, string $cpfCnpj): ?array
    {
        $login = trim($login);
        $digits = preg_replace('/\D+/', '', $cpfCnpj) ?? '';

        if ($login === '' && $digits === '') {
            return null;
        }

        $conditions = [];
        $params = [];

        if ($login !== '') {
            $conditions[] = 'LOWER(login) = LOWER(:login)';
            $params['login'] = $login;
        }

        if ($digits !== '') {
            $conditions[] = 'REPLACE(REPLACE(REPLACE(cpf_cnpj, ".", ""), "-", ""), "/", "") = :cpf_cnpj';
            $params['cpf_cnpj'] = $digits;
        }

        $rows = $this->fetchAll(
            'SELECT login, cpf_cnpj, nome, uuid_cliente FROM sis_cliente WHERE ' . implode(' OR ', $conditions) . ' LIMIT 1',
            $params
        );

        return $rows[0] ?? null;
    }

    public function findClientProfile(string $loginOrCpfCnpj): ?array
    {
        $term = trim($loginOrCpfCnpj);

        if ($term === '') {
            return null;
        }

        $digits = preg_replace('/\D+/', '', $term) ?? '';
        $conditions = ['LOWER(c.login) = LOWER(:login)'];
        $params = ['login' => $term];

        if ($digits !== '') {
            $conditions[] = 'REPLACE(REPLACE(REPLACE(REPLACE(c.cpf_cnpj, ".", ""), "-", ""), "/", ""), " ", "") = :digits';
            $params['digits'] = $digits;
        }

        $row = $this->fetchOne(
            'SELECT
                c.*,
                COALESCE(NULLIF(p.nome, ""), NULLIF(c.plano, "")) AS plano_nome,
                p.uuid_plano AS plano_uuid,
                p.valor AS plano_valor,
                p.tecnologia AS plano_tecnologia
             FROM sis_cliente c
             LEFT JOIN sis_plano p
                ON LOWER(p.nome) = LOWER(c.plano)
                OR p.uuid_plano = c.plano
             WHERE ' . implode(' OR ', $conditions) . '
             ORDER BY c.id DESC
             LIMIT 1',
            $params
        );

        return is_array($row) ? $this->normalizeClientProfileRow($row) : null;
    }

    public function searchClients(string $term, int $limit = 20, int $offset = 0): array
    {
        $term = trim($term);

        if ($term === '' || !$this->isConfigured()) {
            return [];
        }

        $limit = max(1, min(200, $limit));
        $offset = max(0, $offset);
        $digits = preg_replace('/\D+/', '', $term) ?? '';
        $normalizedTerm = $this->normalizeSearchText($term);
        $termLike = '%' . $normalizedTerm . '%';
        $digitLike = $digits !== '' ? '%' . $digits . '%' : '';
        $tokens = $this->searchTokens($normalizedTerm);
        $nameExpr = $this->normalizedSqlText('c.nome');
        $loginExpr = $this->normalizedSqlText('c.login');
        $addressExpr = $this->normalizedSqlText('c.endereco');
        $neighborhoodExpr = $this->normalizedSqlText('c.bairro');
        $cityExpr = $this->normalizedSqlText('c.cidade');
        $documentExpr = 'REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(c.cpf_cnpj, ""), ".", ""), "-", ""), "/", ""), " ", "")';
        $phoneExpr = 'REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(c.fone, ""), "(", ""), ")", ""), " ", ""), "-", "")';
        $mobileExpr = 'REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(c.celular, ""), "(", ""), ")", ""), " ", ""), "-", "")';
        $hasEmailColumn = $this->columnExists('sis_cliente', 'email');
        $emailExpr = $hasEmailColumn ? $this->normalizedSqlText('c.email') : null;
        $conditions = [];
        $params = [];
        $nextParam = static function (string $value) use (&$params): string {
            $key = 'p' . (count($params) + 1);
            $params[$key] = $value;

            return ':' . $key;
        };

        if ($emailExpr !== null) {
            $conditions[] = $emailExpr . ' LIKE ' . $nextParam($termLike);
        }

        $conditions[] = $nameExpr . ' LIKE ' . $nextParam($termLike);
        $conditions[] = $loginExpr . ' LIKE ' . $nextParam($termLike);
        $conditions[] = $addressExpr . ' LIKE ' . $nextParam($termLike);
        $conditions[] = $neighborhoodExpr . ' LIKE ' . $nextParam($termLike);
        $conditions[] = $cityExpr . ' LIKE ' . $nextParam($termLike);

        if ($digits !== '') {
            $conditions[] = $documentExpr . ' LIKE ' . $nextParam($digitLike);
            $conditions[] = $phoneExpr . ' LIKE ' . $nextParam($digitLike);
            $conditions[] = $mobileExpr . ' LIKE ' . $nextParam($digitLike);
        }

        if (strlen($term) <= 32 && !str_contains($term, ' ')) {
            $conditions[] = $loginExpr . ' = ' . $nextParam($normalizedTerm);
            $conditions[] = $nameExpr . ' LIKE ' . $nextParam($normalizedTerm . '%');
        }

        if ($tokens !== []) {
            $allTokens = [];
            foreach ($tokens as $token) {
                $allTokens[] = $nameExpr . ' LIKE ' . $nextParam('%' . $token . '%');
            }
            $conditions[] = '(' . implode(' AND ', $allTokens) . ')';
        }

        $loginExact = $normalizedTerm;
        $loginPrefix = $normalizedTerm . '%';
        $nameTokenRank = '0';
        if ($tokens !== []) {
            $rankParts = [];
            foreach ($tokens as $token) {
                $rankParts[] = $nameExpr . ' LIKE ' . $nextParam('%' . $token . '%');
            }
            $nameTokenRank = '(' . implode(' AND ', $rankParts) . ')';
        }
        $docExact = $digits !== '' ? $digits : '0';
        $docPrefix = $digits !== '' ? $digits . '%' : '0';
        $phoneExact = $digits !== '' ? $digits : '0';
        $phonePrefix = $digits !== '' ? $digits . '%' : '0';

        $orderParts = [
            'WHEN ' . $loginExpr . ' = ' . $nextParam($loginExact) . ' THEN 0',
            'WHEN ' . $documentExpr . ' = ' . $nextParam($docExact) . ' THEN 1',
            'WHEN ' . $documentExpr . ' LIKE ' . $nextParam($docPrefix) . ' THEN 2',
            'WHEN ' . $phoneExpr . ' = ' . $nextParam($phoneExact) . ' OR ' . $mobileExpr . ' = ' . $nextParam($phoneExact) . ' THEN 3',
            'WHEN ' . $phoneExpr . ' LIKE ' . $nextParam($phonePrefix) . ' OR ' . $mobileExpr . ' LIKE ' . $nextParam($phonePrefix) . ' THEN 4',
            'WHEN ' . $nameExpr . ' LIKE ' . $nextParam($loginPrefix) . ' THEN 5',
            'WHEN ' . $nameTokenRank . ' THEN 6',
        ];

        if ($emailExpr !== null) {
            $orderParts[] = 'WHEN ' . $emailExpr . ' LIKE ' . $nextParam($termLike) . ' THEN 7';
            $orderParts[] = 'WHEN ' . $addressExpr . ' LIKE ' . $nextParam($termLike) . ' THEN 8';
            $orderParts[] = 'WHEN ' . $neighborhoodExpr . ' LIKE ' . $nextParam($termLike) . ' THEN 9';
            $orderParts[] = 'WHEN ' . $cityExpr . ' LIKE ' . $nextParam($termLike) . ' THEN 10';
        } else {
            $orderParts[] = 'WHEN ' . $addressExpr . ' LIKE ' . $nextParam($termLike) . ' THEN 7';
            $orderParts[] = 'WHEN ' . $neighborhoodExpr . ' LIKE ' . $nextParam($termLike) . ' THEN 8';
            $orderParts[] = 'WHEN ' . $cityExpr . ' LIKE ' . $nextParam($termLike) . ' THEN 9';
        }

        $rows = $this->fetchAll(
            'SELECT
                c.id,
                c.uuid_cliente,
                c.nome,
                c.login,
                c.cpf_cnpj,
                c.fone,
                c.celular,
                c.bairro,
                c.cidade,
                c.estado,
                c.cep,
                c.venc,
                c.plano,
                c.cli_ativado,
                c.bloqueado,
                c.endereco,
                c.numero,
                c.complemento,
                c.cadastro,
                c.last_update,
                CASE WHEN EXISTS (
                    SELECT 1 FROM radacct ra
                    WHERE LOWER(ra.username) = LOWER(c.login)
                    AND ra.acctstoptime IS NULL
                    LIMIT 1
                ) THEN 1 ELSE 0 END AS online_now,
                COALESCE(NULLIF(p.nome, ""), NULLIF(c.plano, "")) AS plano_nome,
                p.valor AS plano_valor,
                p.tecnologia AS plano_tecnologia
             FROM sis_cliente c
             LEFT JOIN sis_plano p
                ON LOWER(p.nome) = LOWER(c.plano)
                OR p.uuid_plano = c.plano
             WHERE (' . implode(' OR ', $conditions) . ')
             ORDER BY
                CASE ' . implode(' ', $orderParts) . ' ELSE 99 END,
                c.nome ASC
             LIMIT ' . (int) $limit . '
             OFFSET ' . (int) $offset,
            $params
        );

        return array_map(
            fn (array $row): array => $this->normalizeClientProfileRow($row),
            $rows
        );
    }

    /**
     * Lista de clientes de cada bloco da Home, com a MESMA condição da contagem
     * (situationCondition) e o motivo em texto simples em `situation_reason`.
     * online_now fica fora de propósito: seria um EXISTS em radacct por linha.
     *
     * @param 'bloqueados'|'atencao'|'em_dia' $situation
     */
    public function listClientsBySituation(string $situation, int $graceDays, int $limit = 50, int $offset = 0): array
    {
        if (!$this->isConfigured()) {
            return [];
        }

        $where = $this->situationCondition($situation, ':grace');
        $limit = max(1, min(200, $limit));
        $offset = max(0, $offset);

        $rows = $this->fetchAll(
            'SELECT c.id, c.uuid_cliente, c.nome, c.login, c.cpf_cnpj, c.fone, c.celular, c.bairro, c.cidade,
                    c.estado, c.cep, c.venc, c.plano, c.cli_ativado, c.bloqueado, c.status_corte, c.endereco, c.numero,
                    c.complemento, c.cadastro, c.last_update, 0 AS online_now,
                    overdue.overdue_days, overdue.oldest_due, overdue.oldest_value, overdue.overdue_count,
                    overdue.next_due, overdue.next_days, overdue.next_value,
                    CASE WHEN LOWER(TRIM(COALESCE(c.bloqueado, ""))) = "sim" AND c.data_bloq > "2000-01-01"
                         THEN DATEDIFF(CURDATE(), c.data_bloq) END AS blocked_days,
                    COALESCE(NULLIF(p.nome, ""), NULLIF(c.plano, "")) AS plano_nome,
                    p.valor AS plano_valor, p.tecnologia AS plano_tecnologia
             FROM sis_cliente c
             LEFT JOIN (' . self::OPEN_TITLES_SUBQUERY . ') AS overdue
                ON overdue.login_norm = LOWER(TRIM(c.login))
             LEFT JOIN sis_plano p
                ON LOWER(p.nome) = LOWER(c.plano) OR p.uuid_plano = c.plano
             WHERE c.login IS NOT NULL AND c.login <> "" AND ' . $where . '
             ORDER BY ' . self::situationOrder($situation) . '
             LIMIT ' . (int) $limit . ' OFFSET ' . (int) $offset,
            $situation === 'bloqueados' ? [] : ['grace' => max(0, $graceDays)] // PDO recusa parâmetro não usado
        );

        return array_map(function (array $row) use ($graceDays): array {
            $normalized = $this->normalizeClientProfileRow($row);
            $normalized['situation_reason'] = self::situationReason($row, $graceDays);

            return $normalized;
        }, $rows);
    }

    /**
     * Ordem de cada lista: bloqueados e atenção pelo maior atraso primeiro (sem título
     * vencido no fim); em dia pelo vencimento mais próximo — o vencido dentro do prazo
     * vem antes do que vence hoje, que vem antes dos futuros; sem título no fim.
     */
    private static function situationOrder(string $situation): string
    {
        if ($situation === 'em_dia') {
            return 'COALESCE(overdue.oldest_due, overdue.next_due) IS NULL, COALESCE(overdue.oldest_due, overdue.next_due) ASC, c.nome ASC';
        }

        return 'overdue.overdue_days IS NULL, overdue.overdue_days DESC, c.nome ASC';
    }

    /**
     * Motivo em texto simples, a partir da linha crua (bloqueado, status_corte, blocked_days
     * e os campos de OPEN_TITLES_SUBQUERY). Os dias já vêm calculados pelo banco (CURDATE()),
     * o mesmo relógio da regra dos blocos. Campos ausentes são simplesmente omitidos.
     */
    public static function situationReason(array $row, int $graceDays): string
    {
        $days = self::intOrNull($row['overdue_days'] ?? null);
        $count = (int) ($row['overdue_count'] ?? 0);
        $detail = self::titleDetail($row['oldest_due'] ?? null, $row['oldest_value'] ?? null);
        $overdue = $days === null ? '' : 'fatura vencida há ' . self::daysText($days);
        $extra = $count > 1 ? ' · ' . $count . ' faturas vencidas' : '';

        $head = null;
        if (strtolower(trim((string) ($row['bloqueado'] ?? ''))) === 'sim') {
            $blockedDays = self::intOrNull($row['blocked_days'] ?? null);
            $head = 'Bloqueado' . ($blockedDays === null ? '' : ' há ' . self::daysText($blockedDays));
        } elseif (strtolower(trim((string) ($row['status_corte'] ?? ''))) === 'down') {
            $head = 'Velocidade reduzida';
        }
        if ($head !== null) {
            return $head . ($overdue !== '' ? ' · ' . $overdue . $detail : '') . $extra;
        }

        if ($days !== null && $days > $graceDays) {
            return ucfirst($overdue) . $detail . $extra;
        }
        if ($days !== null) {
            return 'Em dia · ' . $overdue . ', dentro do prazo' . $detail . $extra;
        }

        $nextDays = self::intOrNull($row['next_days'] ?? null);
        if ($nextDays !== null) {
            return 'Em dia · próxima fatura vence ' . ($nextDays === 0 ? 'hoje' : 'em ' . self::daysText($nextDays))
                . self::titleDetail($row['next_due'] ?? null, $row['next_value'] ?? null);
        }

        return array_key_exists('next_days', $row) ? 'Em dia · sem fatura em aberto' : 'Em dia';
    }

    private static function intOrNull(mixed $value): ?int
    {
        return $value === null || $value === '' ? null : (int) $value;
    }

    private static function daysText(int $days): string
    {
        return $days . ($days === 1 ? ' dia' : ' dias');
    }

    /** " (venc. dd/mm/aaaa, R$ 1.234,56)" — vazio quando não há data nem valor. */
    private static function titleDetail(mixed $due, mixed $value): string
    {
        $parts = [];
        $due = substr(trim((string) $due), 0, 10);
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $due, $m) === 1) {
            $parts[] = 'venc. ' . $m[3] . '/' . $m[2] . '/' . $m[1];
        }
        $value = trim((string) $value);
        if ($value !== '') {
            $parts[] = is_numeric($value) ? 'R$ ' . number_format((float) $value, 2, ',', '.') : 'R$ ' . $value;
        }

        return $parts === [] ? '' : ' (' . implode(', ', $parts) . ')';
    }

    public function listPlans(int $limit = 300): array
    {
        $limit = max(1, min(500, $limit));

        return $this->fetchAll(
            "SELECT uuid_plano, nome, valor, tecnologia, veldown, velup, descricao, oculto FROM sis_plano WHERE nome <> \"\" AND oculto = 'nao' ORDER BY nome ASC LIMIT " . (int) $limit
        );
    }

    public function listDueDays(): array
    {
        $rows = $this->fetchAll(
            "SELECT venc, COUNT(*) AS total FROM sis_cliente WHERE venc REGEXP '^[0-9][0-9]$' GROUP BY venc ORDER BY CAST(venc AS UNSIGNED)"
        );

        $days = [];

        foreach ($rows as $row) {
            $day = str_pad((string) ((int) ($row['venc'] ?? 0)), 2, '0', STR_PAD_LEFT);

            if ($day !== '00') {
                $days[] = [
                    'day' => $day,
                    'total' => (int) ($row['total'] ?? 0),
                ];
            }
        }

        return $days;
    }

    public function listKnownCities(int $limit = 300): array
    {
        $limit = max(1, min(500, $limit));

        return $this->fetchAll(
            'SELECT cidade AS name, estado AS uf, cidade_ibge AS ibge
             FROM sis_cliente
             WHERE cidade IS NOT NULL AND cidade <> "" AND estado IS NOT NULL AND estado <> ""
             GROUP BY cidade, estado, cidade_ibge
             ORDER BY cidade ASC
             LIMIT ' . (int) $limit
        );
    }

    public function defaultContract(): ?array
    {
        $rows = $this->fetchAll(
            "SELECT codigo, nome FROM sis_contrato
             WHERE ativo = 'sim'
             ORDER BY padrao = 'sim' DESC, id DESC
             LIMIT 1"
        );

        return $rows[0] ?? null;
    }

    public function defaultBillingAccount(): ?array
    {
        $rows = $this->fetchAll(
            "SELECT id, nome, gateway, banco FROM sis_boleto
             WHERE nome = 'GerenciaNet Boleto' OR gateway = 'gnet' OR banco = 'gnet.php'
             ORDER BY nome = 'GerenciaNet Boleto' DESC, id ASC
             LIMIT 1"
        );

        return $rows[0] ?? null;
    }

    public function findLatestTicketMessage(string $ticket): ?array
    {
        $ticket = trim($ticket);

        if ($ticket === '') {
            return null;
        }

        return $this->fetchOne(
            'SELECT id, chamado, msg, tipo, login, atendente, msg_data
             FROM sis_msg
             WHERE chamado = :chamado
             ORDER BY id DESC
             LIMIT 1',
            ['chamado' => $ticket]
        );
    }

    public function findSupportTicketByNumber(string $ticket): ?array
    {
        $ticket = trim($ticket);

        if ($ticket === '') {
            return null;
        }

        return $this->fetchOne(
            'SELECT id, uuid_suporte, assunto, abertura, fechamento, email, status, chamado, nome, login, atendente, tecnico, login_atend, prioridade, motivo_fechar
             FROM sis_suporte
             WHERE chamado = :chamado
             ORDER BY id DESC
             LIMIT 1',
            ['chamado' => $ticket]
        );
    }

    public function describeSupportTicketStatus(array $ticket): array
    {
        $statusRaw = strtolower(trim((string) ($ticket['status'] ?? '')));
        $fechamento = trim((string) ($ticket['fechamento'] ?? ''));
        $motivoFechar = trim((string) ($ticket['motivo_fechar'] ?? ''));

        $openStates = ['aberto', 'em_andamento', 'andamento', 'pendente'];
        $closedStates = ['fechado', 'encerrado', 'finalizado', 'concluido', 'concluído', 'resolvido'];

        $state = 'ambiguous';
        if ($statusRaw !== '' && in_array($statusRaw, $openStates, true) && $fechamento === '') {
            $state = 'open';
        } elseif ($statusRaw !== '' && in_array($statusRaw, $closedStates, true)) {
            $state = 'closed';
        } elseif ($fechamento !== '' && !in_array($statusRaw, $openStates, true)) {
            $state = 'closed';
        }

        $summaryParts = [];
        if ($statusRaw !== '') {
            $summaryParts[] = 'status=' . $statusRaw;
        }
        if ($fechamento !== '') {
            $summaryParts[] = 'fechamento=' . $fechamento;
        }
        if ($motivoFechar !== '') {
            $summaryParts[] = 'motivo=' . mb_substr($motivoFechar, 0, 160);
        }

        return [
            'state' => $state,
            'status' => $statusRaw,
            'fechamento' => $fechamento,
            'motivo_fechar' => $motivoFechar,
            'is_open' => $state === 'open',
            'is_closed' => $state === 'closed',
            'is_ambiguous' => $state === 'ambiguous',
            'summary' => implode(' · ', $summaryParts),
            'raw' => $ticket,
        ];
    }

    public function insertTicketMessage(
        string $ticket,
        string $message,
        string $login,
        string $tipo = 'provedor',
        string $atendente = 'API'
    ): ?int {
        $ticket = trim($ticket);
        $message = trim($message);
        $login = trim($login);
        $tipo = trim($tipo) !== '' ? trim($tipo) : 'provedor';
        $atendente = trim($atendente) !== '' ? trim($atendente) : 'API';

        if ($ticket === '' || $message === '') {
            return null;
        }

        $this->writeGuard?->assertAllowed('database INSERT/UPDATE sis_msg');

        $emptyRow = $this->fetchOne(
            'SELECT id
             FROM sis_msg
             WHERE chamado = :chamado
               AND (msg IS NULL OR TRIM(msg) = "")
             ORDER BY id DESC
             LIMIT 1',
            ['chamado' => $ticket]
        );

        if (is_array($emptyRow) && isset($emptyRow['id'])) {
            $this->connection()->prepare(
                'UPDATE sis_msg
                 SET msg = :msg,
                     tipo = :tipo,
                     login = :login,
                     atendente = :atendente,
                     msg_data = COALESCE(msg_data, NOW())
                 WHERE id = :id'
            )->execute([
                'id' => (int) $emptyRow['id'],
                'msg' => $message,
                'tipo' => $tipo,
                'login' => $login,
                'atendente' => $atendente,
            ]);

            return (int) $emptyRow['id'];
        }

        $latest = $this->findLatestTicketMessage($ticket);
        if (is_array($latest)) {
            $latestId = (int) ($latest['id'] ?? 0);
            $existingMessage = trim((string) ($latest['msg'] ?? ''));

            if ($latestId > 0 && $existingMessage === '') {
                $this->connection()->prepare(
                    'UPDATE sis_msg
                     SET msg = :msg,
                         tipo = :tipo,
                         login = :login,
                         atendente = :atendente,
                         msg_data = COALESCE(msg_data, NOW())
                     WHERE id = :id'
                )->execute([
                    'id' => $latestId,
                    'msg' => $message,
                    'tipo' => $tipo,
                    'login' => $login,
                    'atendente' => $atendente,
                ]);

                return $latestId;
            }

            if ($existingMessage !== '') {
                return $latestId > 0 ? $latestId : null;
            }
        }

        $this->connection()->prepare(
            'INSERT INTO sis_msg
                (chamado, msg, tipo, login, atendente, msg_data)
             VALUES
                (:chamado, :msg, :tipo, :login, :atendente, NOW())'
        )->execute([
            'chamado' => $ticket,
            'msg' => $message,
            'tipo' => $tipo,
            'login' => $login,
            'atendente' => $atendente,
        ]);

        return (int) $this->connection()->lastInsertId();
    }

    /**
     * SOMENTE LEITURA (SELECT): ultimo caller-id (callingstationid) de cada login ativo com sessao na janela de $days dias,
     * contada a partir do registro MAIS RECENTE do radacct (o clone de teste pode estar parado). Usado so para sugerir
     * vinculos ONU<->cliente pelo MAC; nada e gravado.
     *
     * @return array{referencia: ?string, inicio: ?string, callers: array<string, string>}
     */
    public function recentCallerMacs(int $days = 30): array
    {
        $days = max(1, min(365, $days));
        $reference = $this->connection()->query('SELECT MAX(acctstarttime) FROM radacct')->fetchColumn();
        if (!is_string($reference) || $reference === '') {
            return ['referencia' => null, 'inicio' => null, 'callers' => []];
        }
        $from = date('Y-m-d H:i:s', (int) strtotime($reference) - $days * 86400);
        $rows = $this->fetchAll(
            "SELECT r.username, r.callingstationid
               FROM radacct r
               JOIN (SELECT username, MAX(radacctid) AS id FROM radacct WHERE acctstarttime >= :f GROUP BY username) x ON x.id = r.radacctid
               JOIN sis_cliente c ON c.login = r.username
              WHERE LOWER(TRIM(c.cli_ativado)) IN ('s','sim')",
            ['f' => $from]
        );
        $callers = [];
        foreach ($rows as $row) {
            $callers[(string) $row['username']] = (string) $row['callingstationid'];
        }

        return ['referencia' => $reference, 'inicio' => $from, 'callers' => $callers];
    }

    /**
     * SOMENTE LEITURA (SELECT): data mais recente que a integracao enxerga (cliente cadastrado ou sessao PPPoE).
     *
     * @return array{data: ?string, origem: ?string} data em AAAA-MM-DD
     */
    public function latestVisibleDate(): array
    {
        $client = $this->connection()->query('SELECT MAX(data_ins) FROM sis_cliente')->fetchColumn();
        $session = $this->connection()->query('SELECT MAX(acctstarttime) FROM radacct')->fetchColumn();
        $best = ['data' => null, 'origem' => null];
        foreach (['cliente' => $client, 'sessao' => $session] as $origin => $value) {
            if (is_string($value) && preg_match('/^\d{4}-\d{2}-\d{2}/', $value) === 1 && ($best['data'] === null || substr($value, 0, 10) > $best['data'])) {
                $best = ['data' => substr($value, 0, 10), 'origem' => $origin];
            }
        }

        return $best;
    }

    /**
     * SOMENTE LEITURA (SELECT): nome de cada login (chave em minusculas), em lotes.
     *
     * @param list<string> $logins
     * @return array<string, string>
     */
    public function clientNamesByLogins(array $logins): array
    {
        $logins = array_values(array_unique(array_filter(array_map(static fn ($l): string => trim((string) $l), $logins), static fn (string $l): bool => $l !== '')));
        $out = [];
        foreach (array_chunk($logins, 200) as $chunk) {
            $marks = implode(',', array_fill(0, count($chunk), '?'));
            $statement = $this->connection()->prepare("SELECT login, nome FROM sis_cliente WHERE login IN ({$marks})");
            $statement->execute($chunk);
            foreach ($statement->fetchAll() as $row) {
                $out[strtolower((string) $row['login'])] = trim((string) $row['nome']);
            }
        }

        return $out;
    }

    /**
     * Resumo de clientes por login para a ficha da ONU (SOMENTE LEITURA, lista fechada de campos: nunca CPF/CNPJ, telefone, e-mail nem
     * datas de nascimento). Chave = login em minusculas.
     *
     * @param list<string> $logins
     * @return array<string, array{login:string,nome:string,bairro:string,cidade:string,endereco:string,numero:string,coordenadas:string,plano:string,situacao:string}>
     */
    public function clientBriefByLogins(array $logins): array
    {
        $logins = array_values(array_unique(array_filter(array_map(static fn ($l): string => trim((string) $l), $logins), static fn (string $l): bool => $l !== '')));
        $out = [];
        foreach (array_chunk($logins, 200) as $chunk) {
            $marks = implode(',', array_fill(0, count($chunk), '?'));
            $statement = $this->connection()->prepare(
                'SELECT c.login, c.nome, c.bairro, c.cidade, c.endereco, c.numero, c.coordenadas, c.bloqueado, c.status_corte, c.cli_ativado,
                        COALESCE(NULLIF(p.nome, ""), NULLIF(c.plano, "")) AS plano_nome
                   FROM sis_cliente c LEFT JOIN sis_plano p ON LOWER(p.nome) = LOWER(c.plano) OR p.uuid_plano = c.plano
                  WHERE c.login IN (' . $marks . ')'
            );
            $statement->execute($chunk);
            foreach ($statement->fetchAll() as $row) {
                $key = strtolower(trim((string) $row['login']));
                if (isset($out[$key])) {
                    continue;
                }
                $blocked = strtolower(trim((string) ($row['bloqueado'] ?? ''))) === 'sim' || strtolower(trim((string) ($row['status_corte'] ?? ''))) === 'down';
                $active = in_array(strtolower(trim((string) ($row['cli_ativado'] ?? ''))), ['s', 'sim', '1', 'true', 'yes'], true);
                $out[$key] = [
                    'login' => trim((string) $row['login']), 'nome' => trim((string) $row['nome']), 'bairro' => trim((string) $row['bairro']),
                    'cidade' => trim((string) $row['cidade']), 'endereco' => trim((string) $row['endereco']), 'numero' => trim((string) $row['numero']),
                    'coordenadas' => trim((string) $row['coordenadas']), 'plano' => trim((string) $row['plano_nome']),
                    'situacao' => $blocked ? 'bloqueado' : ($active ? 'ativo' : 'desativado'),
                ];
            }
        }

        return $out;
    }

    /**
     * Relatório DICI (somente leitura): notas NFCom CONCLUIDO, com chave e protocolo, emitidas em
     * [$start, $endExclusive) (datas Y-m-d), uma linha por nota, ligadas ao cliente pelo uuid que vem em
     * sis_nfcom.opcoes -> cliente ("uuid|nome|..."). Notas sem cliente casado voltam com cliente_id nulo.
     * Também devolve quantas notas PROCESSANDO existem no período (podem ainda virar CONCLUIDO no MkAuth real).
     * Roda em START TRANSACTION READ ONLY e nunca escreve no MkAuth.
     *
     * @return array{invoices: list<array<string,mixed>>, processing: int}
     */
    public function diciInvoicesForPeriod(string $start, string $endExclusive): array
    {
        $uuid = "SUBSTRING_INDEX(JSON_UNQUOTE(JSON_EXTRACT(n.opcoes, '$.cliente')), '|', 1)";
        $pdo = $this->connection();
        $pdo->exec('START TRANSACTION READ ONLY');

        try {
            $invoices = $this->fetchAll(
                "SELECT n.uuid_nfcom, n.numero, n.emissao,
                        JSON_UNQUOTE(JSON_EXTRACT(n.opcoes, '$.cnpj')) AS cnpj,
                        JSON_UNQUOTE(JSON_EXTRACT(n.opcoes, '$.total_itens')) AS total_itens,
                        JSON_UNQUOTE(JSON_EXTRACT(n.opcoes, '$.cliente')) AS cliente_texto,
                        c.id AS cliente_id, c.login, c.nome, c.cidade, c.cidade_ibge, c.local_dici, c.cpf_cnpj,
                        c.plano AS cliente_plano,
                        p.nome AS plano_nome, p.tecnologia, p.veldown,
                        (SELECT COUNT(*) FROM sis_plano px WHERE px.nome = c.plano) AS plano_matches
                 FROM sis_nfcom n
                 LEFT JOIN sis_cliente c ON c.uuid_cliente = {$uuid}
                 LEFT JOIN sis_plano p ON p.nome = c.plano
                 WHERE n.status = 'CONCLUIDO'
                   AND n.emissao >= :start AND n.emissao < :end
                   AND TRIM(COALESCE(n.chave, '')) <> ''
                   AND TRIM(COALESCE(n.protocolo, '')) <> ''
                 ORDER BY n.emissao, n.numero",
                ['start' => $start, 'end' => $endExclusive]
            );
            $processing = $this->countRows(
                "SELECT COUNT(*) FROM sis_nfcom WHERE status = 'PROCESSANDO' AND emissao >= :start AND emissao < :end",
                ['start' => $start, 'end' => $endExclusive]
            );
        } finally {
            $pdo->exec('COMMIT');
        }

        return ['invoices' => $invoices, 'processing' => $processing];
    }

    private function connection(): PDO
    {
        if ($this->pdo instanceof PDO) {
            return $this->pdo;
        }

        if (!$this->isConfigured()) {
            throw new RuntimeException('Banco MkAuth nao configurado.');
        }

        $dsn = sprintf(
            'mysql:host=%s;port=%s;dbname=%s;charset=%s',
            $this->host,
            $this->port,
            $this->database,
            $this->charset
        );

        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_TIMEOUT => $this->timeoutSeconds,
        ];
        if (defined('PDO::MYSQL_ATTR_READ_TIMEOUT')) {
            $options[(int) constant('PDO::MYSQL_ATTR_READ_TIMEOUT')] = $this->timeoutSeconds;
        }

        try {
            $this->pdo = new PDO($dsn, $this->username, $this->password, $options);
        } catch (PDOException $exception) {
            throw new RuntimeException('Falha ao conectar no banco MkAuth: ' . $exception->getMessage(), 0, $exception);
        }

        return $this->pdo;
    }

    private function fetchAll(string $sql, array $params = []): array
    {
        $statement = $this->connection()->prepare($sql);
        $statement->execute($params);

        $rows = $statement->fetchAll();

        return is_array($rows) ? $rows : [];
    }

    private function fetchOne(string $sql, array $params = []): ?array
    {
        $statement = $this->connection()->prepare($sql);
        $statement->execute($params);

        $row = $statement->fetch();

        return is_array($row) ? $row : null;
    }

    private function rowExists(string $sql, array $params = []): bool
    {
        $statement = $this->connection()->prepare($sql);
        $statement->execute($params);

        return (bool) $statement->fetchColumn();
    }

    private function countRows(string $sql, array $params = []): int
    {
        $statement = $this->connection()->prepare($sql);
        $statement->execute($params);

        return (int) $statement->fetchColumn();
    }

    private function normalizeSearchText(string $value): string
    {
        $value = mb_strtolower(trim(preg_replace('/\s+/', ' ', $value) ?? $value), 'UTF-8');
        if (function_exists('iconv')) {
            $converted = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $value);
            if (is_string($converted) && $converted !== '') {
                $value = $converted;
            }
        }

        $value = preg_replace('/[^a-z0-9._ -]+/', ' ', $value) ?? $value;

        return trim(preg_replace('/\s+/', ' ', $value) ?? $value);
    }

    private function searchTokens(string $normalizedTerm): array
    {
        $tokens = preg_split('/\s+/', trim($normalizedTerm)) ?: [];
        $tokens = array_values(array_unique(array_filter(
            array_map(static fn (string $token): string => trim($token), $tokens),
            static fn (string $token): bool => strlen($token) >= 2
        )));

        return array_slice($tokens, 0, 5);
    }

    private function normalizedSqlText(string $field): string
    {
        $expression = 'LOWER(COALESCE(' . $field . ', ""))';
        $replacements = [
            'á' => 'a', 'à' => 'a', 'ã' => 'a', 'â' => 'a', 'ä' => 'a',
            'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e',
            'í' => 'i', 'ì' => 'i', 'î' => 'i', 'ï' => 'i',
            'ó' => 'o', 'ò' => 'o', 'õ' => 'o', 'ô' => 'o', 'ö' => 'o',
            'ú' => 'u', 'ù' => 'u', 'û' => 'u', 'ü' => 'u',
            'ç' => 'c',
        ];

        foreach ($replacements as $from => $to) {
            $expression = 'REPLACE(' . $expression . ', "' . $from . '", "' . $to . '")';
        }

        return $expression;
    }

    private function columnExists(string $table, string $column): bool
    {
        static $cache = [];
        $key = strtolower($table . '.' . $column);

        if (array_key_exists($key, $cache)) {
            return $cache[$key];
        }

        try {
            $row = $this->fetchOne(
                'SELECT 1
                 FROM information_schema.columns
                 WHERE table_schema = DATABASE()
                   AND table_name = :table_name
                   AND column_name = :column_name
                 LIMIT 1',
                [
                    'table_name' => $table,
                    'column_name' => $column,
                ]
            );
        } catch (\Throwable) {
            $row = null;
        }

        $cache[$key] = $row !== null;

        return $cache[$key];
    }

    private function arrayGetCaseInsensitive(array $array, string $key): mixed
    {
        if (array_key_exists($key, $array)) {
            return $array[$key];
        }

        $lowerKey = strtolower($key);
        foreach ($array as $candidateKey => $value) {
            if (strtolower((string) $candidateKey) === $lowerKey) {
                return $value;
            }
        }

        return null;
    }

    private function normalizeCompanyLegalRow(array $row): array
    {
        $brandName = trim((string) ($row['nome'] ?? $row['nomefan'] ?? $row['contato'] ?? ''));
        $legalName = trim((string) ($row['razao'] ?? $row['razaosoc'] ?? $row['nome'] ?? $row['nomefan'] ?? ''));
        $document = trim((string) ($row['cnpj'] ?? $row['cpf_cnpj'] ?? ''));
        $street = trim((string) ($row['endereco'] ?? ''));
        $number = trim((string) ($row['numero'] ?? ''));
        $addressParts = array_filter([$street, $number], static fn (string $value): bool => $value !== '');
        $address = $addressParts !== [] ? implode(', ', $addressParts) : '';
        $neighborhood = trim((string) ($row['bairro'] ?? ''));
        $city = trim((string) ($row['cidade'] ?? ''));
        $state = trim((string) ($row['estado'] ?? ''));
        $zip = trim((string) ($row['cep'] ?? ''));
        $phone = trim((string) ($row['fone'] ?? $row['telefone'] ?? $row['celular'] ?? $row['whatsapp'] ?? ''));
        $site = trim((string) ($row['site'] ?? ''));
        $email = trim((string) ($row['email'] ?? ''));
        $anatelProcess = trim((string) ($row['fistel'] ?? $row['codigo_receita'] ?? ''));

        if ($brandName === '' && $legalName === '' && $document === '' && $address === '' && $phone === '' && $email === '') {
            return [];
        }

        return [
            'brand_name' => $brandName,
            'legal_name' => $legalName !== '' ? $legalName : $brandName,
            'document' => $document,
            'address' => $address,
            'neighborhood' => $neighborhood,
            'city' => $city,
            'state' => $state,
            'zip' => $zip,
            'phone' => $phone,
            'site' => $site,
            'email' => $email,
            'anatel_process' => $anatelProcess,
            'nome' => $brandName,
            'razao' => $legalName !== '' ? $legalName : $brandName,
            'cnpj' => $document,
            'endereco' => $address,
            'bairro' => $neighborhood,
            'cidade' => $city,
            'estado' => $state,
            'cep' => $zip,
            'telefone' => $phone,
            'fone' => $phone,
            'celular' => $phone,
            'site' => $site,
            'email' => $email,
            'autorizacao_anatel' => $anatelProcess,
            'processo_scm' => $anatelProcess,
        ];
    }

    private function normalizeClientProfileRow(array $row): array
    {
        $document = preg_replace('/\D+/', '', (string) ($row['cpf_cnpj'] ?? '')) ?? '';
        $phone = trim((string) ($row['celular'] ?? $row['fone'] ?? ''));
        $planName = trim((string) ($row['plano_nome'] ?? $row['plano'] ?? ''));
        $planTechnology = trim((string) ($row['plano_tecnologia'] ?? ''));
        $blocked = strtolower(trim((string) ($row['bloqueado'] ?? 'nao')));
        $active = strtolower(trim((string) ($row['cli_ativado'] ?? '')));
        $online = !empty($row['online_now']);

        $status = 'desconhecido';
        if ($blocked === 'sim') {
            $status = 'bloqueado';
        } elseif ($active === '' && $online) {
            $status = 'desconectado';
        } elseif (in_array($active, ['s', 'sim', '1', 'true', 'yes'], true)) {
            $status = $online ? 'ativo' : 'desconectado';
        } elseif (trim((string) ($row['login'] ?? '')) !== '') {
            $status = 'cadastrado';
        }

        return [
            'id' => (int) ($row['id'] ?? 0),
            'uuid_cliente' => (string) ($row['uuid_cliente'] ?? ''),
            'nome' => trim((string) ($row['nome'] ?? '')),
            'login' => trim((string) ($row['login'] ?? '')),
            'cpf_cnpj' => $document,
            'fone' => $phone,
            'celular' => trim((string) ($row['celular'] ?? '')),
            'bairro' => trim((string) ($row['bairro'] ?? '')),
            'cidade' => trim((string) ($row['cidade'] ?? '')),
            'estado' => trim((string) ($row['estado'] ?? '')),
            'cep' => trim((string) ($row['cep'] ?? '')),
            'email' => trim((string) ($row['email'] ?? '')),
            'emails' => array_values(array_filter(array_unique([
                trim((string) ($row['email'] ?? '')),
            ]))),
            'phones' => array_values(array_filter(array_unique([
                trim((string) ($row['celular'] ?? '')),
                trim((string) ($row['celular2'] ?? '')),
                trim((string) ($row['fone'] ?? '')),
            ]))),
            'endereco' => trim((string) ($row['endereco'] ?? '')),
            'numero' => trim((string) ($row['numero'] ?? '')),
            'complemento' => trim((string) ($row['complemento'] ?? '')),
            'reference' => trim((string) ($row['dot_ref'] ?? '')),
            'coordinates' => trim((string) ($row['coordenadas'] ?? '')),
            'city_ibge' => trim((string) ($row['cidade_ibge'] ?? '')),
            'venc' => trim((string) ($row['venc'] ?? '')),
            'plano' => $planName,
            'plano_nome' => $planName,
            'plano_uuid' => trim((string) ($row['plano_uuid'] ?? '')),
            'contrato' => trim((string) ($row['contrato'] ?? '')),
            'responsavel' => trim((string) ($row['responsavel'] ?? '')),
            'nome_resumido' => trim((string) ($row['nome_res'] ?? '')),
            'nascimento' => trim((string) ($row['nascimento'] ?? '')),
            'rg' => trim((string) ($row['rg'] ?? '')),
            'pessoa' => trim((string) ($row['pessoa'] ?? '')),
            'equipamento' => trim((string) ($row['equipamento'] ?? '')),
            'onu_ont' => trim((string) ($row['onu_ont'] ?? '')),
            'porta_olt' => trim((string) ($row['porta_olt'] ?? '')),
            'caixa_herm' => trim((string) ($row['caixa_herm'] ?? '')),
            'porta_splitter' => trim((string) ($row['porta_splitter'] ?? '')),
            'interface' => trim((string) ($row['interface'] ?? '')),
            'user_mac' => trim((string) ($row['user_mac'] ?? '')),
            'user_ip' => trim((string) ($row['user_ip'] ?? '')),
            'ip' => trim((string) ($row['user_ip'] ?? '')),
            'plano_valor' => trim((string) ($row['plano_valor'] ?? '')),
            'plano_tecnologia' => $planTechnology,
            'cli_ativado' => (string) ($row['cli_ativado'] ?? ''),
            'bloqueado' => (string) ($row['bloqueado'] ?? ''),
            'online_now' => $online,
            'status' => $status,
            'cadastro' => trim((string) ($row['cadastro'] ?? '')),
            'last_update' => trim((string) ($row['last_update'] ?? '')),
            'tipo_cob' => trim((string) ($row['tipo_cob'] ?? '')),
            'tit_abertos' => isset($row['tit_abertos']) ? (int) $row['tit_abertos'] : null,
            'tit_vencidos' => isset($row['tit_vencidos']) ? (int) $row['tit_vencidos'] : null,
            'source' => 'MkAuth',
        ];
    }

    private function companyLegalProfileIsComplete(array $data): bool
    {
        $required = ['brand_name', 'legal_name', 'document', 'address', 'city', 'state', 'zip', 'phone', 'email'];

        foreach ($required as $field) {
            if (trim((string) ($data[$field] ?? '')) === '') {
                return false;
            }
        }

        return true;
    }

    private function normalizeBoolean(mixed $value): bool
    {
        if (is_bool($value)) {
            return $value;
        }

        if (is_int($value)) {
            return $value === 1;
        }

        $normalized = strtolower(trim((string) $value));

        return in_array($normalized, ['1', 'true', 'yes', 'sim', 'on'], true);
    }

    private function candidateHashes(string $password): array
    {
        $algos = array_filter(array_map('trim', explode(',', $this->hashAlgos)));

        if ($algos === []) {
            $algos = ['sha256', 'sha1'];
        }

        $candidates = [];

        foreach ($algos as $algo) {
            if ($algo === '') {
                continue;
            }

            if (in_array($algo, hash_algos(), true)) {
                $candidates[] = hash($algo, $password);
            }
        }

        return $candidates;
    }

    private function verifyStoredPassword(string $password, string $storedHash): bool
    {
        $storedHash = trim($storedHash);

        if ($storedHash === '') {
            return false;
        }

        if (str_starts_with($storedHash, '$2y$') || str_starts_with($storedHash, '$2a$') || str_starts_with($storedHash, '$2b$') || str_starts_with($storedHash, '$argon2')) {
            return password_verify($password, $storedHash);
        }

        if (strlen($storedHash) === 40 && ctype_xdigit($storedHash)) {
            return hash_equals(strtolower($storedHash), sha1($password));
        }

        if (strlen($storedHash) === 64 && ctype_xdigit($storedHash)) {
            return hash_equals(strtolower($storedHash), hash('sha256', $password));
        }

        return false;
    }
}
