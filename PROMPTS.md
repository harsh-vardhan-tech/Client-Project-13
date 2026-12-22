# Prompt Traceability Log (`ENG-139055`)

**Project:** Ticket QR Code Generator Worker — Database Schema (ERD) & API Contracts  
**Owner:** Harsh Vardhan (`PDIT-INT-1260`)  
**Workflow:** AI-Assisted TDD (Vibe Coding)

---

## Step 1: Test-Driven Development (Tests First)

### Prompt 1 — Define Acceptance & NFR Test Suite
> "Review Ticket ENG-139055 (Ticket QR Code Generator Worker). Before writing the implementation, create a Jest (`jsdom`) test suite in `tests/worker.test.js` that verifies:
> 1. Happy path: browsing database entities/API contracts, logging a new validated API/ticket spec entry, and filtering by entity or endpoint method.
> 2. Unhappy path: displaying `'No data found'` when search/filter yields zero results, displaying a `role='status'` loading indicator during Slow 3G async sync, handling simulated offline state cleanly without losing local specs, and blocking malformed inputs while highlighting offending fields in red (`aria-invalid='true'`, `.input-invalid`, `role='alert'`).
> 3. Security & Telemetry: sanitizing XSS payloads (`<script>`, `onerror=`, `javascript:`) before storing in state, and logging `[Analytics] User interacted with Ticket QR Code Generator Worker` on primary actions."

---

## Step 2: Architectural Planning (ERD, SQL Schema & API Contracts)

### Prompt 2 — Draft Definitive Database Schema (ERD) & API Contracts
> "Draft the PostgreSQL DDL (`docs/schema.sql`) and architecture blueprint (`docs/ARCHITECTURE.md`) for the Ticket QR Code Generator Worker. Include `staff_operators`, `tickets`, `qr_worker_jobs`, `qr_scan_events`, and `qr_dead_letter_queue` with explicit primary/foreign keys, idempotency keys, retry counts, and REST + Worker Queue API contracts."

---

## Step 3: Monochromatic Workbench UI & Accessibility

### Prompt 3 — Semantic HTML5, Monochrome Corporate CSS & Vanilla JS
> "Build `public/index.html`, `public/styles.css`, and `public/app.js` using pure semantic HTML5, vanilla CSS, and vanilla JS so floor staff and engineers can inspect the ERD, API contracts, and validate worker job specs. Use a strict monochromatic grayscale palette with `16px`/`32px` spacing steps (red reserved exclusively for invalid form inputs), target 100% Lighthouse accessibility, and ensure zero `innerHTML` usage on user input."

---

## Step 4: Linting & Deployment Verification

### Prompt 4 — ESLint Zero-Warning Audit & Vercel Static Config
> "Configure `.eslintrc.json` enforcing zero unused variables and strict equality, verify zero lint warnings, and configure `vercel.json` (`framework: null`, `outputDirectory: 'public'`) for clean static deployment."
