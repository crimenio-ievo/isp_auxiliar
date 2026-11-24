-- Mapa fase A (M-A1, M-A2, M-A4): código/descrição de cabo, rotas, áreas hierárquicas, pontas soltas e revisão.
-- Aditiva. DOWN em scripts/rollback_049_map_fase_a_modelo.sql (pré-condições lá descritas).

CREATE TABLE IF NOT EXISTS map_routes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    provider_id BIGINT UNSIGNED NOT NULL,
    code VARCHAR(30) NOT NULL,
    name VARCHAR(120) NOT NULL,
    color VARCHAR(9) NOT NULL DEFAULT '#2563eb',
    description TEXT NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY map_routes_provider_code (provider_id, code),
    CONSTRAINT fk_map_routes_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS map_areas (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    provider_id BIGINT UNSIGNED NOT NULL,
    parent_area_id BIGINT UNSIGNED NULL,
    code VARCHAR(30) NULL,
    name VARCHAR(120) NOT NULL,
    geometry_json LONGTEXT NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY map_areas_provider_parent (provider_id, parent_area_id),
    CONSTRAINT fk_map_areas_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE,
    CONSTRAINT fk_map_areas_parent FOREIGN KEY (parent_area_id) REFERENCES map_areas(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE map_nodes
    ADD COLUMN area_id BIGINT UNSIGNED NULL AFTER parent_node_id,
    ADD COLUMN revision INT UNSIGNED NOT NULL DEFAULT 0 AFTER notes,
    ADD COLUMN code_key VARCHAR(60) AS (IF(node_type = 'splitter', NULL, code)) STORED,
    ADD KEY map_nodes_area (area_id),
    ADD UNIQUE KEY map_nodes_provider_type_code (provider_id, node_type, code_key),
    ADD CONSTRAINT fk_map_nodes_area FOREIGN KEY (area_id) REFERENCES map_areas(id) ON DELETE SET NULL;

ALTER TABLE map_links
    MODIFY from_node_id BIGINT UNSIGNED NULL,
    MODIFY to_node_id BIGINT UNSIGNED NULL,
    ADD COLUMN code VARCHAR(60) NULL AFTER medium,
    ADD COLUMN description TEXT NULL AFTER label,
    ADD COLUMN route_id BIGINT UNSIGNED NULL AFTER description,
    ADD COLUMN from_lat DECIMAL(10,7) NULL AFTER to_port_id,
    ADD COLUMN from_lng DECIMAL(10,7) NULL AFTER from_lat,
    ADD COLUMN to_lat DECIMAL(10,7) NULL AFTER from_lng,
    ADD COLUMN to_lng DECIMAL(10,7) NULL AFTER to_lat,
    ADD COLUMN revision INT UNSIGNED NOT NULL DEFAULT 0 AFTER path_json,
    ADD UNIQUE KEY map_links_provider_code (provider_id, code),
    ADD KEY map_links_route (route_id),
    ADD CONSTRAINT fk_map_links_route FOREIGN KEY (route_id) REFERENCES map_routes(id) ON DELETE SET NULL;

ALTER TABLE map_ports
    ADD COLUMN revision INT UNSIGNED NOT NULL DEFAULT 0 AFTER attrs_json;

CREATE TABLE IF NOT EXISTS map_code_sequences (
    provider_id BIGINT UNSIGNED NOT NULL,
    seq_key VARCHAR(30) NOT NULL,
    last_value INT UNSIGNED NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (provider_id, seq_key),
    CONSTRAINT fk_map_code_seq_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS map_link_reserves (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    provider_id BIGINT UNSIGNED NOT NULL,
    link_id BIGINT UNSIGNED NOT NULL,
    t DECIMAL(12,10) NULL,
    meters DECIMAL(10,2) NOT NULL,
    label VARCHAR(60) NULL,
    legacy_json TEXT NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY map_link_reserves_link (provider_id, link_id),
    CONSTRAINT fk_map_link_reserves_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE,
    CONSTRAINT fk_map_link_reserves_link FOREIGN KEY (link_id) REFERENCES map_links(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Parâmetros do mapa (decisão 6 do PLANO §12): só insere o que ainda não existe para cada provedor.
INSERT INTO provider_settings (provider_id, setting_key, setting_value, is_secret, updated_at)
SELECT p.id, s.k, s.v, 0, NOW() FROM providers p
JOIN (
    SELECT 'map.atten.1490_db_km' k, '0.35' v UNION ALL
    SELECT 'map.loss.fusion_db', '0.1' UNION ALL
    SELECT 'map.loss.connector_db', '0.5' UNION ALL
    SELECT 'map.cable.fusions', '2' UNION ALL
    SELECT 'map.dio.connectors', '2' UNION ALL
    SELECT 'map.onu.min_rx_dbm', '-27' UNION ALL
    SELECT 'map.obs.threshold_db', '3' UNION ALL
    SELECT 'map.splitter.balanced_db', '{"1x2":3.5,"1x4":7.0,"1x8":10.5,"1x16":14,"1x32":17.5,"1x64":21}' UNION ALL
    SELECT 'map.splitter.unbalanced_db', '{"1/99":[21.6,0.3],"2/98":[18.7,0.4],"5/95":[14.6,0.5],"10/90":[11,0.7],"15/85":[9.6,1.0],"20/80":[7.9,1.4],"25/75":[6.95,1.7],"30/70":[6.0,1.9],"35/65":[5.35,2.3],"40/60":[4.7,2.7],"45/55":[4.15,3.15],"50/50":[3.5,3.5]}' UNION ALL
    SELECT 'map.code.masks', '{"pop":"POP-{n:3}","tower":"TOR-{n:3}","cto":"CTO-{n:3}","ceo":"CEO-{n:3}","olt":"OLT-{n:2}","switch":"SW-{n:2}","router":"RT-{n:2}","radio":"RD-{n:2}","server":"SRV-{n:2}","other":"EQ-{n:2}","dio":"DIO-{n:2}","cable":"CB-{n:3}","ethernet":"ET-{n:3}","wireless":"RF-{n:3}","cordao":"CD-{n:3}","route":"R-{n:2}","area":"A-{n:2}"}'
) s
WHERE NOT EXISTS (SELECT 1 FROM provider_settings x WHERE x.provider_id = p.id AND x.setting_key = s.k);
