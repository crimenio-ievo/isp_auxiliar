#!/usr/bin/env bash
set -u
set -o pipefail
cd "$(dirname "$0")/../.." || exit 1
if [[ ! -d tests/map/node_modules/jsdom ]]; then
  echo 'Instale as dependências: cd tests/map && npm ci'
  exit 1
fi
# Fase A: por padrão as suítes PHP rodam num schema descartável (isp_auxiliar_mapa_sim, criado como root pelo
# socket local, sem usuário nem GRANT novos) e o banco do app não é tocado. MAP_TESTS_REAL_DB=1 volta ao antigo.
if [[ "${MAP_TESTS_REAL_DB:-0}" == "1" ]]; then
  php tests/map/guard_real_db.php || exit $?
else
  php tests/map/scratch_db.php down >/dev/null 2>&1
  php tests/map/scratch_db.php up || exit 1
  trap 'php tests/map/scratch_db.php down >/dev/null 2>&1' EXIT
  export DB_HOST=localhost DB_DATABASE=isp_auxiliar_mapa_sim DB_USERNAME=root DB_PASSWORD=
fi
passed=0
failed=0
run() {
  local output status
  echo "=== $* ==="
  output=$("$@" 2>&1)
  status=$?
  printf '%s\n' "$output"
  # Os harnesses antigos imprimiam falhas mas sempre retornavam zero.
  if (( status != 0 )) || printf '%s\n' "$output" | grep -Eq '\[FALHA\]|HOUVE FALHAS|falhas: [1-9]'; then
    ((failed+=1))
  elif printf '%s\n' "$output" | grep -E 'erros( console)?:' | grep -qvE 'erros( console)?: nenhum'; then
    ((failed+=1))
  else
    ((passed+=1))
  fi
}
for suite in tests/map/suite*.php; do run php "$suite"; done
if [[ "${MAP_TESTS_REAL_DB:-0}" != "1" ]]; then
  # A5: potência prevista sobre a rede de demonstração × protótipo (só no banco descartável: o seed apaga o mapa)
  run php scripts/seed_mapa_demo.php --apagar-mapa-atual
  run node tests/map/power_fase_a.js
fi
html=modules/isp_map/isp-network-map.html
for mode in empty one session forbidden; do run node tests/map/js/run.js "$html" "$mode"; done
for suite in coords flow life links name passive site tracado rota importar reserva; do run node "tests/map/js/$suite.js" "$html"; done
for suite in b c dd e f diagram; do run node "tests/map/$suite.js"; done
echo "RESUMO: $passed passaram; $failed falharam."
(( failed == 0 ))
