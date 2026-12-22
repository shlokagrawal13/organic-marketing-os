"use client";

import { useEffect, useId, useRef, useState } from "react";
import AiCostBaselinePanel from "./ai-cost-baseline-panel";
import { canReadAiCostBaseline } from "./ai-cost-baseline-helpers";
import styles from "./ai-cost-baseline.module.css";

export default function PerformanceAiCostSection({
  base,
  role,
  accessRevoked,
  aiUsageRevoked,
  onSessionExpired,
  onWorkspaceMissing,
}: {
  base: string;
  role: string;
  accessRevoked: boolean;
  aiUsageRevoked: boolean;
  onSessionExpired?: () => void;
  onWorkspaceMissing?: () => void;
}) {
  const headingId = useId();
  const panelWrapId = useId();
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);

  const allowed =
    canReadAiCostBaseline(role) && !accessRevoked && !aiUsageRevoked;

  useEffect(() => {
    setOpen(false);
  }, [base, role, accessRevoked, aiUsageRevoked]);

  if (!allowed) return null;

  return (
    <section
      className={`panel ${styles.performanceWrapper}`}
      aria-labelledby={headingId}
    >
      <div className={styles.disclosureHeader}>
        <div className={styles.disclosureText}>
          <span className="eyebrow muted">53 · READ-ONLY COST TELEMETRY</span>
          <h2 id={headingId}>AI cost baseline report</h2>
          <p className="muted">
            Inspect estimated text AI spend, billed media charges, quoted media
            estimates, and per-video unit economics on demand. Billing,
            invoices, and credit actions remain admin-only outside Performance.
          </p>
        </div>
        <button
          ref={toggleRef}
          type="button"
          className="button"
          aria-expanded={open}
          aria-controls={panelWrapId}
          onClick={() => {
            setOpen((prev) => {
              const next = !prev;
              if (!next) {
                requestAnimationFrame(() => toggleRef.current?.focus());
              }
              return next;
            });
          }}
        >
          {open ? "Hide AI cost baseline" : "Open AI cost baseline"}
        </button>
      </div>

      <div id={panelWrapId}>
        {open && (
          <AiCostBaselinePanel
            key={`${base}:${role}`}
            base={base}
            role={role}
            refreshNonce={0}
            onAccessLoss={(status) => {
              if (status === 401) onSessionExpired?.();
              else if (status === 404) onWorkspaceMissing?.();
            }}
          />
        )}
      </div>
    </section>
  );
}
