/**
 * Forge SQL schema (MySQL-compatible / TiDB). All DDL is idempotent (IF NOT EXISTS) and versioned by name;
 * Forge's migrationRunner tracks applied versions per installation. Timestamps are epoch milliseconds (BIGINT)
 * so ordering and expiry checks never depend on server time zones.
 */
export const MIGRATIONS: { name: string; ddl: string }[] = [
  {
    name: 'v001_create_issue_latest',
    ddl: `CREATE TABLE IF NOT EXISTS issue_latest (
      issue_key VARCHAR(64) NOT NULL PRIMARY KEY,
      project_key VARCHAR(32) NOT NULL,
      summary VARCHAR(512) NOT NULL,
      score INT NOT NULL,
      verdict VARCHAR(24) NOT NULL,
      blockers INT NOT NULL,
      evidence_count INT NOT NULL,
      fix_versions TEXT NOT NULL,
      pillar_scores TEXT NOT NULL,
      assessed_at BIGINT NOT NULL,
      trigger_source VARCHAR(24) NOT NULL,
      stale TINYINT NOT NULL DEFAULT 0,
      is_demo TINYINT NOT NULL DEFAULT 0,
      payload LONGTEXT NOT NULL,
      INDEX idx_latest_project (project_key, score)
    )`,
  },
  {
    name: 'v002_create_assessment_history',
    ddl: `CREATE TABLE IF NOT EXISTS assessment_history (
      id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      issue_key VARCHAR(64) NOT NULL,
      score INT NOT NULL,
      verdict VARCHAR(24) NOT NULL,
      blockers INT NOT NULL,
      assessed_at BIGINT NOT NULL,
      trigger_source VARCHAR(24) NOT NULL,
      is_demo TINYINT NOT NULL DEFAULT 0,
      INDEX idx_history_issue (issue_key, assessed_at)
    )`,
  },
  {
    name: 'v003_create_assessment_refs',
    ddl: `CREATE TABLE IF NOT EXISTS assessment_refs (
      issue_key VARCHAR(64) NOT NULL,
      page_id VARCHAR(64) NOT NULL,
      PRIMARY KEY (issue_key, page_id),
      INDEX idx_refs_page (page_id)
    )`,
  },
  {
    name: 'v004_create_freeze_windows',
    ddl: `CREATE TABLE IF NOT EXISTS freeze_windows (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      name VARCHAR(200) NOT NULL,
      starts_at BIGINT NOT NULL,
      ends_at BIGINT NOT NULL,
      enforcement VARCHAR(8) NOT NULL,
      reason TEXT NOT NULL,
      project_keys TEXT NOT NULL,
      services TEXT NOT NULL,
      created_by VARCHAR(128) NOT NULL,
      created_at BIGINT NOT NULL,
      is_demo TINYINT NOT NULL DEFAULT 0
    )`,
  },
  {
    name: 'v005_create_adr_rules',
    ddl: `CREATE TABLE IF NOT EXISTS adr_rules (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      name VARCHAR(200) NOT NULL,
      description TEXT NOT NULL,
      protects TEXT NOT NULL,
      conflicts_with TEXT NOT NULL,
      severity VARCHAR(12) NOT NULL,
      enabled TINYINT NOT NULL DEFAULT 1,
      source VARCHAR(12) NOT NULL,
      created_at BIGINT NOT NULL,
      is_demo TINYINT NOT NULL DEFAULT 0
    )`,
  },
  {
    name: 'v006_create_adr_registry',
    ddl: `CREATE TABLE IF NOT EXISTS adr_registry (
      page_id VARCHAR(64) NOT NULL PRIMARY KEY,
      title VARCHAR(512) NOT NULL,
      url VARCHAR(1024) NOT NULL,
      space_key VARCHAR(64),
      status VARCHAR(24) NOT NULL,
      kind VARCHAR(16) NOT NULL,
      constraint_count INT NOT NULL,
      constraints_json LONGTEXT NOT NULL,
      indexed_at BIGINT NOT NULL,
      is_demo TINYINT NOT NULL DEFAULT 0
    )`,
  },
  {
    name: 'v007_create_waivers',
    ddl: `CREATE TABLE IF NOT EXISTS waivers (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      issue_key VARCHAR(64) NOT NULL,
      status VARCHAR(12) NOT NULL,
      requested_by_type VARCHAR(8) NOT NULL,
      requester_account_id VARCHAR(128) NOT NULL,
      requester_agent VARCHAR(64),
      approver_account_id VARCHAR(128),
      approver_name VARCHAR(200),
      self_approved TINYINT NOT NULL DEFAULT 0,
      justification TEXT NOT NULL,
      waived_evidence TEXT NOT NULL,
      issue_snapshot_hash CHAR(64) NOT NULL,
      integrity_hash CHAR(64) NOT NULL,
      prev_chain_hash CHAR(64) NOT NULL,
      chain_hash CHAR(64) NOT NULL,
      created_at BIGINT NOT NULL,
      decided_at BIGINT,
      expires_at BIGINT NOT NULL,
      is_demo TINYINT NOT NULL DEFAULT 0,
      INDEX idx_waivers_issue (issue_key, created_at)
    )`,
  },
  {
    name: 'v008_create_waiver_ledger',
    ddl: `CREATE TABLE IF NOT EXISTS waiver_ledger (
      seq BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      id VARCHAR(80) NOT NULL,
      waiver_id VARCHAR(64) NOT NULL,
      status VARCHAR(12) NOT NULL,
      actor VARCHAR(160) NOT NULL,
      integrity_hash CHAR(64) NOT NULL,
      prev_chain_hash CHAR(64) NOT NULL,
      chain_hash CHAR(64) NOT NULL,
      created_at BIGINT NOT NULL
    )`,
  },
  {
    name: 'v009_create_mcp_audit',
    ddl: `CREATE TABLE IF NOT EXISTS mcp_audit (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      tool VARCHAR(64) NOT NULL,
      agent_name VARCHAR(64) NOT NULL,
      account_id VARCHAR(128) NOT NULL,
      issue_key VARCHAR(64),
      scope VARCHAR(256),
      decision VARCHAR(8) NOT NULL,
      score INT,
      latency_ms INT NOT NULL,
      summary TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      is_demo TINYINT NOT NULL DEFAULT 0,
      INDEX idx_audit_created (created_at),
      INDEX idx_audit_issue (issue_key, created_at)
    )`,
  },
  {
    name: 'v010_create_settings',
    ddl: `CREATE TABLE IF NOT EXISTS app_settings (
      k VARCHAR(128) NOT NULL PRIMARY KEY,
      v LONGTEXT NOT NULL,
      updated_at BIGINT NOT NULL
    )`,
  },
  {
    name: 'v011_create_demo_artifacts',
    ddl: `CREATE TABLE IF NOT EXISTS demo_artifacts (
      id VARCHAR(96) NOT NULL PRIMARY KEY,
      product VARCHAR(24) NOT NULL,
      ref VARCHAR(128) NOT NULL,
      label VARCHAR(512) NOT NULL,
      url VARCHAR(1024),
      created_at BIGINT NOT NULL
    )`,
  },
  {
    name: 'v012_create_briefs',
    ddl: `CREATE TABLE IF NOT EXISTS briefs (
      issue_key VARCHAR(64) NOT NULL PRIMARY KEY,
      page_id VARCHAR(64) NOT NULL,
      url VARCHAR(1024) NOT NULL,
      version INT NOT NULL,
      updated_at BIGINT NOT NULL
    )`,
  },
];
