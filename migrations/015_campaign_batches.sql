CREATE TABLE IF NOT EXISTS campaign_batches (
  account_id BIGINT UNSIGNED NOT NULL,
  batch_id CHAR(64) NOT NULL,
  project_id VARCHAR(191) NOT NULL,
  input_json JSON NOT NULL,
  PRIMARY KEY (account_id, batch_id),
  KEY campaign_batches_project (account_id, project_id),
  CONSTRAINT fk_campaign_batches_account FOREIGN KEY (account_id) REFERENCES creator_accounts (account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS campaign_batch_items (
  account_id BIGINT UNSIGNED NOT NULL,
  batch_id CHAR(64) NOT NULL,
  format VARCHAR(32) NOT NULL,
  state ENUM('pending','rendering','failed','ready') NOT NULL DEFAULT 'pending',
  lease_id CHAR(36) NULL,
  leased_at DATETIME(3) NULL,
  error_code VARCHAR(64) NULL,
  approved_revision INT UNSIGNED NULL,
  render_json JSON NULL,
  replace_revision INT UNSIGNED NULL,
  PRIMARY KEY (account_id, batch_id, format),
  CONSTRAINT fk_campaign_batch_items_batch FOREIGN KEY (account_id, batch_id)
    REFERENCES campaign_batches (account_id, batch_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
