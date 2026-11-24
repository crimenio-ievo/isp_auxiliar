-- Rollback manual da migration 049 (NAO executado automaticamente). Rodar DEPOIS dos rollbacks 051 e 050.
-- Pré-condições (conferir antes; o DOWN falha se não forem atendidas):
--   1) nenhum cabo com ponta solta:  SELECT id, code FROM map_links WHERE from_node_id IS NULL OR to_node_id IS NULL;
--      (ligar a ponta a uma caixa ou excluir o cabo antes; o NOT NULL original não aceita NULL)
--   2) códigos/descrições/rotas/áreas novos se perdem: exportar map_routes, map_areas e as colunas novas se importarem.
-- Reservas: volta o formato antigo em path_json.reservas a partir de map_link_reserves (legacy_json quando existir;
-- sem ele, só local + metros, sem posição: "reserva antiga, vale no total").
UPDATE map_links l
   SET l.path_json = JSON_SET(COALESCE(l.path_json, JSON_OBJECT('pontos', JSON_ARRAY())), '$.reservas',
       (SELECT JSON_ARRAYAGG(COALESCE(JSON_EXTRACT(r.legacy_json, '$'), JSON_OBJECT('local', COALESCE(r.label, ''), 'm', r.meters)))
          FROM map_link_reserves r WHERE r.link_id = l.id))
 WHERE EXISTS (SELECT 1 FROM map_link_reserves r2 WHERE r2.link_id = l.id);
DROP TABLE IF EXISTS map_link_reserves;
DROP TABLE IF EXISTS map_code_sequences;
ALTER TABLE map_ports DROP COLUMN revision;
ALTER TABLE map_links
    DROP FOREIGN KEY fk_map_links_route,
    DROP KEY map_links_route,
    DROP KEY map_links_provider_code,
    DROP COLUMN revision, DROP COLUMN to_lng, DROP COLUMN to_lat, DROP COLUMN from_lng, DROP COLUMN from_lat,
    DROP COLUMN route_id, DROP COLUMN description, DROP COLUMN code,
    MODIFY from_node_id BIGINT UNSIGNED NOT NULL,
    MODIFY to_node_id BIGINT UNSIGNED NOT NULL;
ALTER TABLE map_nodes
    DROP FOREIGN KEY fk_map_nodes_area,
    DROP KEY map_nodes_provider_type_code,
    DROP KEY map_nodes_area,
    DROP COLUMN code_key, DROP COLUMN revision, DROP COLUMN area_id;
DROP TABLE IF EXISTS map_areas;
DROP TABLE IF EXISTS map_routes;
DELETE FROM provider_settings WHERE setting_key IN ('map.atten.1490_db_km','map.loss.fusion_db','map.loss.connector_db','map.cable.fusions','map.dio.connectors','map.onu.min_rx_dbm','map.obs.threshold_db','map.splitter.balanced_db','map.splitter.unbalanced_db','map.code.masks');
DELETE FROM schema_migrations WHERE version = '049_map_fase_a_modelo.sql' OR filename = '049_map_fase_a_modelo.sql';
