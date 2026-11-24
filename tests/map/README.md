# Regressão do /mapa (fase A)

Só no servidor de teste (.89), no `main`:

```sh
bash tests/map/run_all.sh
```

- Por padrão tudo roda num **banco descartável** (`isp_auxiliar_mapa_sim`), criado pelo socket local como root com
  todas as migrations (`tests/map/scratch_db.php`) e removido no fim. Não cria usuário nem GRANT, e o banco do app
  não é tocado. Só `providers` e as `provider_settings` não secretas são copiados (sem imprimir nada).
- `MAP_TESTS_REAL_DB=1` faz as suítes PHP rodarem no banco do app, com o guard antigo (`guard_real_db.php`). Faça o
  dump antes. Nesse modo o seed e o teste de potência não rodam.
- Suítes PHP (`suite*.php`): chamam as rotas com sessão fictícia (gestor `zz_teste_manager`, técnico `zz_teste_tec`,
  segundo gestor `zz_teste_technician`). Gravam só fixtures `ZZ TESTE` e limpam tudo no fim (`safety.php`): nós,
  ligações, histórico, medições e pendências dessas sessões, e as sequências de código voltam ao estado anterior.
- `suite_fase_a.php` (backend da fase A), `suite_diagrama.php` (diagrama: trava, rascunho, salvar),
  `suite_client_rx.php` (média dos clientes; grava vínculo/telemetria fictícios e por isso **só roda no banco
  descartável**), mais as suítes anteriores (nós, portas, ligações, splitter/DIO, Tx).
- `power_fase_a.js`: roda `scripts/seed_mapa_demo.php` (rede do protótipo) e compara a potência prevista de
  `modules/isp_map/mapa/power.js` com a do próprio protótipo `docs/mapa_fase_a/prototipo/MapaV3.dc.html` (±1 dB).

Teste em navegador real (Chromium headless; banco descartável + seed + sessões fictícias, servidor `php -S`):

```sh
PLAYWRIGHT_PATH=/caminho/node_modules/playwright CAPTURAS_DIR=/tmp/capturas node tests/browser/mapa_fase_a.js
```

O front antigo (`isp-network-map.html`, `diagram.js`) e os testes jsdom/navegador dele foram removidos na fase A
(decisão 1 do PLANO §12: o /mapa novo substitui o antigo; o git é o rollback).
