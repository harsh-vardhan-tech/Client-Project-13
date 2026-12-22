-- Definitive Database Schema for Ticket QR Code Generator Worker (ENG-139055)
-- Target Dialect: PostgreSQL 15+

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE staff_operators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_code VARCHAR(32) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  role VARCHAR(40) NOT NULL CHECK (role IN ('FLOOR_STAFF', 'SUPERVISOR', 'ADMIN')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_code VARCHAR(40) NOT NULL UNIQUE,
  event_code VARCHAR(40) NOT NULL,
  holder_name VARCHAR(120) NOT NULL,
  seat_zone VARCHAR(60) NOT NULL,
  qr_status VARCHAR(24) NOT NULL DEFAULT 'PENDING'
    CHECK (qr_status IN ('PENDING', 'GENERATED', 'FAILED', 'REVOKED')),
  qr_payload_hash CHAR(64),
  qr_asset_url TEXT,
  issued_by UUID NOT NULL REFERENCES staff_operators(id),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE qr_worker_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(80) NOT NULL UNIQUE,
  job_status VARCHAR(24) NOT NULL DEFAULT 'QUEUED'
    CHECK (job_status IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'RETRYING', 'DEAD_LETTER')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  last_error TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE qr_scan_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  gate_code VARCHAR(40) NOT NULL,
  scanned_by UUID REFERENCES staff_operators(id),
  outcome VARCHAR(24) NOT NULL CHECK (outcome IN ('VALID', 'EXPIRED', 'DUPLICATE', 'REVOKED')),
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE qr_dead_letter_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES qr_worker_jobs(id) ON DELETE CASCADE,
  failure_reason TEXT NOT NULL,
  payload_snapshot JSONB NOT NULL,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tickets_status ON tickets (qr_status);
CREATE INDEX idx_tickets_event_code ON tickets (event_code);
CREATE INDEX idx_qr_jobs_status_sched ON qr_worker_jobs (job_status, scheduled_at);
CREATE INDEX idx_qr_scan_ticket_time ON qr_scan_events (ticket_id, scanned_at DESC);
