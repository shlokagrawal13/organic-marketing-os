"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { api } from "./api-client";
import {
  accessDenialMessage,
  isUncertainPolicyWriteError,
  isWorkspaceAccessDenial,
  parseWorkspaceYoutubePolicy,
  parseWorkspaceYoutubePolicySaveConfirmation,
  policyRulesMatchSubmitted,
  sanitizePolicyMessage,
  VALID_POLICY_VISIBILITY,
  WorkspaceYoutubePolicyItem,
  YoutubeRulesConfig,
} from "./publishing-settings-helpers";
import { createWriteTracker } from "./workspace-switch-guards";
import styles from "./workspace-youtube-policy-panel.module.css";

type Draft = {
  title: string;
  description: string;
  visibility: string[];
  synthetic: boolean;
};

function draftFrom(policy: WorkspaceYoutubePolicyItem): Draft {
  const rules = policy.needsReview ? policy.deploymentRules : policy.rules;
  return {
    title: String(rules.titleMaxCharacters),
    description: String(rules.descriptionMaxUtf8Bytes),
    visibility: [...rules.allowedPrivacyStatuses].sort(),
    synthetic: rules.requireSyntheticMediaDeclaration,
  };
}

export default function WorkspaceYoutubePolicyPanel({
  base,
  role,
  onDirtyChange,
  onWritePendingChange,
}: {
  base: string;
  role: string;
  onDirtyChange?: (dirty: boolean) => void;
  onWritePendingChange?: (pending: boolean) => void;
}) {
  const canManage = ["OWNER", "ADMIN"].includes(role);
  const [policy, setPolicy] = useState<WorkspaceYoutubePolicyItem | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const [saveOutcomeUncertain, setSaveOutcomeUncertain] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  const isMountedRef = useRef(true);
  const pendingCheckRef = useRef<{
    expectedRevision: number;
    submittedRules: YoutubeRulesConfig;
  } | null>(null);
  const scopeGenRef = useRef(0);
  const requestRef = useRef(0);
  const actionLockRef = useRef(false);
  const activeBaseRef = useRef(base);
  const activeRoleRef = useRef(role);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  activeBaseRef.current = base;
  activeRoleRef.current = role;

  const writePendingCbRef = useRef(onWritePendingChange);
  writePendingCbRef.current = onWritePendingChange;
  const dirtyCbRef = useRef(onDirtyChange);
  dirtyCbRef.current = onDirtyChange;
  const writeTrackerRef = useRef<ReturnType<typeof createWriteTracker> | null>(
    null,
  );
  if (!writeTrackerRef.current) {
    writeTrackerRef.current = createWriteTracker((writing) => {
      writePendingCbRef.current?.(writing);
    });
  }

  useEffect(() => {
    isMountedRef.current = true;
    scopeGenRef.current += 1;
    requestRef.current += 1;
    actionLockRef.current = false;
    pendingCheckRef.current = null;
    setDenied(false);
    setPolicy(null);
    setDraft(null);
    setConflict(false);
    setSaveOutcomeUncertain(false);
    setAcknowledged(false);
    setError("");
    setNotice("");
    setBusy(false);
    dirtyCbRef.current?.(false);
    const tracker = writeTrackerRef.current;
    return () => {
      isMountedRef.current = false;
      scopeGenRef.current += 1;
      requestRef.current += 1;
      actionLockRef.current = false;
      pendingCheckRef.current = null;
      tracker?.clear();
      dirtyCbRef.current?.(false);
    };
  }, [base, role]);

  const handleDenial = useCallback((err: unknown) => {
    if (!isWorkspaceAccessDenial(err)) return false;
    scopeGenRef.current += 1;
    requestRef.current += 1;
    actionLockRef.current = false;
    pendingCheckRef.current = null;
    setPolicy(null);
    setDraft(null);
    setConflict(false);
    setSaveOutcomeUncertain(false);
    setAcknowledged(false);
    setNotice("");
    setBusy(false);
    setDenied(true);
    dirtyCbRef.current?.(false);
    setError(accessDenialMessage(err, "policy"));
    headingRef.current?.focus();
    return true;
  }, []);

  const load = useCallback(async () => {
    if (!canManage || actionLockRef.current) return;
    const scopeGen = scopeGenRef.current;
    const sequence = ++requestRef.current;
    const reqBase = base;
    const reqRole = role;
    setBusy(true);
    setError("");
    setNotice("");
    setAcknowledged(false);
    try {
      const raw = await api(reqBase + "/youtube-policy");
      if (
        !isMountedRef.current ||
        scopeGen !== scopeGenRef.current ||
        sequence !== requestRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current
      ) {
        return;
      }
      const current = parseWorkspaceYoutubePolicy(raw);
      pendingCheckRef.current = null;
      setDenied(false);
      setPolicy(current);
      setDraft(draftFrom(current));
      setConflict(false);
      setSaveOutcomeUncertain(false);
    } catch (err) {
      if (
        !isMountedRef.current ||
        scopeGen !== scopeGenRef.current ||
        sequence !== requestRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current
      ) {
        return;
      }
      if (handleDenial(err)) return;
      setError(
        sanitizePolicyMessage(
          (err as Error)?.message,
          "Could not load YouTube upload rules. Please try again.",
        ),
      );
    } finally {
      if (
        isMountedRef.current &&
        scopeGen === scopeGenRef.current &&
        sequence === requestRef.current &&
        reqBase === activeBaseRef.current &&
        reqRole === activeRoleRef.current
      ) {
        setBusy(false);
      }
    }
  }, [base, role, canManage, handleDenial]);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty =
    !denied &&
    !!policy &&
    !!draft &&
    (policy.needsReview ||
      JSON.stringify(draft) !== JSON.stringify(draftFrom(policy)));
  useLayoutEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange],
  );

  if (!canManage) return null;

  let validation = "";
  let titleInvalid = false;
  let descriptionInvalid = false;
  if (policy && draft) {
    const title = Number(draft.title);
    const description = Number(draft.description);
    titleInvalid =
      !Number.isInteger(title) ||
      title < 1 ||
      title > policy.deploymentRules.titleMaxCharacters;
    descriptionInvalid =
      !Number.isInteger(description) ||
      description < 1 ||
      description > policy.deploymentRules.descriptionMaxUtf8Bytes;
    if (titleInvalid) {
      validation = `Title limit must be a whole number from 1 to ${policy.deploymentRules.titleMaxCharacters}.`;
    } else if (descriptionInvalid) {
      validation = `Description limit must be a whole number from 1 to ${policy.deploymentRules.descriptionMaxUtf8Bytes}.`;
    } else if (!draft.visibility.length) {
      validation = "Allow at least one visibility option.";
    }
  }

  function edit(change: Partial<Draft>) {
    if (denied || !draft) return;
    const nextDraft = { ...draft, ...change };
    setDraft(nextDraft);
    if (policy) {
      onDirtyChange?.(
        policy.needsReview ||
          JSON.stringify(nextDraft) !== JSON.stringify(draftFrom(policy)),
      );
    }
    setAcknowledged(false);
    setNotice("");
  }

  async function checkSavedRules() {
    if (!canManage || denied || busy || actionLockRef.current) return;
    const expected = pendingCheckRef.current;
    const scopeGen = scopeGenRef.current;
    const sequence = ++requestRef.current;
    const reqBase = base;
    const reqRole = role;
    const currentScope = () =>
      isMountedRef.current &&
      scopeGen === scopeGenRef.current &&
      sequence === requestRef.current &&
      reqBase === activeBaseRef.current &&
      reqRole === activeRoleRef.current;

    setBusy(true);
    setError("");
    try {
      const currentRaw = await api(reqBase + "/youtube-policy");
      if (!currentScope()) return;
      const current = parseWorkspaceYoutubePolicy(currentRaw);
      pendingCheckRef.current = null;
      setSaveOutcomeUncertain(false);
      if (
        expected &&
        current.revision === expected.expectedRevision + 1 &&
        !current.needsReview &&
        policyRulesMatchSubmitted(current.rules, expected.submittedRules)
      ) {
        setPolicy(current);
        setDraft(draftFrom(current));
        setConflict(false);
        setAcknowledged(false);
        setNotice(
          `Policy saved at revision ${current.revision}. Existing upload reviews must be renewed before new sends.`,
        );
      } else if (expected && current.revision !== expected.expectedRevision) {
        setConflict(true);
        setAcknowledged(false);
        setError(
          "Another update changed this policy. Your edits are still shown. Discard edits and reload the current rules, then review your changes again.",
        );
      } else {
        setPolicy(current);
        setAcknowledged(false);
        setError(
          "The previous save did not commit. Your edits are still shown. Review and save again.",
        );
      }
    } catch (err) {
      if (!currentScope()) return;
      if (handleDenial(err)) return;
      setSaveOutcomeUncertain(true);
      setError(
        "Policy save outcome is still unconfirmed because current rules could not be refreshed. Your edits are still shown. Use Check saved rules before trying again.",
      );
    } finally {
      if (currentScope()) {
        setBusy(false);
      }
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (
      denied ||
      !policy ||
      !draft ||
      !dirty ||
      !acknowledged ||
      validation ||
      conflict ||
      saveOutcomeUncertain ||
      busy ||
      actionLockRef.current
    ) {
      return;
    }
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const sequence = ++requestRef.current;
    const reqBase = base;
    const reqRole = role;
    const currentScope = () =>
      isMountedRef.current &&
      scopeGen === scopeGenRef.current &&
      sequence === requestRef.current &&
      reqBase === activeBaseRef.current &&
      reqRole === activeRoleRef.current;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    const expectedRevision = policy.revision;
    const baseline = policy.needsReview ? policy.deploymentRules : policy.rules;
    const submittedRules: YoutubeRulesConfig = {
      ...baseline,
      titleMaxCharacters: Number(draft.title),
      descriptionMaxUtf8Bytes: Number(draft.description),
      allowedPrivacyStatuses: [...draft.visibility],
      requireSyntheticMediaDeclaration: draft.synthetic,
    };
    try {
      const savedRaw = await api(reqBase + "/youtube-policy", "PUT", {
        expectedRevision,
        rules: submittedRules,
      });
      releaseWrite();
      if (!currentScope()) return;
      const saved = parseWorkspaceYoutubePolicySaveConfirmation(savedRaw, {
        expectedRevision,
        submittedRules,
      });
      pendingCheckRef.current = null;
      setSaveOutcomeUncertain(false);
      setConflict(false);
      setPolicy(saved);
      setDraft(draftFrom(saved));
      setAcknowledged(false);
      setNotice(
        `Policy saved at revision ${saved.revision}. Existing upload reviews must be renewed before new sends.`,
      );
    } catch (err) {
      releaseWrite();
      if (!currentScope()) return;
      const failure = err as Error & { status?: number };
      setAcknowledged(false);
      if (handleDenial(err)) return;
      if (failure.status === 409) {
        pendingCheckRef.current = null;
        setSaveOutcomeUncertain(false);
        setConflict(true);
        setError(
          "Another update changed this policy. Your edits are still shown. Discard edits and reload the current rules, then review your changes again.",
        );
        return;
      }
      if (isUncertainPolicyWriteError(err)) {
        const sanitizedError = sanitizePolicyMessage(
          failure.message,
          "Could not save YouTube upload rules. Please try again.",
        );
        try {
          const currentRaw = await api(reqBase + "/youtube-policy");
          if (!currentScope()) return;
          const current = parseWorkspaceYoutubePolicy(currentRaw);
          pendingCheckRef.current = null;
          setSaveOutcomeUncertain(false);
          if (
            current.revision === expectedRevision + 1 &&
            !current.needsReview &&
            policyRulesMatchSubmitted(current.rules, submittedRules)
          ) {
            setPolicy(current);
            setDraft(draftFrom(current));
            setConflict(false);
            setNotice(
              `Policy saved at revision ${current.revision}. Existing upload reviews must be renewed before new sends.`,
            );
          } else if (current.revision !== expectedRevision) {
            setConflict(true);
            setError(
              "Another update changed this policy. Your edits are still shown. Discard edits and reload the current rules, then review your changes again.",
            );
          } else {
            setPolicy(current);
            setError(sanitizedError);
          }
        } catch (readErr) {
          if (!currentScope()) return;
          if (handleDenial(readErr)) return;
          pendingCheckRef.current = { expectedRevision, submittedRules };
          setSaveOutcomeUncertain(true);
          setError(
            "Policy save outcome is unconfirmed and current rules could not be refreshed. Your edits are still shown. Use Check saved rules before trying again.",
          );
        }
        return;
      }
      setError(
        sanitizePolicyMessage(
          failure.message,
          "Could not save YouTube upload rules. Please try again.",
        ),
      );
    } finally {
      releaseWrite();
      if (currentScope()) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <section
      className={`panel workspace-youtube-policy ${styles.panel}`}
      aria-label="Workspace YouTube policy"
      aria-busy={busy}
    >
      <div className={`social-panel-heading ${styles.headingRow}`}>
        <div>
          <h2 ref={headingRef} tabIndex={-1} className={styles.heading}>
            YouTube upload rules
          </h2>
          <p>
            Set workspace limits within the deployment bounds. Owners and admins
            can update these rules.
          </p>
        </div>
        {!denied && (
          <button
            className="button"
            type="button"
            disabled={busy}
            onClick={() => void load()}
          >
            {dirty || conflict ? "Discard edits and reload" : "Reload rules"}
          </button>
        )}
      </div>
      {error && (
        <div className={styles.alertBox}>
          <p className={`alert error ${styles.alertText}`} role="alert">
            {error}
          </p>
          {!denied && !policy && (
            <div className={styles.retryRow}>
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => void load()}
              >
                Retry loading rules
              </button>
            </div>
          )}
          {!denied && policy && saveOutcomeUncertain && (
            <div className={styles.retryRow}>
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => void checkSavedRules()}
              >
                Check saved rules
              </button>
            </div>
          )}
        </div>
      )}
      {notice && (
        <div className="inline-notice" role="status">
          {notice}
        </div>
      )}
      {busy && !policy && <p role="status">Loading YouTube upload rules…</p>}
      {!denied && policy && draft && (
        <form onSubmit={(event) => void save(event)}>
          <p>
            {policy.revision === 0
              ? "Using deployment defaults · revision 0"
              : `Saved revision ${policy.revision}`}
          </p>
          {policy.needsReview && (
            <div className="alert" role="status">
              Saved rules need review against the deployment bounds. Deployment
              defaults are shown below; check them before saving.
            </div>
          )}
          <p>
            Changing these rules requires new reviews for affected uploads and
            schedules. Uploads already handed off may continue.
          </p>
          <fieldset className="youtube-policy-fields" disabled={busy}>
            <legend>Metadata and declarations</legend>
            <div className="form-grid">
              <label>
                Title length limit
                <input
                  type="number"
                  min={1}
                  max={policy.deploymentRules.titleMaxCharacters}
                  step={1}
                  required
                  aria-invalid={titleInvalid || undefined}
                  aria-describedby={
                    titleInvalid
                      ? "youtube-policy-title-help youtube-policy-validation"
                      : "youtube-policy-title-help"
                  }
                  value={draft.title}
                  onChange={(event) => edit({ title: event.target.value })}
                />
                <small id="youtube-policy-title-help">
                  Deployment maximum:{" "}
                  {policy.deploymentRules.titleMaxCharacters}.
                </small>
              </label>
              <label>
                Description size limit (UTF-8 bytes)
                <input
                  type="number"
                  min={1}
                  max={policy.deploymentRules.descriptionMaxUtf8Bytes}
                  step={1}
                  required
                  aria-invalid={descriptionInvalid || undefined}
                  aria-describedby={
                    descriptionInvalid
                      ? "youtube-policy-description-help youtube-policy-validation"
                      : "youtube-policy-description-help"
                  }
                  value={draft.description}
                  onChange={(event) =>
                    edit({ description: event.target.value })
                  }
                />
                <small id="youtube-policy-description-help">
                  Deployment maximum:{" "}
                  {policy.deploymentRules.descriptionMaxUtf8Bytes}. Some
                  characters use multiple bytes.
                </small>
              </label>
            </div>
            <fieldset className="youtube-policy-visibility">
              <legend>Allowed visibility</legend>
              {VALID_POLICY_VISIBILITY.map((status) => (
                <label className="review-ack" key={status}>
                  <input
                    type="checkbox"
                    checked={draft.visibility.includes(status)}
                    disabled={
                      !policy.deploymentRules.allowedPrivacyStatuses.includes(
                        status,
                      )
                    }
                    onChange={(event) =>
                      edit({
                        visibility: event.target.checked
                          ? [...draft.visibility, status].sort()
                          : draft.visibility.filter((item) => item !== status),
                      })
                    }
                  />
                  {status[0].toUpperCase() + status.slice(1)}
                  {!policy.deploymentRules.allowedPrivacyStatuses.includes(
                    status,
                  ) && " (unavailable in this deployment)"}
                </label>
              ))}
            </fieldset>
            <label className="review-ack">
              <input
                type="checkbox"
                checked={draft.synthetic}
                disabled={
                  policy.deploymentRules.requireSyntheticMediaDeclaration
                }
                onChange={(event) => edit({ synthetic: event.target.checked })}
              />
              Only allow uploads declared as realistic synthetic or altered
              media
            </label>
            <p>
              Declarations must stay accurate. When enabled, videos without that
              declaration cannot proceed.
              {policy.deploymentRules.requireSyntheticMediaDeclaration &&
                " This restriction is required by the deployment."}
            </p>
            {validation && (
              <p
                id="youtube-policy-validation"
                className="alert error"
                role="alert"
              >
                {validation}
              </p>
            )}
            <label className="review-ack">
              <input
                type="checkbox"
                checked={acknowledged}
                disabled={
                  !dirty || !!validation || conflict || saveOutcomeUncertain
                }
                onChange={(event) => setAcknowledged(event.target.checked)}
              />
              I reviewed these rules and understand existing upload reviews and
              scheduled posts may need review again.
            </label>
            <button
              className="button primary"
              type="submit"
              disabled={
                !dirty ||
                !acknowledged ||
                !!validation ||
                conflict ||
                saveOutcomeUncertain
              }
            >
              Save upload rules
            </button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
