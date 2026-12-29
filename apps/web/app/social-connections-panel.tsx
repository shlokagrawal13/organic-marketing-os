"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "./api-client";
import {
  accessDenialMessage,
  isSocialConnectionMissing,
  isWorkspaceAccessDenial,
  sanitizeSocialMessage,
  SocialConnectionItem,
} from "./publishing-settings-helpers";
import {
  buildSocialDirectoryPath,
  isInvalidChannelCursorError,
  mergeUniqueChannels,
  parseSocialChannelDirectoryPage,
  SOCIAL_DIRECTORY_PAGE_SIZE,
} from "./social-channel-directory-helpers";
import {
  classifyChannelHealth,
  extractWorkspaceIdFromBase,
  isSupportedYoutubeProvider,
  matchesChannelHealthFilter,
  nextChannelExpiryDelayMs,
  summarizeChannelHealth,
  type ChannelHealthFilter,
} from "./social-channel-helpers";
import {
  createWriteTracker,
  SOCIAL_SAFE_ERRORS,
  validateYoutubeAuthorizationUrl,
} from "./workspace-switch-guards";
import styles from "./social-connections-panel.module.css";

function isUncertainRevokeError(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  if (typeof status !== "number") return true;
  return status >= 500 || status === 408 || status === 429;
}

export default function SocialConnectionsPanel({
  base,
  role,
  onWritePendingChange,
}: {
  base: string;
  role: string;
  onWritePendingChange?: (pending: boolean) => void;
}) {
  const [connections, setConnections] = useState<SocialConnectionItem[]>([]);
  const [directoryTotals, setDirectoryTotals] = useState<{
    totalCount: number;
    nonRevokedCount: number;
    locallyEligibleCount: number;
    evaluatedAt: string;
  } | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [denied, setDenied] = useState(false);
  const [staleAfterWrite, setStaleAfterWrite] = useState(false);
  const [healthFilter, setHealthFilter] = useState<ChannelHealthFilter>("ALL");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const canRead = ["OWNER", "ADMIN", "EDITOR", "CREATOR"].includes(role);
  const canManage = ["OWNER", "ADMIN"].includes(role);
  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const scopeGenRef = useRef(0);
  const loadGenRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const loadMoreLockRef = useRef(false);
  const activeBaseRef = useRef(base);
  const activeRoleRef = useRef(role);
  const actionLockRef = useRef(false);
  const connectionsRef = useRef<SocialConnectionItem[]>([]);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const filterSelectRef = useRef<HTMLSelectElement | null>(null);
  const loadMoreBtnRef = useRef<HTMLButtonElement | null>(null);
  const filterSelectId = useId();
  connectionsRef.current = connections;
  activeBaseRef.current = base;
  activeRoleRef.current = role;
  const writePendingCbRef = useRef(onWritePendingChange);
  writePendingCbRef.current = onWritePendingChange;
  const writeTrackerRef = useRef<ReturnType<typeof createWriteTracker> | null>(
    null,
  );
  if (!writeTrackerRef.current) {
    writeTrackerRef.current = createWriteTracker((writing) => {
      writePendingCbRef.current?.(writing);
    });
  }

  useEffect(() => {
    scopeGenRef.current += 1;
    loadGenRef.current += 1;
    loadAbortRef.current?.abort();
    loadAbortRef.current = null;
    loadMoreLockRef.current = false;
    actionLockRef.current = false;
    setDenied(false);
    setStaleAfterWrite(false);
    setHealthFilter("ALL");
    setConnections([]);
    setDirectoryTotals(null);
    setNextCursor(null);
    setHasMore(false);
    setLoadingMore(false);
    setLoadMoreError("");
    setError("");
    setNotice("");
    setBusy(false);
    setNowMs(Date.now());
    const tracker = writeTrackerRef.current;
    return () => {
      scopeGenRef.current += 1;
      loadGenRef.current += 1;
      loadAbortRef.current?.abort();
      loadAbortRef.current = null;
      loadMoreLockRef.current = false;
      actionLockRef.current = false;
      tracker?.clear();
    };
  }, [base, role]);

  useEffect(() => {
    if (denied || !canRead || connections.length === 0) return;
    const syncClock = () => setNowMs(Date.now());
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncClock();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", syncClock);
    const delay = nextChannelExpiryDelayMs(connections, nowMs, 60_000);
    const timer =
      delay !== null ? window.setTimeout(syncClock, delay) : undefined;
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", syncClock);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [connections, denied, canRead, nowMs]);

  const handleDenial = useCallback((err: unknown) => {
    if (!isWorkspaceAccessDenial(err)) return false;
    // Invalidate overlapping reads and writes, including pending OAuth redirects.
    scopeGenRef.current += 1;
    loadGenRef.current += 1;
    loadAbortRef.current?.abort();
    loadAbortRef.current = null;
    loadMoreLockRef.current = false;
    actionLockRef.current = false;
    setConnections([]);
    setDirectoryTotals(null);
    setNextCursor(null);
    setHasMore(false);
    setLoadingMore(false);
    setLoadMoreError("");
    setStaleAfterWrite(false);
    setHealthFilter("ALL");
    setNotice("");
    setDenied(true);
    setLoading(false);
    setBusy(false);
    setError(accessDenialMessage(err, "social"));
    headingRef.current?.focus();
    return true;
  }, []);

  const load = useCallback(
    async (options?: {
      hideOnError?: boolean;
      fromRetry?: boolean;
    }): Promise<boolean> => {
      const scopeGen = scopeGenRef.current;
      const reqGen = ++loadGenRef.current;
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;
      loadMoreLockRef.current = false;
      const reqBase = base;
      const reqRole = role;
      const reqOrgId = expectedOrgId;
      const isManualRetry = Boolean(options?.fromRetry);
      setNextCursor(null);
      setHasMore(false);
      setLoadingMore(false);
      setLoadMoreError("");
      if (!canRead) {
        setConnections([]);
        setDirectoryTotals(null);
        setStaleAfterWrite(false);
        setLoading(false);
        return false;
      }
      if (!reqOrgId) {
        setConnections([]);
        setDirectoryTotals(null);
        setStaleAfterWrite(false);
        setLoading(false);
        setError("Workspace identity is invalid. Reload and try again.");
        return false;
      }
      setError("");
      setLoading(true);
      try {
        const next = await api(
          buildSocialDirectoryPath(reqBase, {
            take: SOCIAL_DIRECTORY_PAGE_SIZE,
          }),
          "GET",
          undefined,
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          scopeGen !== scopeGenRef.current ||
          reqGen !== loadGenRef.current ||
          reqBase !== activeBaseRef.current ||
          reqRole !== activeRoleRef.current
        ) {
          return false;
        }
        const page = parseSocialChannelDirectoryPage(next, reqOrgId, {
          expectedTake: SOCIAL_DIRECTORY_PAGE_SIZE,
        });
        setNowMs(Date.now());
        setConnections(page.items);
        setDirectoryTotals({
          totalCount: page.totalCount,
          nonRevokedCount: page.nonRevokedCount,
          locallyEligibleCount: page.locallyEligibleCount,
          evaluatedAt: page.evaluatedAt,
        });
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
        setStaleAfterWrite(false);
        setError("");
        if (isManualRetry) {
          requestAnimationFrame(() => headingRef.current?.focus());
        }
        return true;
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err as { name?: unknown })?.name === "AbortError" ||
          scopeGen !== scopeGenRef.current ||
          reqGen !== loadGenRef.current ||
          reqBase !== activeBaseRef.current ||
          reqRole !== activeRoleRef.current
        ) {
          return false;
        }
        if (handleDenial(err)) return false;
        setConnections([]);
        setDirectoryTotals(null);
        setNextCursor(null);
        setHasMore(false);
        if (options?.hideOnError) {
          // After a confirmed or uncertain revocation, never leave stale
          // pre-revocation rows or actionable revoke buttons on screen if the
          // refresh fails.
          setStaleAfterWrite(true);
        }
        setError(
          sanitizeSocialMessage(
            (err as Error).message,
            "Could not load channel connections. Please try again.",
            SOCIAL_SAFE_ERRORS,
          ),
        );
        return false;
      } finally {
        if (loadAbortRef.current === controller) {
          loadAbortRef.current = null;
        }
        if (
          scopeGen === scopeGenRef.current &&
          reqGen === loadGenRef.current &&
          reqBase === activeBaseRef.current &&
          reqRole === activeRoleRef.current
        ) {
          setLoading(false);
        }
      }
    },
    [base, role, canRead, expectedOrgId, handleDenial],
  );

  const loadMore = useCallback(async () => {
    if (
      denied ||
      !canRead ||
      !expectedOrgId ||
      !hasMore ||
      !nextCursor ||
      loading ||
      busy ||
      loadMoreLockRef.current
    ) {
      return;
    }
    loadMoreLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqGen = loadGenRef.current;
    const reqBase = base;
    const reqRole = role;
    const reqOrgId = expectedOrgId;
    const cursorToUse = nextCursor;
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoadingMore(true);
    setLoadMoreError("");
    try {
      const next = await api(
        buildSocialDirectoryPath(reqBase, {
          take: SOCIAL_DIRECTORY_PAGE_SIZE,
          cursor: cursorToUse,
        }),
        "GET",
        undefined,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current
      ) {
        return;
      }
      const page = parseSocialChannelDirectoryPage(next, reqOrgId, {
        expectedTake: SOCIAL_DIRECTORY_PAGE_SIZE,
      });
      setNowMs(Date.now());
      let mergedRows: SocialConnectionItem[];
      try {
        mergedRows = mergeUniqueChannels(
          connectionsRef.current,
          page.items,
          reqOrgId,
          { requireNewRowWhenNonEmpty: true },
        ).merged;
      } catch {
        setNextCursor(null);
        setHasMore(false);
        setLoadMoreError(
          "Channel pagination returned invalid or repeated entries. Refresh channels to reload from page 1.",
        );
        return;
      }
      connectionsRef.current = mergedRows;
      setConnections(mergedRows);
      setDirectoryTotals({
        totalCount: page.totalCount,
        nonRevokedCount: page.nonRevokedCount,
        locallyEligibleCount: page.locallyEligibleCount,
        evaluatedAt: page.evaluatedAt,
      });
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
      if (!page.hasMore) {
        requestAnimationFrame(() => headingRef.current?.focus());
      } else {
        requestAnimationFrame(() => loadMoreBtnRef.current?.focus());
      }
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err as { name?: unknown })?.name === "AbortError" ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current
      ) {
        return;
      }
      if (handleDenial(err)) return;
      if (isInvalidChannelCursorError(err)) {
        setNextCursor(null);
        setHasMore(false);
        setLoadMoreError(
          "The channel list changed while paging. Refresh channels to load the latest list.",
        );
      } else {
        setLoadMoreError(
          sanitizeSocialMessage(
            (err as Error).message,
            "Could not load additional channels. Loaded rows are preserved; retry or refresh.",
            SOCIAL_SAFE_ERRORS,
          ),
        );
      }
    } finally {
      if (loadAbortRef.current === controller) {
        loadAbortRef.current = null;
      }
      if (
        scopeGen === scopeGenRef.current &&
        reqGen === loadGenRef.current &&
        reqBase === activeBaseRef.current &&
        reqRole === activeRoleRef.current
      ) {
        loadMoreLockRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [
    base,
    busy,
    canRead,
    denied,
    expectedOrgId,
    handleDenial,
    hasMore,
    loading,
    nextCursor,
    role,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  async function authorize() {
    if (denied || !canManage || actionLockRef.current) return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const reqRole = role;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api(
        reqBase + "/social-connections/youtube/authorize",
        "POST",
      );
      releaseWrite();
      if (
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current
      ) {
        return;
      }
      const safeUrl = validateYoutubeAuthorizationUrl(result?.authorizationUrl);
      if (!safeUrl) {
        setError(
          "Authorization could not be started because the redirect URL was invalid.",
        );
        actionLockRef.current = false;
        setBusy(false);
        return;
      }
      window.location.assign(safeUrl);
    } catch (err) {
      releaseWrite();
      if (
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current &&
        reqRole === activeRoleRef.current
      ) {
        if (handleDenial(err)) return;
        setError(
          sanitizeSocialMessage(
            (err as Error).message,
            "Could not start YouTube authorization. Please try again.",
            SOCIAL_SAFE_ERRORS,
          ),
        );
        actionLockRef.current = false;
        setBusy(false);
      }
    } finally {
      releaseWrite();
    }
  }

  async function revoke(connection: SocialConnectionItem) {
    if (denied || !canManage || actionLockRef.current) return;
    if (
      !window.confirm(
        `Disconnect ${connection.accountLabel} and revoke its Google grant? Pending submissions will be blocked.`,
      )
    ) {
      return;
    }
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const reqRole = role;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    let failure = "";
    let confirmedRevoke = false;
    let uncertainRevoke = false;
    try {
      const result = await api(
        reqBase + `/social-connections/${connection.id}/revoke-provider`,
        "POST",
      );
      releaseWrite();
      if (
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current
      ) {
        return;
      }
      confirmedRevoke = true;
      setNotice(
        result?.providerRevocation === "CONFIRMED"
          ? "Google grant revocation confirmed."
          : "Local connection blocked; provider revocation remains unconfirmed.",
      );
    } catch (err) {
      releaseWrite();
      if (
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current ||
        handleDenial(err)
      ) {
        return;
      }
      if (isSocialConnectionMissing(err)) {
        failure =
          "This channel connection is no longer available. The list has been refreshed.";
      } else {
        uncertainRevoke = isUncertainRevokeError(err);
        failure = sanitizeSocialMessage(
          (err as Error).message,
          "Could not revoke this connection. Please try again.",
          SOCIAL_SAFE_ERRORS,
        );
      }
    } finally {
      releaseWrite();
      if (
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current &&
        reqRole === activeRoleRef.current
      ) {
        const refreshed = await load({
          hideOnError: confirmedRevoke || uncertainRevoke,
        });
        if (
          scopeGen === scopeGenRef.current &&
          reqBase === activeBaseRef.current &&
          reqRole === activeRoleRef.current
        ) {
          if (failure) {
            setError(
              uncertainRevoke && !refreshed
                ? "Revocation outcome could not be confirmed and the channel list could not be refreshed. Retry loading before taking another action."
                : failure,
            );
          } else if (confirmedRevoke && !refreshed) {
            setError(
              "Connection state changed, but the channel list could not be refreshed. Retry loading before taking another action.",
            );
          }
          actionLockRef.current = false;
          setBusy(false);
        }
      }
    }
  }

  const classified = useMemo(
    () =>
      connections.map((connection) => ({
        connection,
        health: classifyChannelHealth(connection, nowMs),
      })),
    [connections, nowMs],
  );
  const summary = useMemo(
    () => summarizeChannelHealth(connections, nowMs),
    [connections, nowMs],
  );
  const visibleEntries = useMemo(
    () =>
      classified.filter((entry) =>
        matchesChannelHealthFilter(entry.health, healthFilter),
      ),
    [classified, healthFilter],
  );

  function resetFilter() {
    setHealthFilter("ALL");
    if (hasMore || nextCursor) {
      void load();
    }
    requestAnimationFrame(() => filterSelectRef.current?.focus());
  }

  return (
    <section
      className={`panel social-panel ${styles.panel}`}
      aria-label="YouTube connections"
      aria-busy={loading || busy}
    >
      <div className={`social-panel-heading ${styles.headingRow}`}>
        <div>
          <h2 ref={headingRef} tabIndex={-1} className={styles.heading}>
            YouTube channels
          </h2>
          <p>
            Connect an owned channel for review. An account connection does not
            publish a video.
          </p>
        </div>
        {canRead && !denied && (
          <div className={styles.actions}>
            <button
              className="button"
              type="button"
              disabled={busy || loading}
              onClick={() => void load()}
            >
              Refresh channels
            </button>
            {canManage && (
              <button
                className="button primary"
                type="button"
                disabled={busy}
                onClick={() => void authorize()}
              >
                Connect or reconnect YouTube
              </button>
            )}
          </div>
        )}
      </div>
      {notice && (
        <div className="inline-notice" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className={styles.alertBox}>
          <p className={`alert error ${styles.alertText}`} role="alert">
            {error}
          </p>
          {canRead && !denied && (
            <div className={styles.retryRow}>
              <button
                className="button"
                type="button"
                disabled={busy || loading}
                onClick={() => void load({ fromRetry: true })}
              >
                Retry loading channels
              </button>
            </div>
          )}
        </div>
      )}
      {denied ? null : !canRead ? (
        <p>
          Only workspace owners, admins, editors and creators can view connected
          accounts.
        </p>
      ) : loading ? (
        <p className="page-loading" role="status">
          Loading channel status…
        </p>
      ) : staleAfterWrite ? (
        <p role="status">
          Channel rows are hidden until the refreshed list loads. No action was
          repeated.
        </p>
      ) : connections.length === 0 ? (
        error ? null : (
          <p>No YouTube channel is connected to this workspace.</p>
        )
      ) : (
        <>
          <div
            className={styles.summaryBar}
            role="region"
            aria-label="Channel health summary"
          >
            <ul className={styles.summaryCounts}>
              <li className="pill">
                {hasMore
                  ? `Loaded: ${summary.total}`
                  : `Total: ${summary.total}`}
              </li>
              {directoryTotals && hasMore && (
                <>
                  <li className="pill">
                    Directory total: {directoryTotals.totalCount}
                  </li>
                  <li className="pill">
                    Linked (directory): {directoryTotals.nonRevokedCount}
                  </li>
                  <li className="pill">
                    Locally eligible (directory):{" "}
                    {directoryTotals.locallyEligibleCount}
                  </li>
                </>
              )}
              <li className="pill">
                Needs attention: {summary.needsAttention}
              </li>
              <li className="pill">
                Locally eligible: {summary.locallyEligible}
              </li>
              {summary.byState.REVOKED > 0 && (
                <li className="pill">
                  Disconnected: {summary.byState.REVOKED}
                </li>
              )}
              {summary.byState.REFRESH_UNCERTAIN > 0 && (
                <li className="pill">
                  Refresh uncertain: {summary.byState.REFRESH_UNCERTAIN}
                </li>
              )}
              {summary.byState.GRANT_EXPIRED > 0 && (
                <li className="pill">
                  Grant expired: {summary.byState.GRANT_EXPIRED}
                </li>
              )}
              {summary.byState.ACCESS_TOKEN_EXPIRED > 0 && (
                <li className="pill">
                  Access token expired: {summary.byState.ACCESS_TOKEN_EXPIRED}
                </li>
              )}
              {summary.byState.MISSING_UPLOAD_SCOPE > 0 && (
                <li className="pill">
                  Missing upload permission:{" "}
                  {summary.byState.MISSING_UPLOAD_SCOPE}
                </li>
              )}
              {summary.byState.UNSUPPORTED_PROVIDER > 0 && (
                <li className="pill">
                  Unsupported provider: {summary.byState.UNSUPPORTED_PROVIDER}
                </li>
              )}
            </ul>
            <p className={styles.summaryDisclaimer}>
              Read-only local metadata check. Never confirms live provider
              availability, active grant validity, or successful upload.
            </p>
            {hasMore && directoryTotals && (
              <p className={styles.partialNotice} role="status">
                Showing {connections.length} of {directoryTotals.totalCount}{" "}
                channels. Health breakdown and filter below cover loaded
                channels only.
              </p>
            )}
            <div className={styles.filterRow}>
              <div className={styles.filterField}>
                <label htmlFor={filterSelectId}>Health status filter</label>
                <select
                  id={filterSelectId}
                  ref={filterSelectRef}
                  value={healthFilter}
                  disabled={busy}
                  onChange={(event) => {
                    setHealthFilter(event.target.value as ChannelHealthFilter);
                    if (hasMore || nextCursor) {
                      void load();
                    }
                  }}
                >
                  <option value="ALL">All channels ({summary.total})</option>
                  <option value="NEEDS_ATTENTION">
                    Needs attention ({summary.needsAttention})
                  </option>
                  <option value="LOCALLY_ELIGIBLE">
                    Locally eligible for review ({summary.locallyEligible})
                  </option>
                  <option value="REVOKED">
                    Disconnected ({summary.byState.REVOKED})
                  </option>
                  <option value="REFRESH_UNCERTAIN">
                    Refresh uncertain ({summary.byState.REFRESH_UNCERTAIN})
                  </option>
                  <option value="GRANT_EXPIRED">
                    Grant expired ({summary.byState.GRANT_EXPIRED})
                  </option>
                  <option value="ACCESS_TOKEN_EXPIRED">
                    Access token expired ({summary.byState.ACCESS_TOKEN_EXPIRED}
                    )
                  </option>
                  <option value="MISSING_UPLOAD_SCOPE">
                    Upload permission missing (
                    {summary.byState.MISSING_UPLOAD_SCOPE})
                  </option>
                  <option value="UNSUPPORTED_PROVIDER">
                    Unsupported provider ({summary.byState.UNSUPPORTED_PROVIDER}
                    )
                  </option>
                </select>
              </div>
              {healthFilter !== "ALL" && (
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={resetFilter}
                >
                  Reset filter
                </button>
              )}
            </div>
          </div>

          {visibleEntries.length === 0 ? (
            <div className={styles.emptyFilterBox} role="status">
              <p>No connected channels match the selected health filter.</p>
              <div className={styles.retryRow}>
                <button className="button" type="button" onClick={resetFilter}>
                  Show all channels
                </button>
              </div>
            </div>
          ) : (
            visibleEntries.map(({ connection, health }) => {
              const youtubeProvider = isSupportedYoutubeProvider(
                connection.provider,
              );
              const revoked = health.state === "REVOKED";
              return (
                <div
                  className={`social-account ${styles.accountRow}`}
                  key={connection.id}
                >
                  <div className={styles.accountInfo}>
                    <b className={styles.accountLabel}>
                      {connection.accountLabel}
                    </b>
                    <small className={styles.accountMeta}>
                      {youtubeProvider
                        ? `YouTube channel ${connection.externalAccountId}`
                        : `${connection.provider} account ${connection.externalAccountId}`}
                    </small>
                    <span className={`pill ${styles.statusPill}`}>
                      {health.label}
                    </span>
                    <p className={styles.reasonText}>{health.reason}</p>
                  </div>
                  {canManage && youtubeProvider && (
                    <button
                      className="button"
                      type="button"
                      disabled={busy}
                      onClick={() => void revoke(connection)}
                    >
                      {revoked
                        ? "Confirm provider revocation"
                        : "Disconnect and revoke"}
                    </button>
                  )}
                </div>
              );
            })
          )}
          {loadMoreError && (
            <div className={styles.alertBox}>
              <p className={`alert error ${styles.alertText}`} role="alert">
                {loadMoreError}
              </p>
              {hasMore && nextCursor && (
                <div className={styles.retryRow}>
                  <button
                    className="button"
                    type="button"
                    disabled={busy || loadingMore}
                    onClick={() => void loadMore()}
                  >
                    Retry loading more channels
                  </button>
                </div>
              )}
            </div>
          )}

          {hasMore && nextCursor && directoryTotals && (
            <div className={styles.paginationRow}>
              <button
                ref={loadMoreBtnRef}
                className="button"
                type="button"
                disabled={busy || loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore
                  ? "Loading more channels…"
                  : `Load more channels (${connections.length} of ${directoryTotals.totalCount})`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
