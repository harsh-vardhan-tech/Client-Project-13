# Ticket QR Code Generator Worker — Architecture & API Contracts (`ENG-139055`)

## 1. Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    STAFF_OPERATORS ||--o{ TICKETS : issues
    STAFF_OPERATORS ||--o{ QR_SCAN_EVENTS : verifies
    TICKETS ||--o{ QR_WORKER_JOBS : enqueues
    TICKETS ||--o{ QR_SCAN_EVENTS : records
    QR_WORKER_JOBS ||--o| QR_DEAD_LETTER_QUEUE : escalates

    STAFF_OPERATORS {
        uuid id PK
        varchar employee_code UK
        varchar full_name
        varchar role
        boolean is_active
        timestamptz created_at
    }

    TICKETS {
        uuid id PK
        varchar ticket_code UK
        varchar event_code
        varchar holder_name
        varchar seat_zone
        varchar qr_status
        char qr_payload_hash
        text qr_asset_url
        uuid issued_by FK
        timestamptz expires_at
    }

    QR_WORKER_JOBS {
        uuid id PK
        uuid ticket_id FK
        varchar idempotency_key UK
        varchar job_status
        int attempt_count
        int max_attempts
        text last_error
        timestamptz scheduled_at
        timestamptz completed_at
    }

    QR_SCAN_EVENTS {
        uuid id PK
        uuid ticket_id FK
        varchar gate_code
        uuid scanned_by FK
        varchar outcome
        timestamptz scanned_at
    }

    QR_DEAD_LETTER_QUEUE {
        uuid id PK
        uuid job_id FK
        text failure_reason
        jsonb payload_snapshot
        boolean resolved
        timestamptz created_at
    }
```

---

## 2. REST & Worker Queue API Contracts

| Endpoint | Method | Purpose | Request Payload | Success Response | Error Codes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/api/v1/tickets` | `POST` | Issue ticket & enqueue QR worker job | `{ eventCode, holderName, seatZone, issuedBy }` | `201 Created` `{ ticketId, ticketCode, jobId, qrStatus: "PENDING" }` | `400`, `401`, `409` |
| `/api/v1/qr-jobs` | `GET` | List QR worker jobs with status filter | Query: `?status=QUEUED&limit=20` | `200 OK` `{ items: [...], nextCursor }` | `400`, `503` |
| `/api/v1/qr-jobs/:jobId` | `GET` | Poll single worker job & QR asset URL | Path param: `jobId` | `200 OK` `{ jobId, jobStatus, attemptCount, qrAssetUrl }` | `404` |
| `/api/v1/qr-jobs/:jobId/retry` | `POST` | Re-enqueue failed/dead-letter QR job | `{ reason }` | `202 Accepted` `{ jobId, jobStatus: "QUEUED" }` | `404`, `409` |
| `/api/v1/tickets/verify` | `POST` | Validate scanned QR payload at gate | `{ ticketCode, payloadHash, gateCode }` | `200 OK` `{ outcome: "VALID", holderName, seatZone }` | `400`, `410` |

---

## 3. Worker Reliability Guarantees
1. **Idempotency:** Every `qr_worker_jobs` record enforces a unique `idempotency_key` so spotty 3G retries never create duplicate QR jobs.
2. **Exponential Backoff & Dead Letter:** Failed jobs retry up to `max_attempts` (`5`) before moving to `qr_dead_letter_queue` for supervisor recovery.
3. **Signed Payloads:** `qr_payload_hash` stores a SHA-256 HMAC digest (`ticket_code + event_code + expires_at`) so paper/offline verification rejects tampered tickets.
