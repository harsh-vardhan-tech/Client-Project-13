(function () {
  "use strict";

  const STORAGE_KEY = "ticket_qr_worker_specs_v1";
  const ANALYTICS_PREFIX =
    "[Analytics] User interacted with Ticket QR Code Generator Worker";

  const DEFAULT_SPECS = [
    {
      id: "spec-tbl-operators",
      resourceType: "Database Table",
      name: "staff_operators",
      methodOrKey: "id (UUID PK)",
      summary: "Authenticated floor staff and supervisors issuing or scanning tickets.",
      payloadSchema:
        "id UUID PK, employee_code VARCHAR(32) UK, full_name VARCHAR(120), role ENUM, is_active BOOL"
    },
    {
      id: "spec-tbl-tickets",
      resourceType: "Database Table",
      name: "tickets",
      methodOrKey: "id (UUID PK)",
      summary: "Core issued ticket records with signed QR payload hash and lifecycle state.",
      payloadSchema:
        "id UUID PK, ticket_code UK, event_code, holder_name, seat_zone, qr_status, qr_payload_hash, issued_by FK"
    },
    {
      id: "spec-tbl-jobs",
      resourceType: "Database Table",
      name: "qr_worker_jobs",
      methodOrKey: "id (UUID PK)",
      summary: "Asynchronous worker queue tasks with idempotency key and retry counters.",
      payloadSchema:
        "id UUID PK, ticket_id FK, idempotency_key UK, job_status ENUM, attempt_count INT, max_attempts INT"
    },
    {
      id: "spec-tbl-scans",
      resourceType: "Database Table",
      name: "qr_scan_events",
      methodOrKey: "id (UUID PK)",
      summary: "Gate verification audit log recording valid, duplicate, or revoked scans.",
      payloadSchema:
        "id UUID PK, ticket_id FK, gate_code VARCHAR(40), scanned_by FK, outcome ENUM, scanned_at TIMESTAMPTZ"
    },
    {
      id: "spec-tbl-dlq",
      resourceType: "Database Table",
      name: "qr_dead_letter_queue",
      methodOrKey: "id (UUID PK)",
      summary: "Escalation table capturing jobs that exhausted max retry attempts.",
      payloadSchema:
        "id UUID PK, job_id FK, failure_reason TEXT, payload_snapshot JSONB, resolved BOOL"
    },
    {
      id: "spec-api-issue",
      resourceType: "API Contract",
      name: "/api/v1/tickets",
      methodOrKey: "POST",
      summary: "Issue a ticket and enqueue an idempotent QR generation worker job.",
      payloadSchema:
        "Req: { eventCode, holderName, seatZone, issuedBy } -> 201 { ticketId, ticketCode, jobId, qrStatus }"
    },
    {
      id: "spec-api-jobs",
      resourceType: "API Contract",
      name: "/api/v1/qr-jobs",
      methodOrKey: "GET",
      summary: "Fetch queued, retrying, or completed QR worker jobs with cursor pagination.",
      payloadSchema:
        "Query: ?status=QUEUED&limit=20 -> 200 { items: Job[], nextCursor: string | null }"
    },
    {
      id: "spec-api-job-detail",
      resourceType: "API Contract",
      name: "/api/v1/qr-jobs/:jobId",
      methodOrKey: "GET",
      summary: "Poll single worker job execution state and retrieve generated QR asset URI.",
      payloadSchema:
        "Param: jobId -> 200 { jobId, jobStatus, attemptCount, qrAssetUrl } | 404 Not Found"
    },
    {
      id: "spec-api-retry",
      resourceType: "API Contract",
      name: "/api/v1/qr-jobs/:jobId/retry",
      methodOrKey: "POST",
      summary: "Re-enqueue a failed or dead-lettered QR job for worker processing.",
      payloadSchema:
        "Req: { reason } -> 202 Accepted { jobId, jobStatus: 'QUEUED' } | 409 Conflict"
    },
    {
      id: "spec-api-verify",
      resourceType: "API Contract",
      name: "/api/v1/tickets/verify",
      methodOrKey: "POST",
      summary: "Verify scanned ticket QR hash at venue gate and log scan outcome.",
      payloadSchema:
        "Req: { ticketCode, payloadHash, gateCode } -> 200 { outcome: 'VALID', holderName, seatZone }"
    },
    {
      id: "spec-rule-idempotency",
      resourceType: "Worker Rule",
      name: "Idempotent Job Enqueueing",
      methodOrKey: "UNIQUE KEY",
      summary: "Reject duplicate retries from spotty 3G clients using idempotency_key.",
      payloadSchema:
        "idempotency_key = sha256(ticket_id + ':' + operation_window); max_attempts = 5"
    },
    {
      id: "spec-rule-hmac",
      resourceType: "Worker Rule",
      name: "Signed QR Payload Integrity",
      methodOrKey: "SHA-256",
      summary: "Prevent tampered or forged QR codes via server-signed payload digest.",
      payloadSchema:
        "qr_payload_hash = hmac_sha256(ticket_code + '|' + event_code + '|' + expires_at)"
    }
  ];

  function sanitizeInput(rawValue) {
    if (typeof rawValue !== "string") {
      return "";
    }

    return rawValue
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/(javascript|vbscript|data:text\/html)\s*:/gi, "")
      .replace(/on\w+\s*=/gi, "")
      .replace(/[<>]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function validateSpecInput(fields) {
    const errors = {};
    const resourceType = sanitizeInput(fields.resourceType);
    const name = sanitizeInput(fields.name);
    const methodOrKey = sanitizeInput(fields.methodOrKey);
    const summary = sanitizeInput(fields.summary);
    const payloadSchema = sanitizeInput(fields.payloadSchema);

    if (!resourceType) {
      errors.resourceType = "Select an artifact type.";
    }
    if (!name || name.length < 2) {
      errors.name = "Enter a table name or endpoint path (at least 2 characters).";
    }
    if (!methodOrKey) {
      errors.methodOrKey = "Enter an HTTP method (e.g. POST) or primary key.";
    }
    if (!summary || summary.length < 4) {
      errors.summary = "Enter a brief contract summary.";
    }
    if (!payloadSchema || payloadSchema.length < 3) {
      errors.payloadSchema = "Provide column definitions or payload schema.";
    }

    return {
      isValid: Object.keys(errors).length === 0,
      errors
    };
  }

  function logAnalytics(action) {
    console.log(`${ANALYTICS_PREFIX}: ${action}`);
  }

  function cloneDefaults() {
    return DEFAULT_SPECS.map((item) => ({ ...item }));
  }

  function loadStoredSpecs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return cloneDefaults();
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return cloneDefaults();
      }
      return parsed;
    } catch (_error) {
      return cloneDefaults();
    }
  }

  function saveStoredSpecs(items) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (_error) {
      // Ignore storage quota errors in restricted browser contexts
    }
  }

  function wait(ms) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  function createWorkerPortalApp(options = {}) {
    const baseDelayMs = typeof options.syncDelayMs === "number" ? options.syncDelayMs : 220;
    const pendingTasks = new Set();

    const loadingEl = document.getElementById("loading-indicator");
    const connectionNoticeEl = document.getElementById("connection-notice");
    const connectionNoticeTextEl = document.getElementById("connection-notice-text");
    const retrySyncBtn = document.getElementById("retry-sync-btn");
    const slow3gToggle = document.getElementById("simulate-slow-3g");
    const offlineToggle = document.getElementById("simulate-offline");

    const metricTotalEl = document.getElementById("metric-total");
    const metricTablesEl = document.getElementById("metric-tables");
    const metricApisEl = document.getElementById("metric-apis");
    const metricRulesEl = document.getElementById("metric-rules");

    const formEl = document.getElementById("spec-form");
    const submitBtn = document.getElementById("submit-spec-btn");
    const errorSummaryEl = document.getElementById("form-error-summary");

    const typeInput = document.getElementById("spec-type");
    const nameInput = document.getElementById("spec-name");
    const keyInput = document.getElementById("spec-key");
    const summaryInput = document.getElementById("spec-summary");
    const schemaInput = document.getElementById("spec-schema");

    const searchInput = document.getElementById("search-specs");
    const filterType = document.getElementById("filter-type");
    const clearFiltersBtn = document.getElementById("clear-filters-btn");
    const resetSpecsBtn = document.getElementById("reset-specs-btn");
    const emptyStateEl = document.getElementById("empty-state");
    const listEl = document.getElementById("spec-list");

    const fieldMap = {
      resourceType: {
        input: typeInput,
        errorEl: document.getElementById("error-spec-type")
      },
      name: {
        input: nameInput,
        errorEl: document.getElementById("error-spec-name")
      },
      methodOrKey: {
        input: keyInput,
        errorEl: document.getElementById("error-spec-key")
      },
      summary: {
        input: summaryInput,
        errorEl: document.getElementById("error-spec-summary")
      },
      payloadSchema: {
        input: schemaInput,
        errorEl: document.getElementById("error-spec-schema")
      }
    };

    const state = {
      specs: [],
      search: "",
      typeFilter: "All",
      activeOps: 0,
      pendingSync: false
    };

    function isOfflineMode() {
      const browserOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      return Boolean(offlineToggle?.checked || browserOffline);
    }

    function getSyncDelay() {
      if (slow3gToggle?.checked) {
        return Math.max(baseDelayMs, 1300);
      }
      return baseDelayMs;
    }

    function setLoading(isLoading) {
      if (!loadingEl) return;
      loadingEl.hidden = !isLoading;
      if (submitBtn) {
        submitBtn.disabled = isLoading;
      }
    }

    function showConnectionNotice(show, message) {
      if (!connectionNoticeEl) return;
      connectionNoticeEl.hidden = !show;
      if (message && connectionNoticeTextEl) {
        connectionNoticeTextEl.textContent = message;
      }
    }

    function clearFieldErrors() {
      Object.values(fieldMap).forEach(({ input, errorEl }) => {
        if (input) {
          input.classList.remove("input-invalid");
          input.removeAttribute("aria-invalid");
        }
        if (errorEl) {
          errorEl.textContent = "";
          errorEl.hidden = true;
        }
      });

      if (errorSummaryEl) {
        errorSummaryEl.textContent = "";
        errorSummaryEl.hidden = true;
      }
    }

    function renderFieldErrors(errors) {
      const messages = [];
      let firstInvalid = null;

      Object.entries(errors).forEach(([key, message]) => {
        const entry = fieldMap[key];
        if (!entry) return;

        if (!firstInvalid) {
          firstInvalid = entry.input;
        }

        if (entry.input) {
          entry.input.classList.add("input-invalid");
          entry.input.setAttribute("aria-invalid", "true");
        }
        if (entry.errorEl) {
          entry.errorEl.textContent = message;
          entry.errorEl.hidden = false;
        }
        messages.push(message);
      });

      if (errorSummaryEl && messages.length > 0) {
        errorSummaryEl.textContent = `Please fix ${messages.length} highlighted field(s) before submitting.`;
        errorSummaryEl.hidden = false;
      }

      if (firstInvalid && typeof firstInvalid.focus === "function") {
        firstInvalid.focus();
      }
    }

    function renderSummary() {
      metricTotalEl.textContent = String(state.specs.length);
      metricTablesEl.textContent = String(
        state.specs.filter((item) => item.resourceType === "Database Table").length
      );
      metricApisEl.textContent = String(
        state.specs.filter((item) => item.resourceType === "API Contract").length
      );
      metricRulesEl.textContent = String(
        state.specs.filter((item) => item.resourceType === "Worker Rule").length
      );
    }

    function getFilteredSpecs() {
      const query = state.search.toLowerCase();
      return state.specs.filter((item) => {
        const matchesType =
          state.typeFilter === "All" || item.resourceType === state.typeFilter;
        const matchesQuery =
          !query ||
          item.name.toLowerCase().includes(query) ||
          item.methodOrKey.toLowerCase().includes(query) ||
          item.summary.toLowerCase().includes(query) ||
          item.payloadSchema.toLowerCase().includes(query);

        return matchesType && matchesQuery;
      });
    }

    function renderList() {
      renderSummary();
      const visible = getFilteredSpecs();
      listEl.textContent = "";

      if (visible.length === 0) {
        emptyStateEl.hidden = false;
        return;
      }

      emptyStateEl.hidden = true;

      visible.forEach((item) => {
        const li = document.createElement("li");
        li.className = "spec-card";
        li.setAttribute("data-spec-id", item.id);

        const topRow = document.createElement("div");
        topRow.className = "spec-top";

        const infoDiv = document.createElement("div");
        const kicker = document.createElement("p");
        kicker.className = "spec-kicker";
        kicker.textContent = item.resourceType;

        const heading = document.createElement("h3");
        heading.textContent = item.name;

        const summary = document.createElement("p");
        summary.className = "spec-summary";
        summary.textContent = item.summary;

        infoDiv.appendChild(kicker);
        infoDiv.appendChild(heading);
        infoDiv.appendChild(summary);

        const tag = document.createElement("span");
        tag.className = "spec-tag";
        tag.textContent = item.methodOrKey;

        topRow.appendChild(infoDiv);
        topRow.appendChild(tag);
        li.appendChild(topRow);

        const schemaBox = document.createElement("p");
        schemaBox.className = "spec-schema";
        schemaBox.textContent = item.payloadSchema;
        li.appendChild(schemaBox);

        const actions = document.createElement("div");
        actions.className = "spec-actions";

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "btn btn-secondary btn-compact";
        removeBtn.textContent = "Remove";
        removeBtn.setAttribute("data-action", "delete");
        removeBtn.setAttribute("data-id", item.id);
        removeBtn.setAttribute("aria-label", `Remove ${item.name} specification`);

        actions.appendChild(removeBtn);
        li.appendChild(actions);

        listEl.appendChild(li);
      });
    }

    function trackAsync(taskPromise) {
      pendingTasks.add(taskPromise);
      return taskPromise.finally(() => {
        pendingTasks.delete(taskPromise);
      });
    }

    async function runSyncOperation(actionLabel, mutateFn) {
      state.activeOps += 1;
      setLoading(true);

      const delay = getSyncDelay();
      if (delay > 0) {
        await wait(delay);
      }

      if (mutateFn) {
        mutateFn();
        saveStoredSpecs(state.specs);
      }

      if (isOfflineMode()) {
        state.pendingSync = true;
        showConnectionNotice(
          true,
          "Spotty or offline connection detected. Specs are preserved locally."
        );
      } else {
        state.pendingSync = false;
        showConnectionNotice(false);
      }

      renderList();
      logAnalytics(actionLabel);

      state.activeOps = Math.max(0, state.activeOps - 1);
      if (state.activeOps === 0) {
        setLoading(false);
      }
    }

    function handleSubmit(event) {
      event.preventDefault();
      clearFieldErrors();

      const rawFields = {
        resourceType: typeInput.value,
        name: nameInput.value,
        methodOrKey: keyInput.value,
        summary: summaryInput.value,
        payloadSchema: schemaInput.value
      };

      const validation = validateSpecInput(rawFields);
      if (!validation.isValid) {
        renderFieldErrors(validation.errors);
        return;
      }

      const newSpec = {
        id: `spec-${Date.now()}`,
        resourceType: sanitizeInput(rawFields.resourceType),
        name: sanitizeInput(rawFields.name),
        methodOrKey: sanitizeInput(rawFields.methodOrKey),
        summary: sanitizeInput(rawFields.summary),
        payloadSchema: sanitizeInput(rawFields.payloadSchema)
      };

      trackAsync(
        runSyncOperation(`Added specification "${newSpec.name}"`, () => {
          state.specs = [newSpec, ...state.specs];
          formEl.reset();
        })
      );
    }

    function handleListClick(event) {
      const btn = event.target.closest('button[data-action="delete"]');
      if (!btn) return;

      const id = btn.getAttribute("data-id");
      const target = state.specs.find((item) => item.id === id);
      if (!target) return;

      trackAsync(
        runSyncOperation(`Removed specification "${target.name}"`, () => {
          state.specs = state.specs.filter((item) => item.id !== id);
        })
      );
    }

    formEl.addEventListener("submit", handleSubmit);
    listEl.addEventListener("click", handleListClick);

    searchInput.addEventListener("input", () => {
      state.search = sanitizeInput(searchInput.value);
      renderList();
      logAnalytics("Searched schema and API specs");
    });

    filterType.addEventListener("change", () => {
      state.typeFilter = filterType.value;
      renderList();
      logAnalytics(`Filtered artifact type: ${state.typeFilter}`);
    });

    clearFiltersBtn.addEventListener("click", () => {
      state.search = "";
      state.typeFilter = "All";
      searchInput.value = "";
      filterType.value = "All";
      renderList();
      logAnalytics("Cleared spec filters");
    });

    resetSpecsBtn.addEventListener("click", () => {
      trackAsync(
        runSyncOperation("Reset specs to Capstone 1 blueprint", () => {
          state.specs = cloneDefaults();
        })
      );
    });

    if (retrySyncBtn) {
      retrySyncBtn.addEventListener("click", () => {
        if (offlineToggle && offlineToggle.checked) {
          offlineToggle.checked = false;
        }
        trackAsync(runSyncOperation("Retried architecture sync", null));
      });
    }

    if (offlineToggle) {
      offlineToggle.addEventListener("change", () => {
        if (offlineToggle.checked) {
          showConnectionNotice(
            true,
            "Offline simulation enabled. Architecture specs are preserved locally."
          );
        } else if (!state.pendingSync) {
          showConnectionNotice(false);
        }
      });
    }

    Object.values(fieldMap).forEach(({ input, errorEl }) => {
      if (!input) return;
      input.addEventListener("input", () => {
        if (input.classList.contains("input-invalid")) {
          input.classList.remove("input-invalid");
          input.removeAttribute("aria-invalid");
          if (errorEl) {
            errorEl.textContent = "";
            errorEl.hidden = true;
          }
        }
      });
    });

    if (typeof window !== "undefined") {
      window.addEventListener("offline", () => {
        showConnectionNotice(
          true,
          "Internet connection lost. Architecture specs are saved locally."
        );
      });

      window.addEventListener("online", () => {
        if (state.pendingSync) {
          trackAsync(runSyncOperation("Auto-synced after connection restored", null));
        } else {
          showConnectionNotice(false);
        }
      });
    }

    const ready = trackAsync(
      runSyncOperation("Loaded database schema and API contracts", () => {
        state.specs = loadStoredSpecs();
      })
    );

    return {
      ready,
      flushAsync: async () => {
        while (pendingTasks.size > 0) {
          await Promise.allSettled(Array.from(pendingTasks));
        }
      }
    };
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", () => {
      if (document.getElementById("spec-form")) {
        createWorkerPortalApp();
      }
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      sanitizeInput,
      validateSpecInput,
      createWorkerPortalApp
    };
  }
})();
