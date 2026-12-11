<?php

declare(strict_types=1);

use App\Core\Url;

$h = static fn (mixed $value): string => htmlspecialchars((string) $value, ENT_QUOTES, 'UTF-8');
$reports = is_array($reports ?? null) ? $reports : [];

ob_start();
?>
<section class="page-header">
    <div>
        <p class="section-heading__eyebrow">Gestão</p>
        <h1>Relatórios</h1>
        <p class="page-description">Relatórios somente leitura, calculados na hora a partir do MkAuth.</p>
    </div>
</section>

<section class="card">
    <?php if ($reports === []): ?>
        <p class="page-description">Nenhum relatório disponível para o seu perfil.</p>
    <?php endif; ?>
    <div class="table-wrap">
        <table class="table">
            <thead><tr><th>Relatório</th><th>Descrição</th><th></th></tr></thead>
            <tbody>
            <?php foreach ($reports as $report): ?>
                <tr>
                    <td><strong><?= $h($report->name()); ?></strong></td>
                    <td><?= $h($report->description()); ?></td>
                    <td><a class="button" href="<?= $h(Url::to('/relatorios/' . $report->id())); ?>">Abrir</a></td>
                </tr>
            <?php endforeach; ?>
            </tbody>
        </table>
    </div>
</section>
<?php
$content = (string) ob_get_clean();

require __DIR__ . '/../layouts/app.php';
