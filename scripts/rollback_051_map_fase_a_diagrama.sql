-- Rollback manual da migration 051 (NAO executado automaticamente).
-- Antes: exportar as tabelas abaixo se houver dados que importem (layout, rascunhos e ligações fibra a fibra se perdem).
DROP TABLE IF EXISTS map_diagram_locks;
DROP TABLE IF EXISTS map_diagram_drafts;
DROP TABLE IF EXISTS map_diagrams;
DROP TABLE IF EXISTS map_fiber_connections;
DELETE FROM schema_migrations WHERE version = '051_map_fase_a_diagrama.sql' OR filename = '051_map_fase_a_diagrama.sql';
