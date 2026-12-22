const fs = require("fs");
const path = require("path");
const {
  sanitizeInput,
  validateSpecInput,
  createWorkerPortalApp
} = require("../public/app");

const htmlMarkup = fs.readFileSync(
  path.join(__dirname, "../public/index.html"),
  "utf8"
);

function mountPortal(options = {}) {
  const bodyMatch = htmlMarkup.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  document.body.innerHTML = bodyMatch ? bodyMatch[1] : htmlMarkup;
  localStorage.clear();
  return createWorkerPortalApp({ syncDelayMs: 0, ...options });
}

describe("Ticket QR Code Generator Worker Architecture Portal (ENG-139055)", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
  });

  describe("Security & Validation", () => {
    test("sanitizes XSS payloads before storing in state", () => {
      const dirty = '<script>alert(1)</script>POST /api/v1/qr-jobs<img src=x onerror=evil()>';
      const cleaned = sanitizeInput(dirty);

      expect(cleaned).not.toContain("<script>");
      expect(cleaned).not.toContain("<img");
      expect(cleaned).not.toContain("onerror=");
      expect(cleaned).toContain("POST /api/v1/qr-jobs");
    });

    test("validates required API contract / schema spec inputs", () => {
      const invalid = validateSpecInput({
        resourceType: "",
        name: "x",
        methodOrKey: "",
        summary: "",
        payloadSchema: "not-json"
      });

      expect(invalid.isValid).toBe(false);
      expect(invalid.errors.resourceType).toBeTruthy();
      expect(invalid.errors.name).toBeTruthy();
      expect(invalid.errors.methodOrKey).toBeTruthy();
      expect(invalid.errors.summary).toBeTruthy();
    });
  });

  describe("Happy Path & Telemetry", () => {
    test("renders ERD tables and API contracts and logs analytics", async () => {
      const app = mountPortal();
      await app.ready;

      const items = document.querySelectorAll("#spec-list [data-spec-id]");
      expect(items.length).toBeGreaterThan(0);

      document.getElementById("spec-type").value = "API Contract";
      document.getElementById("spec-name").value = "/api/v1/qr-jobs/batch";
      document.getElementById("spec-key").value = "POST";
      document.getElementById("spec-summary").value = "Enqueue batch QR code generation jobs.";
      document.getElementById("spec-schema").value = "{ ticketIds: uuid[], priority: string }";

      document
        .getElementById("spec-form")
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await app.flushAsync();

      expect(document.getElementById("spec-list").textContent).toContain("/api/v1/qr-jobs/batch");
      expect(console.log).toHaveBeenCalledWith(
        expect.stringContaining(
          "[Analytics] User interacted with Ticket QR Code Generator Worker"
        )
      );
    });
  });

  describe("Unhappy Path (Empty States, Slow 3G / Offline, Invalid Inputs)", () => {
    test("displays 'No data found' when search matches no schema or contract", async () => {
      const app = mountPortal();
      await app.ready;

      const searchInput = document.getElementById("search-specs");
      searchInput.value = "nonexistent-table-or-endpoint";
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));

      const emptyState = document.getElementById("empty-state");
      expect(emptyState.hidden).toBe(false);
      expect(emptyState.textContent).toContain("No data found");
    });

    test("prevents malformed submission and highlights invalid fields in red", async () => {
      const app = mountPortal();
      await app.ready;

      const beforeCount = document.querySelectorAll("#spec-list [data-spec-id]").length;
      const nameInput = document.getElementById("spec-name");
      const summaryInput = document.getElementById("spec-summary");

      nameInput.value = "";
      summaryInput.value = "";

      document
        .getElementById("spec-form")
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await app.flushAsync();

      expect(nameInput.getAttribute("aria-invalid")).toBe("true");
      expect(nameInput.classList.contains("input-invalid")).toBe(true);
      expect(summaryInput.getAttribute("aria-invalid")).toBe("true");
      expect(document.getElementById("form-error-summary").hidden).toBe(false);

      const afterCount = document.querySelectorAll("#spec-list [data-spec-id]").length;
      expect(afterCount).toBe(beforeCount);
    });

    test("shows loading banner during slow 3G sync and preserves state when offline", async () => {
      jest.useFakeTimers();
      const app = mountPortal({ syncDelayMs: 500 });

      const loadingEl = document.getElementById("loading-indicator");
      expect(loadingEl.hidden).toBe(false);
      expect(loadingEl.getAttribute("role")).toBe("status");

      await jest.advanceTimersByTimeAsync(550);
      await app.ready;
      expect(loadingEl.hidden).toBe(true);

      const offlineCheckbox = document.getElementById("simulate-offline");
      offlineCheckbox.checked = true;
      offlineCheckbox.dispatchEvent(new Event("change", { bubbles: true }));

      document.getElementById("spec-type").value = "Database Table";
      document.getElementById("spec-name").value = "qr_batch_audits";
      document.getElementById("spec-key").value = "id (UUID PK)";
      document.getElementById("spec-summary").value = "Tracks nightly QR export audits.";
      document.getElementById("spec-schema").value = "id, batch_size, created_at";

      document
        .getElementById("spec-form")
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

      expect(loadingEl.hidden).toBe(false);
      await jest.advanceTimersByTimeAsync(550);
      await app.flushAsync();

      expect(document.getElementById("connection-notice").hidden).toBe(false);
      expect(document.getElementById("spec-list").textContent).toContain("qr_batch_audits");

      jest.useRealTimers();
    });
  });
});
