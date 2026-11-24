-- Mapa fase A (M-A3 simplificado, M-A6): histórico com estado anterior/desfazer, medição do técnico e pendência de campo.
-- Aditiva. DOWN em scripts/rollback_050_map_fase_a_historico_campo.sql.

CREATE TABLE IF NOT EXISTS map_history (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    provider_id BIGINT UNSIGNED NOT NULL,
    group_id CHAR(32) NOT NULL,
    seq SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    actor_key VARCHAR(80) NOT NULL,
    actor_label VARCHAR(120) NULL,
    action VARCHAR(60) NOT NULL,
    summary VARCHAR(255) NULL,
    entity_type VARCHAR(30) NOT NULL,
    entity_id BIGINT UNSIGNED NOT NULL,
    before_json LONGTEXT NULL,
    after_json LONGTEXT NULL,
    undo_of CHAR(32) NULL,
    undone_by CHAR(32) NULL,
    created_at DATETIME(3) NOT NULL,
    KEY map_history_group (group_id),
    KEY map_history_entity (provider_id, entity_type, entity_id, id),
    KEY map_history_actor (provider_id, actor_key, id),
    CONSTRAINT fk_map_history_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Medição do técnico: append-only. node_id/port_id sem FK de propósito: a medição sobrevive à remoção da caixa
-- (e volta a valer se a remoção for desfeita, porque o desfazer recria o mesmo id).
CREATE TABLE IF NOT EXISTS map_measurements (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    provider_id BIGINT UNSIGNED NOT NULL,
    node_id BIGINT UNSIGNED NOT NULL,
    port_id BIGINT UNSIGNED NULL,
    value_dbm DECIMAL(6,2) NOT NULL,
    measured_on DATE NOT NULL,
    wavelength_nm SMALLINT UNSIGNED NULL,
    note VARCHAR(500) NULL,
    actor_key VARCHAR(80) NOT NULL,
    actor_label VARCHAR(120) NULL,
    created_at DATETIME NOT NULL,
    KEY map_measurements_node (provider_id, node_id, measured_on),
    CONSTRAINT fk_map_measurements_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS map_field_issues (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    provider_id BIGINT UNSIGNED NOT NULL,
    node_id BIGINT UNSIGNED NULL,
    link_id BIGINT UNSIGNED NULL,
    kind VARCHAR(30) NOT NULL DEFAULT 'divergencia',
    description VARCHAR(1000) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'aberta',
    actor_key VARCHAR(80) NOT NULL,
    actor_label VARCHAR(120) NULL,
    reported_at DATETIME NOT NULL,
    resolved_by VARCHAR(80) NULL,
    resolved_at DATETIME NULL,
    resolution_note VARCHAR(500) NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    KEY map_field_issues_status (provider_id, status),
    KEY map_field_issues_node (provider_id, node_id),
    KEY map_field_issues_link (provider_id, link_id),
    CONSTRAINT fk_map_field_issues_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
