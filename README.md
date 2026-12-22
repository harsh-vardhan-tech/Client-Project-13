# Ticket QR Code Generator Worker (`ENG-139055`)

Architectural specification, definitive Database Schema (ERD), API Contracts, and interactive Spec Workbench for the **Ticket QR Code Generator Worker** (Capstone 1).

## Contents
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Entity-Relationship Diagram (ERD), worker lifecycle, and REST/Queue API contracts
- [docs/schema.sql](docs/schema.sql) — Normalized PostgreSQL DDL with constraints and indexes
- `public/` — Monochromatic corporate Workbench UI (zero frameworks, 100% accessible semantic HTML5 + Vanilla CSS/JS)
- `tests/worker.test.js` — Jest (`jsdom`) test suite covering Happy/Unhappy paths, XSS sanitization, and telemetry
- [PROMPTS.md](PROMPTS.md) — Prompt traceability log

## Local Verification
```bash
npm install
npm test
npm run lint
```

## Deployment
Configured for zero-build static hosting on Vercel via `vercel.json` (`outputDirectory: "public"`).
