<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Core\AccessControl;
use App\Core\Config;
use App\Core\Flash;
use App\Core\Request;
use App\Core\Response;
use App\Core\View;
use App\Infrastructure\Local\LocalRepository;
use App\Services\Reports\DiciReport;
use App\Services\Reports\Report;
use Throwable;

/**
 * Área /relatorios: lista os relatórios e atende cada um. Os relatórios são classes próprias, listadas
 * explicitamente em reports(); somente leitura (nenhuma escrita no MkAuth nem no banco local).
 */
final class ReportController
{
    private const NO_STORE = ['Cache-Control' => 'private, no-store'];

    public function __construct(
        private View $view,
        private Config $config,
        private LocalRepository $localRepository,
        private DiciReport $dici
    ) {
    }

    /** @return list<Report> */
    private function reports(): array
    {
        return [$this->dici];
    }

    public function index(Request $request): Response
    {
        $user = $this->resolveViewUser();
        $available = array_values(array_filter($this->reports(), fn (Report $r): bool => AccessControl::can($user['access'], $r->permission())));
        if ($available === [] && !AccessControl::can($user['access'], 'financeiro')) {
            return $this->denied();
        }

        return Response::html($this->view->render('reports/index', $this->viewData($request, 'Relatórios', $user) + ['reports' => $available]), 200, self::NO_STORE);
    }

    public function dici(Request $request): Response
    {
        $user = $this->resolveViewUser();
        if (!AccessControl::can($user['access'], $this->dici->permission())) {
            return $this->denied();
        }

        $month = $this->dici->normalizeMonth((string) $request->query('mes', ''));
        $result = null;
        $error = '';
        try {
            $result = $this->dici->generate($month);
        } catch (Throwable $exception) {
            error_log('[relatorio dici] ' . $exception::class . ': ' . $exception->getMessage());
            $error = 'Não foi possível consultar o MkAuth agora. Confira a conexão e tente de novo.';
        }

        return Response::html($this->view->render('reports/dici', $this->viewData($request, 'Relatório DICI', $user) + [
            'month' => $month,
            'result' => $result,
            'error' => $error,
            'report' => $this->dici,
            'radioPending' => $result !== null && $this->dici->radioCodePending($result),
        ]), 200, self::NO_STORE);
    }

    public function diciExport(Request $request): Response
    {
        $user = $this->resolveViewUser();
        if (!AccessControl::can($user['access'], $this->dici->permission())) {
            return $this->denied();
        }

        $month = $this->dici->normalizeMonth((string) $request->query('mes', ''));
        $format = (string) $request->query('formato', 'anatel');
        $format = $format === 'detalhado' ? 'clientes' : $format; // nome antigo
        if (!in_array($format, ['anatel', 'cidades', 'clientes'], true)) {
            return Response::html('Formato desconhecido.', 422, self::NO_STORE);
        }
        try {
            $result = $this->dici->generate($month);
        } catch (Throwable $exception) {
            error_log('[relatorio dici export] ' . $exception::class . ': ' . $exception->getMessage());

            return Response::html('Não foi possível consultar o MkAuth agora.', 502, self::NO_STORE);
        }

        $cnpj = '';
        if ($format === 'cidades') {
            $body = $this->dici->cityCsv($result);
            $filename = 'dici-por-cidade-' . $month . '.csv';
        } elseif ($format === 'clientes') {
            $body = $this->dici->detailCsv($result);
            $filename = 'dici-clientes-' . $month . '.csv';
        } else {
            // O arquivo da Anatel não sai com código provisório: a tela desativa o botão e o servidor recusa.
            if ($this->dici->radioCodePending($result)) {
                return Response::html('O código de tecnologia do rádio ainda não foi definido; o arquivo da Anatel não pode ser gerado.', 409, self::NO_STORE);
            }
            $cnpj = preg_replace('/\D/', '', (string) $request->query('cnpj', '')) ?? '';
            if ($cnpj === '' && count($result['groups']) === 1) {
                $cnpj = (string) array_key_first($result['groups']);
            }
            if (!isset($result['groups'][$cnpj])) {
                return Response::html('Informe um CNPJ presente no relatório do mês.', 422, self::NO_STORE);
            }
            $body = $this->dici->anatelCsv($result, $cnpj);
            $filename = 'dici-anatel-' . $cnpj . '-' . $month . '.csv';
        }

        $this->audit($request, $user, [
            'relatorio' => $this->dici->id(),
            'mes' => $month,
            'formato' => $format,
            'cnpj' => $cnpj,
            'acessos' => (int) $result['controls']['acessos'],
        ]);

        return $this->csvResponse($body, $filename);
    }

    /** Auditoria da exportação (o arquivo traz nomes e logins de clientes). Falha de auditoria não impede o download. */
    private function audit(Request $request, array $user, array $context): void
    {
        try {
            $this->localRepository->log(
                null,
                (string) ($user['login'] ?? ''),
                'report.dici.exported',
                'report',
                null,
                $context,
                (string) $request->server('REMOTE_ADDR', ''),
                substr((string) $request->header('User-Agent', ''), 0, 255)
            );
        } catch (Throwable $exception) {
            error_log('[relatorio dici export] auditoria falhou: ' . $exception->getMessage());
        }
    }

    private function csvResponse(string $body, string $filename): Response
    {
        return new Response($body, 200, self::NO_STORE + [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="' . $filename . '"',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    private function denied(): Response
    {
        Flash::set('error', 'Seu usuário não possui acesso aos relatórios.');

        return Response::redirect('/dashboard');
    }

    /** @return array<string,mixed> */
    private function viewData(Request $request, string $title, array $user): array
    {
        return [
            'pageTitle' => $title,
            'currentPath' => $request->path(),
            'basePath' => $request->basePath(),
            'appName' => $this->config->get('app.name', 'ISP Auxiliar'),
            'user' => $user,
        ];
    }

    private function resolveViewUser(): array
    {
        $user = $_SESSION['user'] ?? ['name' => 'Operador', 'login' => '', 'role' => 'Operação', 'source' => 'fallback'];
        $user['login'] = $this->localRepository->normalizeLogin((string) ($user['login'] ?? ''));
        $access = $this->localRepository->accessProfileForUser($user);
        $user['access'] = $access;
        $user['can_manage_settings'] = $access['can_manage_settings'];
        $user['can_access_contracts'] = $access['can_access_contracts'];
        $user['can_manage_financial'] = $access['can_manage_financial'];
        $user['can_manage'] = !empty($user['can_manage']) || $access['is_manager'];
        if ($access['is_admin']) {
            $user['role'] = 'admin';
        } elseif ($access['is_manager']) {
            $user['role'] = 'manager';
        }

        return $user;
    }
}
