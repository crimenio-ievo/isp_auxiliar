<?php

declare(strict_types=1);

use App\Core\Url;
use App\Services\Reports\DiciReport;

$h = static fn (mixed $value): string => htmlspecialchars((string) $value, ENT_QUOTES, 'UTF-8');
$month = (string) ($month ?? '');
$result = is_array($result ?? null) ? $result : null;
$error = (string) ($error ?? '');
$report = $report ?? null;
$exportUrl = static fn (string $format, string $cnpj = ''): string => Url::to('/relatorios/dici/exportar?mes=' . rawurlencode($month) . '&formato=' . $format . ($cnpj !== '' ? '&cnpj=' . $cnpj : ''));
$formatCnpj = static fn (string $d): string => strlen($d) === 14 ? preg_replace('/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/', '$1.$2.$3/$4-$5', $d) : $d;

ob_start();
?>
<section class="page-header">
    <div>
        <p class="section-heading__eyebrow">Relatórios</p>
        <h1>DICI (Anatel)</h1>
        <p class="page-description">Um acesso por nota NFCom concluída no mês (com chave e protocolo), sem filtro de status atual do cliente. Somente leitura: nada é corrigido automaticamente.</p>
    </div>
</section>

<section class="card">
    <form method="get" action="<?= $h(Url::to('/relatorios/dici')); ?>" class="hero-actions">
        <label>Mês de referência
            <input type="month" name="mes" value="<?= $h($month); ?>" required>
        </label>
        <button class="button" type="submit">Gerar</button>
        <a class="button button--ghost" href="<?= $h(Url::to('/relatorios')); ?>">Todos os relatórios</a>
    </form>
</section>

<?php if ($error !== ''): ?>
    <section class="card"><p class="page-description"><strong><?= $h($error); ?></strong></p></section>
<?php elseif ($result !== null): ?>
    <?php $c = $result['controls']; ?>
    <?php foreach ($result['alerts'] as $alert): ?>
        <section class="card"><p class="page-description" role="alert"><strong>Atenção:</strong> <?= $h($alert); ?></p></section>
    <?php endforeach; ?>

    <section class="card">
        <div class="section-heading"><p class="section-heading__eyebrow">Totais de controle — <?= $h($result['mes'] . '/' . $result['year']); ?></p></div>
        <div class="table-wrap">
            <table class="table">
                <tbody>
                <tr><td>Notas válidas (CONCLUIDO, com chave e protocolo)</td><td><strong><?= (int) $c['notas_validas']; ?></strong></td></tr>
                <tr><td>Acessos no agregado</td><td><strong><?= (int) $c['acessos']; ?></strong></td></tr>
                <tr><td>Notas sem cliente (uuid não encontrado)</td><td><?= (int) $c['notas_sem_cliente']; ?></td></tr>
                <tr><td>Notas com cliente, fora do agregado por pendência</td><td><?= (int) $c['excluidas_por_pendencia']; ?></td></tr>
                <tr><td>Acessos com velocidade pelo valor da nota (plano com veldown 0)</td><td><?= (int) $c['fallback_valor']; ?></td></tr>
                <tr><td>Notas PROCESSANDO no mês</td><td><?= (int) $c['processando']; ?></td></tr>
                <tr><td>Conferência (válidas = agregado + sem cliente + fora por pendência)</td><td><?= $c['confere'] ? 'confere' : 'NÃO CONFERE'; ?></td></tr>
                </tbody>
            </table>
        </div>
    </section>

    <?php if ($result['groups'] === []): ?>
        <section class="card"><p class="page-description">Nenhum acesso no agregado para este mês.</p></section>
    <?php endif; ?>
    <?php foreach ($result['groups'] as $group): ?>
        <section class="card">
            <div class="section-heading"><p class="section-heading__eyebrow">Agregado — CNPJ <?= $h($formatCnpj($group['cnpj'])); ?> — <?= (int) $group['acessos']; ?> acessos</p></div>
            <div class="hero-actions">
                <a class="button" href="<?= $h($exportUrl('anatel', $group['cnpj'])); ?>">Exportar CSV Anatel</a>
                <a class="button button--ghost" href="<?= $h($exportUrl('detalhado')); ?>">Exportar CSV detalhado (conferência)</a>
            </div>
            <div class="table-wrap">
                <table class="table">
                    <thead><tr>
                        <?php foreach (DiciReport::ANATEL_HEADER as $col): ?><th><?= $h($col); ?></th><?php endforeach; ?>
                    </tr></thead>
                    <tbody>
                    <?php foreach ($group['rows'] as $r): ?>
                        <tr>
                            <td><?= $h($r['cnpj']); ?></td><td><?= $h($r['ano']); ?></td><td><?= $h($r['mes']); ?></td><td><?= $h($r['cod_ibge']); ?></td>
                            <td><?= $h($r['tipo_cliente']); ?></td><td><?= $h($r['tipo_atendimento']); ?></td><td><?= $h($r['tipo_meio']); ?></td>
                            <td><?= $h($r['tipo_produto']); ?></td><td><?= $h($r['tipo_tecnologia']); ?></td>
                            <td><?= $h($report->formatSpeed((float) $r['velocidade'])); ?></td><td><?= (int) $r['acessos']; ?></td>
                        </tr>
                    <?php endforeach; ?>
                    <tr><td colspan="10"><strong>Total</strong></td><td><strong><?= (int) $group['acessos']; ?></strong></td></tr>
                    </tbody>
                </table>
            </div>
        </section>
    <?php endforeach; ?>
    <?php if ($result['groups'] === []): ?>
        <section class="card"><div class="hero-actions"><a class="button button--ghost" href="<?= $h($exportUrl('detalhado')); ?>">Exportar CSV detalhado (conferência)</a></div></section>
    <?php endif; ?>

    <section class="card">
        <div class="section-heading"><p class="section-heading__eyebrow">Pendências (<?= count($result['pending']); ?>)</p></div>
        <?php if ($result['pending'] === []): ?>
            <p class="page-description">Nenhuma pendência neste mês.</p>
        <?php else: ?>
            <p class="page-description">As pendências marcadas como exclusão tiram a nota do agregado; "cidade × IBGE" só avisa. Corrija no MkAuth e gere de novo.</p>
            <div class="table-wrap">
                <table class="table">
                    <thead><tr><th>Pendência</th><th>Nota</th><th>Login</th><th>Nome</th><th>Detalhe</th></tr></thead>
                    <tbody>
                    <?php foreach ($result['pending'] as $p): ?>
                        <tr>
                            <td><?= $h(DiciReport::PENDING_LABELS[$p['tipo']] ?? $p['tipo']); ?></td>
                            <td><?= $h($p['numero']); ?></td>
                            <td><?= $h($p['login']); ?></td>
                            <td><?= $h($p['nome']); ?></td>
                            <td><?= $h($p['detalhe']); ?></td>
                        </tr>
                    <?php endforeach; ?>
                    </tbody>
                </table>
            </div>
        <?php endif; ?>
    </section>
<?php endif; ?>
<?php
$content = (string) ob_get_clean();

require __DIR__ . '/../layouts/app.php';
