-- Mapa fase A (M-A5 parcial, M-A7, M-A8): ligações fibra a fibra na caixa, layout publicado, rascunho por usuário e trava.
-- Aditiva. DOWN em scripts/rollback_051_map_fase_a_diagrama.sql.

CREATE TABLE IF NOT EXISTS map_fiber_connections (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    provider_id BIGINT UNSIGNED NOT NULL,
    box_node_id BIGINT UNSIGNED NOT NULL,
    a_link_id BIGINT UNSIGNED NULL,
    a_fiber SMALLINT UNSIGNED NULL,
    a_port_id BIGINT UNSIGNED NULL,
    b_link_id BIGINT UNSIGNED NULL,
    b_fiber SMALLINT UNSIGNED NULL,
    b_port_id BIGINT UNSIGNED NULL,
    splice VARCHAR(20) NOT NULL DEFAULT 'fusao',
    loss_db DECIMAL(5,2) NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY map_fiber_conn_box (provider_id, box_node_id),
    KEY map_fiber_conn_a_link (a_link_id),
    KEY map_fiber_conn_b_link (b_link_id),
    CONSTRAINT fk_map_fiber_conn_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE,
    CONSTRAINT fk_map_fiber_conn_a_link FOREIGN KEY (a_link_id) REFERENCES map_links(id) ON DELETE CASCADE,
    CONSTRAINT fk_map_fiber_conn_b_link FOREIGN KEY (b_link_id) REFERENCES map_links(id) ON DELETE CASCADE,
    CONSTRAINT fk_map_fiber_conn_a_port FOREIGN KEY (a_port_id) REFERENCES map_ports(id) ON DELETE CASCADE,
    CONSTRAINT fk_map_fiber_conn_b_port FOREIGN KEY (b_port_id) REFERENCES map_ports(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS map_diagrams (
    provider_id BIGINT UNSIGNED NOT NULL,
    box_node_id BIGINT UNSIGNED NOT NULL,
    layout_json LONGTEXT NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    updated_by VARCHAR(80) NULL,
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (provider_id, box_node_id),
    CONSTRAINT fk_map_diagrams_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS map_diagram_drafts (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    provider_id BIGINT UNSIGNED NOT NULL,
    box_node_id BIGINT UNSIGNED NOT NULL,
    actor_key VARCHAR(80) NOT NULL,
    base_revision INT UNSIGNED NOT NULL DEFAULT 0,
    payload_json LONGTEXT NOT NULL,
    saved_at DATETIME NOT NULL,
    UNIQUE KEY map_diagram_drafts_owner (provider_id, box_node_id, actor_key),
    KEY map_diagram_drafts_saved (saved_at),
    CONSTRAINT fk_map_diagram_drafts_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS map_diagram_locks (
    provider_id BIGINT UNSIGNED NOT NULL,
    box_node_id BIGINT UNSIGNED NOT NULL,
    actor_key VARCHAR(80) NOT NULL,
    actor_label VARCHAR(120) NULL,
    token_hash CHAR(64) NOT NULL,
    acquired_at DATETIME NOT NULL,
    expires_at DATETIME NOT NULL,
    PRIMARY KEY (provider_id, box_node_id),
    CONSTRAINT fk_map_diagram_locks_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
