<?php
// Os harnesses históricos limpam por prefixo: não tocar em fixtures preexistentes.
if ((int) $pdo->query("SELECT COUNT(*) FROM map_nodes WHERE name LIKE 'ZZ TESTE%'")->fetchColumn() !== 0) {
    fwrite(STDERR, "Há nós ZZ TESTE preexistentes. Execução cancelada sem limpeza.\n");
    exit(1);
}
$auditStart = (int) $pdo->query('SELECT COALESCE(MAX(id), 0) FROM audit_logs')->fetchColumn();
// Fase A: sequências de código voltam ao que eram (fixtures não deixam buraco na numeração real) e o histórico
// das sessões fictícias sai junto com a auditoria delas.
$hasSeq = (bool) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'map_code_sequences'")->fetchColumn();
$seqStart = $hasSeq ? $pdo->query('SELECT provider_id, seq_key, last_value, updated_at FROM map_code_sequences')->fetchAll(PDO::FETCH_ASSOC) : [];
register_shutdown_function(static function () use ($pdo, $auditStart, $hasSeq, $seqStart): void {
    if ($hasSeq) {
        $pdo->exec('DELETE FROM map_code_sequences');
        $ins = $pdo->prepare('INSERT INTO map_code_sequences (provider_id, seq_key, last_value, updated_at) VALUES (?, ?, ?, ?)');
        foreach ($seqStart as $r) {
            $ins->execute([$r['provider_id'], $r['seq_key'], $r['last_value'], $r['updated_at']]);
        }
        $pdo->exec("DELETE FROM map_history WHERE actor_key IN ('zz_teste_manager', 'zz_teste_technician', 'zz_teste_tec', 'script:folga_padrao')");
        $pdo->exec("DELETE FROM map_measurements WHERE actor_key IN ('zz_teste_manager', 'zz_teste_technician', 'zz_teste_tec', 'script:folga_padrao')");
        $pdo->exec("DELETE FROM map_field_issues WHERE actor_key IN ('zz_teste_manager', 'zz_teste_technician', 'zz_teste_tec', 'script:folga_padrao')");
    }
    // Inclui a trilha gerada por estas sessões fictícias, preservando logs anteriores.
    $stmt = $pdo->prepare("DELETE FROM audit_logs WHERE id > ? AND actor_login IN ('zz_teste_manager', 'zz_teste_technician', 'zz_teste_tec') AND action LIKE 'map.%'");
    $stmt->execute([$auditStart]);
    $remaining = (int) $pdo->query("SELECT COUNT(*) FROM map_nodes WHERE name LIKE 'ZZ TESTE%'")->fetchColumn();
    echo "Fixtures ZZ TESTE restantes: $remaining\n";
    if ($remaining !== 0) {
        fwrite(STDERR, "[FALHA] limpeza incompleta\n");
        exit(1);
    }
});
