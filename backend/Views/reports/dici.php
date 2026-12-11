<?php

declare(strict_types=1);

use App\Core\Url;

$h = static fn (mixed $value): string => htmlspecialchars((string) $value, ENT_QUOTES, 'UTF-8');
$month = (string) ($month ?? '');
$result = is_array($result ?? null) ? $result : null;
$error = (string) ($error ?? '');
$report = $report ?? null;
$radioPending = !empty($radioPending);
$exportUrl = static fn (string $format, string $cnpj = ''): string => Url::to('/relatorios/dici/exportar?mes=' . rawurlencode($month) . '&formato=' . $format . ($cnpj !== '' ? '&cnpj=' . $cnpj : ''));
$formatCnpj = static fn (string $d): string => strlen($d) === 14 ? (string) preg_replace('/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/', '$1.$2.$3/$4-$5', $d) : $d;
$plural = static fn (int $n, string $one, string $many): string => $n . ' ' . ($n === 1 ? $one : $many);

// Estado geral, calculado uma vez para a barra, a caixa de status e os botões.
$c = $result['controls'] ?? [];
$groups = $result['groups'] ?? [];
$cities = $result['cities'] ?? ['rows' => [], 'total' => 0, 'fibra' => 0, 'radio' => 0, 'cidades' => 0, 'urbanos' => 0, 'pj' => 0];
$pending = $result['pending'] ?? [];
$outOfFile = (int) ($c['notas_sem_cliente'] ?? 0) + (int) ($c['excluidas_por_pendencia'] ?? 0);
$processing = (int) ($c['processando'] ?? 0);
$divergent = count(array_unique(array_map(
    static fn (array $p): string => (string) $p['numero'],
    array_filter($pending, static fn (array $p): bool => in_array($p['tipo'], ['cidade_x_ibge', 'ibge_sem_nome'], true))
)));
$warnings = count(array_filter($pending, static fn (array $p): bool => $p['grupo'] === 'confira'));
$tone = ($outOfFile > 0 || $radioPending) ? 'error' : (($processing > 0 || $warnings > 0 || ($result['alerts'] ?? []) !== []) ? 'warning' : 'success');
$anatelBlocked = $result === null || $radioPending || $groups === [];
$anatelReason = $result === null ? 'Gere o relatório para baixar.'
    : ($radioPending ? 'Bloqueado: falta definir o código de tecnologia do rádio.' : ($groups === [] ? 'Nenhum acesso neste mês.' : ''));

ob_start();
?>
<section class="page-header">
    <div>
        <p class="section-heading__eyebrow"><a href="<?= $h(Url::to('/relatorios')); ?>">Relatórios</a> › DICI</p>
        <h1>DICI — acessos de internet (Anatel)</h1>
        <p class="page-description">Clientes que geraram nota fiscal (NFCom) no mês. Os dados vêm do MkAuth e nada é alterado por esta tela.</p>
    </div>
</section>

<section class="card dici-toolbar">
    <form method="get" action="<?= $h(Url::to('/relatorios/dici')); ?>" data-submit-on-change class="dici-toolbar__month">
        <label>Mês de referência
            <input type="month" name="mes" value="<?= $h($month); ?>" required>
        </label>
        <noscript><button class="button button--ghost" type="submit">Gerar</button></noscript>
    </form>
    <div class="dici-toolbar__actions">
        <?php if (count($groups) > 1 && !$anatelBlocked): ?>
            <?php foreach ($groups as $group): ?>
                <a class="button" href="<?= $h($exportUrl('anatel', $group['cnpj'])); ?>">Baixar arquivo da Anatel (CNPJ <?= $h($formatCnpj($group['cnpj'])); ?>)</a>
            <?php endforeach; ?>
        <?php elseif ($anatelBlocked): ?>
            <button class="button" type="button" disabled aria-describedby="dici-anatel-reason" title="<?= $h($anatelReason); ?>">Baixar arquivo da Anatel</button>
        <?php else: ?>
            <a class="button" href="<?= $h($exportUrl('anatel')); ?>">Baixar arquivo da Anatel</a>
        <?php endif; ?>
        <?php if ($result !== null): ?>
            <a class="button button--ghost" href="<?= $h($exportUrl('cidades')); ?>">Planilha por cidade (financeiro)</a>
            <a class="button button--ghost" href="<?= $h($exportUrl('clientes')); ?>">Lista de clientes</a>
        <?php endif; ?>
    </div>
    <?php if ($anatelBlocked): ?>
        <p class="helper-text" id="dici-anatel-reason"><?= $h($anatelReason); ?></p>
    <?php endif; ?>
</section>

<?php if ($error !== ''): ?>
    <div class="alert alert--error" role="alert"><?= $h($error); ?></div>
<?php elseif ($result !== null): ?>
    <section class="alert alert--<?= $h($tone); ?> dici-status" role="status">
        <ul class="dici-checklist">
            <?php if ($outOfFile === 0): ?>
                <li><span aria-hidden="true">✓</span> As <?= (int) $c['notas_validas']; ?> notas concluídas do mês viraram <?= (int) $c['acessos']; ?> acessos. Nenhum cliente ficou de fora do arquivo.</li>
            <?php else: ?>
                <?php
                $why = [];
                if ((int) $c['notas_sem_cliente'] > 0) {
                    $why[] = $plural((int) $c['notas_sem_cliente'], 'nota sem cliente no cadastro', 'notas sem cliente no cadastro');
                }
                if ((int) $c['excluidas_por_pendencia'] > 0) {
                    $why[] = $plural((int) $c['excluidas_por_pendencia'], 'cliente com cadastro incompleto', 'clientes com cadastro incompleto');
                }
                ?>
                <li><span aria-hidden="true">✗</span> Das <?= (int) $c['notas_validas']; ?> notas concluídas do mês, <?= (int) $c['acessos']; ?> viraram acessos e <?= $h($plural($outOfFile, 'ficou', 'ficaram')); ?> de fora do arquivo (<?= $h(implode(', ', $why)); ?>). <a href="#dici-conferir">Ver quem ficou de fora</a>.</li>
            <?php endif; ?>
            <?php if ($radioPending): ?>
                <li><span aria-hidden="true">✗</span> O código de tecnologia do rádio ainda não foi definido. O arquivo da Anatel só pode ser baixado depois que esse código for configurado no sistema.</li>
            <?php endif; ?>
            <?php if ($processing > 0): ?>
                <li><span aria-hidden="true">!</span> <?= $h($plural($processing, 'nota ainda está', 'notas ainda estão')); ?> em processamento no MkAuth. <?= $processing === 1 ? 'Ela entra quando for concluída' : 'Elas entram quando forem concluídas'; ?>: gere de novo antes de enviar.</li>
            <?php endif; ?>
            <?php if ($divergent > 0): ?>
                <li><span aria-hidden="true">!</span> <?= $h($plural($divergent, 'cliente com cidade e código IBGE que não combinam', 'clientes com cidade e código IBGE que não combinam')); ?>. <?= $divergent === 1 ? 'Ele está no arquivo' : 'Eles estão no arquivo'; ?>, no município do código. <a href="#dici-conferir">Conferir antes de enviar</a>.</li>
            <?php endif; ?>
            <?php foreach ($result['alerts'] as $alert): ?>
                <li><span aria-hidden="true">!</span> <?= $h($alert); ?></li>
            <?php endforeach; ?>
        </ul>
    </section>

    <section class="stats-grid alert-tiles dici-cards">
        <?php foreach ([
            ['label' => 'Clientes no mês', 'value' => (string) $cities['total'], 'description' => '1 nota = 1 acesso', 'variant' => 'queue'],
            ['label' => 'Fibra', 'value' => (string) $cities['fibra'], 'description' => 'acessos por fibra', 'variant' => 'queue'],
            ['label' => 'Rádio', 'value' => (string) $cities['radio'], 'description' => 'acessos por rádio', 'variant' => 'queue'],
            ['label' => 'Cidades', 'value' => (string) $cities['cidades'], 'description' => $cities['urbanos'] . ' urbanos · ' . $cities['pj'] . ' empresas (PJ)', 'variant' => 'queue'],
        ] as $alertTile): ?>
            <?php require __DIR__ . '/../components/alert_tile.php'; ?>
        <?php endforeach; ?>
    </section>

    <section class="card">
        <div class="section-heading"><h2>Clientes por cidade — <?= $h($result['month_label']); ?></h2></div>
        <?php if ($cities['rows'] === []): ?>
            <p class="page-description">Nenhum cliente com nota concluída neste mês.</p>
        <?php else: ?>
            <div class="table-wrap dici-scroll">
                <table class="table dici-cities">
                    <thead><tr>
                        <th scope="col">Cidade</th><th scope="col">Código IBGE</th><th scope="col">Área</th><th scope="col">Serviço</th><th scope="col">Velocidade</th><th scope="col" class="dici-num">Clientes</th>
                    </tr></thead>
                    <tbody>
                    <?php foreach ($cities['rows'] as $r): ?>
                        <tr<?= $r['primeira_da_cidade'] ? ' class="dici-cities__first"' : ''; ?>>
                            <?php if ($r['primeira_da_cidade']): ?>
                                <th scope="row"><?= $h($r['cidade']); ?><br><small><?= $h($plural((int) $r['subtotal_cidade'], 'cliente', 'clientes')); ?></small></th>
                                <td><?= $h($r['cod_ibge']); ?></td>
                            <?php else: ?>
                                <td></td><td></td>
                            <?php endif; ?>
                            <td><?= $h($r['area']); ?></td>
                            <td><?= $h($r['servico']); ?></td>
                            <td><?= $h($report->formatSpeed((float) $r['velocidade'])); ?> Mbps</td>
                            <td class="dici-num"><?= (int) $r['clientes']; ?></td>
                        </tr>
                    <?php endforeach; ?>
                    </tbody>
                    <tfoot><tr><th scope="row" colspan="5">Total</th><td class="dici-num"><strong><?= (int) $cities['total']; ?></strong></td></tr></tfoot>
                </table>
            </div>
        <?php endif; ?>
    </section>

    <section class="card" id="dici-conferir">
        <div class="section-heading"><h2>Conferir antes de enviar</h2></div>
        <?php if ($pending === []): ?>
            <p class="page-description">Nada para conferir.</p>
        <?php endif; ?>
        <?php foreach (['fora' => 'Ficaram fora do arquivo', 'confira' => 'Estão no arquivo, mas confira'] as $groupKey => $groupTitle): ?>
            <?php $items = array_values(array_filter($pending, static fn (array $p): bool => $p['grupo'] === $groupKey)); ?>
            <?php if ($items === []) {
                continue;
            } ?>
            <h3><?= $h($groupTitle); ?> (<?= count($items); ?>)</h3>
            <div class="table-wrap">
                <table class="table">
                    <thead><tr><th scope="col">Cliente</th><th scope="col">O que está errado</th><th scope="col">O que fazer</th></tr></thead>
                    <tbody>
                    <?php foreach ($items as $p): ?>
                        <tr>
                            <td data-label="Cliente"><strong><?= $h($p['nome'] !== '' ? $p['nome'] : '(sem nome)'); ?></strong><br><small><?= $h(($p['login'] !== '' ? $p['login'] : 'sem login') . ' · nota ' . $p['numero']); ?></small></td>
                            <td data-label="O que está errado"><?= $h($p['problema']); ?></td>
                            <td data-label="O que fazer"><?= $h($p['acao']); ?></td>
                        </tr>
                    <?php endforeach; ?>
                    </tbody>
                </table>
            </div>
        <?php endforeach; ?>
    </section>

    <details class="card dici-how">
        <summary>Como este número é calculado</summary>
        <ul>
            <li>Cada nota fiscal (NFCom) concluída no mês, com chave e protocolo, conta como 1 acesso. Notas canceladas ou ainda em processamento não contam.</li>
            <li>O status atual do cliente (ativo ou desativado) não importa: vale quem gerou nota no mês.</li>
            <li>Fibra ou rádio e a velocidade vêm do plano do cliente no MkAuth. <?= (int) $c['fallback_valor'] > 0
                ? $h($plural((int) $c['fallback_valor'], 'cliente teve', 'clientes tiveram') . ' a velocidade deduzida pelo valor da nota, porque o plano está sem velocidade (rural: R$ 149,90 = 10 Mbps; R$ 99,90 = 2 Mbps).')
                : 'Neste mês nenhuma velocidade precisou ser deduzida pelo valor da nota.'; ?></li>
            <li>Pessoa física ou empresa vem do tamanho do CPF/CNPJ; urbano ou rural, do "Local DICI" do cadastro; a cidade, do código IBGE (nome oficial do IBGE).</li>
            <li>Clientes sem nota no mês não entram (por exemplo, cortesias e clientes de outra empresa).</li>
        </ul>
        <div class="table-wrap">
            <table class="table">
                <caption class="helper-text">Totais de controle</caption>
                <tbody>
                <tr><td>Notas concluídas válidas no mês</td><td class="dici-num" data-label="Notas concluídas válidas no mês"><?= (int) $c['notas_validas']; ?></td></tr>
                <tr><td>Acessos no arquivo</td><td class="dici-num" data-label="Acessos no arquivo"><?= (int) $c['acessos']; ?></td></tr>
                <tr><td>Notas sem cliente no cadastro</td><td class="dici-num" data-label="Notas sem cliente no cadastro"><?= (int) $c['notas_sem_cliente']; ?></td></tr>
                <tr><td>Clientes fora do arquivo por cadastro incompleto</td><td class="dici-num" data-label="Clientes fora do arquivo por cadastro incompleto"><?= (int) $c['excluidas_por_pendencia']; ?></td></tr>
                <tr><td>Velocidade deduzida pelo valor da nota</td><td class="dici-num" data-label="Velocidade deduzida pelo valor da nota"><?= (int) $c['fallback_valor']; ?></td></tr>
                <tr><td>Notas em processamento no MkAuth</td><td class="dici-num" data-label="Notas em processamento no MkAuth"><?= $processing; ?></td></tr>
                <tr><td>CNPJ emissor</td><td class="dici-num" data-label="CNPJ emissor"><?= $h(implode(', ', array_map(static fn ($k): string => $formatCnpj((string) $k), array_keys($c['cnpjs'])))); ?></td></tr>
                <tr><td>Conferência (válidas = arquivo + sem cliente + fora por cadastro)</td><td class="dici-num" data-label="Conferência (válidas = arquivo + sem cliente + fora por cadastro)"><?= $c['confere'] ? 'confere' : 'NÃO CONFERE'; ?></td></tr>
                </tbody>
            </table>
        </div>
    </details>
<?php endif; ?>
<?php
$content = (string) ob_get_clean();

require __DIR__ . '/../layouts/app.php';
