-- Rollback manual da migration 050 (NAO executado automaticamente).
-- Antes: exportar map_history, map_measurements e map_field_issues (histórico, medições e pendências se perdem).
DROP TABLE IF EXISTS map_field_issues;
DROP TABLE IF EXISTS map_measurements;
DROP TABLE IF EXISTS map_history;
DELETE FROM schema_migrations WHERE version = '050_map_fase_a_historico_campo.sql' OR filename = '050_map_fase_a_historico_campo.sql';
