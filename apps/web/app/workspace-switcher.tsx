"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildWorkspaceOptions,
  filterWorkspaceOptions,
  type WorkspaceDisplayOverride,
  type WorkspaceMembershipItem,
} from "../../../packages/core/workspace-finder";
import styles from "./workspace-switcher.module.css";

const FINDER_INPUT_ID = "workspace-finder-input";
const FINDER_STATUS_ID = "workspace-finder-status";
const SWITCH_ERROR_ID = "workspace-switch-error";

export default function WorkspaceSwitcher({
  memberships,
  settingsOverrides,
  orgId,
  role,
  displayName,
  disabled,
  switching,
  sessionRefreshing = false,
  tabIndex,
  filterResetToken,
  switchError,
  onClearSwitchError,
  onSelectWorkspace,
  selectRef,
}: {
  memberships: readonly WorkspaceMembershipItem[];
  settingsOverrides: Record<string, WorkspaceDisplayOverride>;
  orgId: string;
  role: string;
  displayName: string;
  disabled: boolean;
  switching: boolean;
  sessionRefreshing?: boolean;
  tabIndex?: number;
  filterResetToken: number;
  switchError: string;
  onClearSwitchError: () => void;
  onSelectWorkspace: (nextOrgId: string) => void;
  selectRef: React.RefObject<HTMLSelectElement | null>;
}) {
  // Transient in-memory filter only: never persisted to storage, URL, or logs.
  const [filter, setFilter] = useState("");
  const filterInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setFilter("");
  }, [filterResetToken]);

  useEffect(() => {
    if (memberships.length <= 1 && filter) {
      setFilter("");
    }
  }, [memberships.length, filter]);

  const options = useMemo(
    () => buildWorkspaceOptions(memberships, settingsOverrides),
    [memberships, settingsOverrides],
  );
  const filtered = useMemo(
    () => filterWorkspaceOptions(options, filter, orgId),
    [options, filter, orgId],
  );

  const showFinder = memberships.length > 1;
  const statusMessage = sessionRefreshing
    ? "Checking your session…"
    : switching
      ? "Checking workspace access…"
      : filtered.queryActive
        ? filtered.matches.length === 0
          ? "No matching workspaces. Active workspace kept."
          : `${filtered.matches.length} of ${filtered.totalCount} workspaces shown`
        : "";

  const describedByIds = ["workspace-role-hint"];
  if (statusMessage) describedByIds.push(FINDER_STATUS_ID);
  if (switchError) describedByIds.push(SWITCH_ERROR_ID);
  const selectDescribedBy = describedByIds.join(" ");

  return (
    <div className={styles.switcherBlock}>
      <div className={`workspace-switch ${styles.switcherCard}`}>
        <span className="workspace-avatar" aria-hidden="true">
          {(displayName || "W").slice(0, 1).toUpperCase()}
        </span>
        <div className="workspace-switch-meta">
          <label>
            <span className="sr-only">Active workspace</span>
            <select
              ref={selectRef}
              value={orgId}
              tabIndex={tabIndex}
              disabled={disabled || switching}
              aria-describedby={selectDescribedBy}
              onChange={(e) => {
                onSelectWorkspace(e.target.value);
              }}
            >
              {filtered.activeFilteredOut && filtered.activeOption ? (
                <>
                  <optgroup label="Current workspace (outside filter)">
                    <option
                      key={filtered.activeOption.organizationId}
                      value={filtered.activeOption.organizationId}
                    >
                      {filtered.activeOption.label}
                    </option>
                  </optgroup>
                  {filtered.matches.length > 0 && (
                    <optgroup label="Matching workspaces">
                      {filtered.matches.map((option) => (
                        <option
                          key={option.organizationId}
                          value={option.organizationId}
                        >
                          {option.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </>
              ) : (
                filtered.matches.map((option) => (
                  <option
                    key={option.organizationId}
                    value={option.organizationId}
                  >
                    {option.label}
                  </option>
                ))
              )}
            </select>
          </label>
          <small id="workspace-role-hint">{role.toLowerCase()} workspace</small>
        </div>
      </div>

      {showFinder && (
        <div className={styles.finderWrap}>
          <label className={styles.finderLabel} htmlFor={FINDER_INPUT_ID}>
            Find my workspaces
          </label>
          <div className={styles.finderRow}>
            <input
              ref={filterInputRef}
              id={FINDER_INPUT_ID}
              className={styles.finderInput}
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={filter}
              maxLength={120}
              tabIndex={tabIndex}
              disabled={disabled || switching}
              placeholder="Filter by name"
              aria-describedby={statusMessage ? FINDER_STATUS_ID : undefined}
              onChange={(e) => {
                if (switchError) onClearSwitchError();
                setFilter(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && filter) {
                  e.preventDefault();
                  e.stopPropagation();
                  setFilter("");
                }
              }}
            />
            {filter && (
              <button
                type="button"
                className={styles.clearButton}
                tabIndex={tabIndex}
                disabled={disabled || switching}
                aria-label="Clear workspace filter"
                onClick={() => {
                  setFilter("");
                  filterInputRef.current?.focus();
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {statusMessage && (
        <p
          id={FINDER_STATUS_ID}
          className={styles.statusText}
          role="status"
          aria-live="polite"
        >
          {statusMessage}
        </p>
      )}

      {switchError && (
        <div id={SWITCH_ERROR_ID} className={styles.errorBox} role="alert">
          <p>{switchError}</p>
          <button
            type="button"
            className={styles.dismissButton}
            tabIndex={tabIndex}
            onClick={() => {
              onClearSwitchError();
              selectRef.current?.focus();
            }}
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
