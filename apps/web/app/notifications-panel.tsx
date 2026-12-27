"use client";

import { readProtectedSnapshot } from "./protected-snapshot";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ArrowLeft,
  Bell,
  Check,
  LoaderCircle,
  RotateCcw,
  Settings2,
  ShieldAlert,
  X,
} from "lucide-react";
import { api } from "./api-client";
import WorkspaceAlertsView from "./workspace-alerts";
import {
  notificationStreamRetryDelay,
  notificationStreamRetryDelayForHint,
} from "./notifications-stream";
import { COMMON_SAFE_UI_ERRORS } from "./workspace-switch-guards";

type Notification = {
  id: string;
  type: string;
  category: string;
  title: string;
  body: string;
  link?: string | null;
  data?: Record<string, unknown> | null;
  readAt?: string | null;
  createdAt: string;
};

type NotificationCategory =
  | "RENDER"
  | "PUBLISH"
  | "AI"
  | "BILLING"
  | "APPROVAL"
  | "CONTENT"
  | "ANALYTICS";

type NotificationCategoryFilter = "ALL" | NotificationCategory;

const NOTIFICATION_PAGE_SIZE = 20;
const NOTIFICATION_FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

const NOTIFICATION_CATEGORIES = [
  {
    value: "RENDER",
    label: "Render updates",
    description: "Completed, failed, or canceled video renders.",
  },
  {
    value: "PUBLISH",
    label: "Publishing updates",
    description: "Successful and failed publication attempts.",
  },
  {
    value: "AI",
    label: "AI generation updates",
    description: "Failures from asynchronous AI generation jobs.",
  },
  {
    value: "BILLING",
    label: "Billing updates",
    description: "Low credits, payment failures, and subscription changes.",
  },
  {
    value: "APPROVAL",
    label: "Approval updates",
    description: "Policy and scheduling approvals that need attention.",
  },
  {
    value: "CONTENT",
    label: "Content updates",
    description: "Content revisions ready for review.",
  },
  {
    value: "ANALYTICS",
    label: "Analytics updates",
    description: "Accepted Growth experiment recommendations.",
  },
] as const;

const EMPTY_UNREAD_BY_CATEGORY: Record<NotificationCategory, number> = {
  RENDER: 0,
  PUBLISH: 0,
  AI: 0,
  BILLING: 0,
  APPROVAL: 0,
  CONTENT: 0,
  ANALYTICS: 0,
};

const SAFE_NOTIFICATION_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Notification not found.",
  "You cannot access this notification.",
]);

const UNSAFE_NOTIFICATION_ERROR_PATTERN =
  /\b(?:bearer|sk-|aiza|ya29\.|x-amz-|req_|stack|trace|token|secret|password|cipher|prisma|postgres|sql|redis|exception|econn|etimedout|api[_-]?key|oauth|private[_-]?key|upstream)\b|https?:\/\/|[\r\n]|[A-Za-z]:\\|\/(?:var|usr|home|app|tmp)\//i;

function sanitizeNotificationError(message: unknown, fallback: string): string {
  if (typeof message !== "string") return fallback;
  const trimmed = message.trim();
  if (!trimmed) return fallback;
  if (SAFE_NOTIFICATION_ERRORS.has(trimmed)) return trimmed;
  if (trimmed.length > 160 || UNSAFE_NOTIFICATION_ERROR_PATTERN.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

function relativeTime(value: string) {
  const age = Date.now() - new Date(value).getTime();
  const minutes = Math.max(0, Math.round(age / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

export default function NotificationsPanel({
  base,
  disabled = false,
  onOpenNotification,
}: {
  base: string;
  disabled?: boolean;
  onOpenNotification?: (notification: Notification) => void;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadByCategory, setUnreadByCategory] = useState(
    EMPTY_UNREAD_BY_CATEGORY,
  );
  const [feedUnreadCount, setFeedUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [categoryFilter, setCategoryFilter] =
    useState<NotificationCategoryFilter>("ALL");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [totalMatching, setTotalMatching] = useState(0);
  const [retryLoadMore, setRetryLoadMore] = useState<number | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [mutedCategories, setMutedCategories] = useState<string[]>([]);
  const [savedMutedCategories, setSavedMutedCategories] = useState<string[]>(
    [],
  );
  const [preferencesLoading, setPreferencesLoading] = useState(false);
  const [preferencesBusy, setPreferencesBusy] = useState(false);
  const [preferencesError, setPreferencesError] = useState("");
  const [preferencesNotice, setPreferencesNotice] = useState("");
  const [streamState, setStreamState] = useState<
    "connecting" | "live" | "reconnecting" | "fallback"
  >(disabled ? "fallback" : "connecting");
  const generation = useRef(0);
  const preferencesGeneration = useRef(0);
  const fetchControllerRef = useRef<AbortController | null>(null);
  const streamRef = useRef<EventSource | null>(null);
  const streamRetryRef = useRef<number | null>(null);
  const streamAttemptRef = useRef(0);
  const accessDeniedRef = useRef(false);
  const categoryFilterRef = useRef<NotificationCategoryFilter>("ALL");
  const unreadOnlyRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const itemsRef = useRef<Notification[]>([]);
  const nextFocusTargetRef = useRef<{
    fallbackIndex: number;
    removedId: string;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const unreadToggleRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const dialogId = useId();
  const dialogTitleId = useId();
  const unreadToggleId = useId();
  itemsRef.current = items;

  const stopStream = useCallback(() => {
    if (streamRetryRef.current !== null) {
      window.clearTimeout(streamRetryRef.current);
      streamRetryRef.current = null;
    }
    streamRef.current?.close();
    streamRef.current = null;
  }, []);

  const clearProtectedNotifications = useCallback(
    (message: string) => {
      accessDeniedRef.current = true;
      setAccessDenied(true);
      fetchControllerRef.current?.abort();
      fetchControllerRef.current = null;
      generation.current++;
      preferencesGeneration.current++;
      stopStream();
      setStreamState("fallback");
      setItems([]);
      setUnreadCount(0);
      setUnreadByCategory(EMPTY_UNREAD_BY_CATEGORY);
      setFeedUnreadCount(0);
      setTotalMatching(0);
      setHasMore(false);
      setRetryLoadMore(null);
      setMutedCategories([]);
      setSavedMutedCategories([]);
      setPreferencesOpen(false);
      setAlertsOpen(false);
      setPreferencesError("");
      setPreferencesNotice("");
      setLoading(false);
      loadingMoreRef.current = false;
      setLoadingMore(false);
      setError(message);
    },
    [stopStream],
  );

  const preferencesDirty =
    mutedCategories.join("\u0000") !== savedMutedCategories.join("\u0000");

  const load = useCallback(
    async (
      signal?: AbortSignal,
      options: {
        category?: NotificationCategoryFilter;
        unreadOnly?: boolean;
        skip?: number;
        take?: number;
        append?: boolean;
      } = {},
    ) => {
      if (accessDeniedRef.current) return;
      if (!signal) {
        fetchControllerRef.current?.abort();
      }
      const ownedController = signal ? null : new AbortController();
      if (ownedController) fetchControllerRef.current = ownedController;
      const effectiveSignal = signal ?? ownedController?.signal;
      const generationId = ++generation.current;
      const category = options.category ?? categoryFilterRef.current;
      const onlyUnread = options.unreadOnly ?? unreadOnlyRef.current;
      const skip = options.skip ?? 0;
      const take = Math.max(
        1,
        Math.min(100, options.take ?? NOTIFICATION_PAGE_SIZE),
      );
      const query = new URLSearchParams({
        take: String(take),
        skip: String(skip),
      });
      if (category !== "ALL") query.set("category", category);
      if (onlyUnread) query.set("unreadOnly", "true");
      try {
        const [result, summary] = await readProtectedSnapshot([
          api(
            `${base}/notifications?${query.toString()}`,
            "GET",
            undefined,
            effectiveSignal,
          ),
          api(
            `${base}/notifications/summary`,
            "GET",
            undefined,
            effectiveSignal,
          ),
        ]);
        if (
          effectiveSignal?.aborted ||
          generationId !== generation.current ||
          accessDeniedRef.current
        ) {
          return;
        }
        const rawItems: Notification[] = Array.isArray(result.items)
          ? result.items
          : [];
        const total =
          typeof result.total === "number" && Number.isFinite(result.total)
            ? Math.max(0, result.total)
            : rawItems.length;
        setItems((current) => {
          const combined = options.append
            ? [...current, ...rawItems]
            : rawItems;
          const seen = new Set<string>();
          return combined.filter((item) => {
            if (!item?.id || seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
          });
        });
        setTotalMatching(total);
        setUnreadCount(summary.totalUnread || 0);
        setUnreadByCategory({
          ...EMPTY_UNREAD_BY_CATEGORY,
          ...Object.fromEntries(
            Object.entries(summary.byCategory ?? {}).map(([key, value]) => [
              key,
              Number(value) || 0,
            ]),
          ),
        } as Record<NotificationCategory, number>);
        setFeedUnreadCount(
          category === "ALL"
            ? summary.totalUnread || 0
            : result.unreadCount || 0,
        );
        setHasMore(skip + rawItems.length < total);
        setRetryLoadMore(null);
        setError("");
      } catch (cause) {
        if (
          effectiveSignal?.aborted ||
          (cause as Error).name === "AbortError" ||
          generationId !== generation.current ||
          accessDeniedRef.current
        ) {
          return;
        }
        const status = (cause as { status?: number })?.status ?? 0;
        if (status === 401 || status === 403 || status === 404) {
          clearProtectedNotifications(
            status === 401
              ? "Your session is no longer authorized. Notifications were cleared."
              : "Notifications are not available in this workspace.",
          );
          return;
        }
        if (options.append) {
          setRetryLoadMore(skip);
        }
        setError(
          sanitizeNotificationError(
            (cause as Error).message,
            "Unable to load notifications. Please try again.",
          ),
        );
      } finally {
        if (ownedController && fetchControllerRef.current === ownedController) {
          fetchControllerRef.current = null;
        }
        if (generationId === generation.current) setLoading(false);
        if (options.append && generationId === generation.current) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      }
    },
    [base, clearProtectedNotifications],
  );

  const loadMore = useCallback(
    (explicitSkip?: number) => {
      if (
        accessDeniedRef.current ||
        loading ||
        loadingMore ||
        (!hasMore && explicitSkip === undefined)
      ) {
        return;
      }
      const targetSkip = explicitSkip ?? items.length;
      loadingMoreRef.current = true;
      setLoadingMore(true);
      setRetryLoadMore(null);
      void load(undefined, {
        category: categoryFilterRef.current,
        unreadOnly: unreadOnlyRef.current,
        skip: targetSkip,
        append: true,
      });
    },
    [hasMore, items.length, load, loading, loadingMore],
  );

  useEffect(() => {
    const controller = new AbortController();
    accessDeniedRef.current = false;
    setAccessDenied(false);
    setLoading(true);
    setItems([]);
    setUnreadCount(0);
    setUnreadByCategory(EMPTY_UNREAD_BY_CATEGORY);
    setFeedUnreadCount(0);
    setTotalMatching(0);
    setRetryLoadMore(null);
    setCategoryFilter("ALL");
    categoryFilterRef.current = "ALL";
    setUnreadOnly(false);
    unreadOnlyRef.current = false;
    setHasMore(false);
    setPreferencesOpen(false);
    setAlertsOpen(false);
    setMutedCategories([]);
    setSavedMutedCategories([]);
    setPreferencesError("");
    setPreferencesNotice("");
    setStreamState(disabled ? "fallback" : "connecting");
    streamAttemptRef.current = 0;
    void load(controller.signal, { category: "ALL", unreadOnly: false });
    let disposed = false;
    // A live update can supersede the acknowledgement read. Reconcile the
    // loaded window from the beginning, within the API's 100-row limit.
    const refreshWindow = () => {
      if (disposed || loadingMoreRef.current || accessDeniedRef.current) return;
      void load(undefined, {
        take: Math.min(
          100,
          Math.max(NOTIFICATION_PAGE_SIZE, itemsRef.current.length),
        ),
      });
    };
    const timer = window.setInterval(refreshWindow, 60000);
    const clearRetry = () => {
      if (streamRetryRef.current !== null) {
        window.clearTimeout(streamRetryRef.current);
        streamRetryRef.current = null;
      }
    };
    const closeStream = () => {
      streamRef.current?.close();
      streamRef.current = null;
    };
    const connectStream = () => {
      streamRetryRef.current = null;
      if (
        disposed ||
        disabled ||
        accessDeniedRef.current ||
        typeof window.EventSource !== "function"
      ) {
        setStreamState("fallback");
        return;
      }
      setStreamState(streamAttemptRef.current ? "reconnecting" : "connecting");
      const source = new window.EventSource(
        `/api${base}/notifications/stream`,
        { withCredentials: true },
      );
      streamRef.current = source;
      source.onopen = () => {
        streamRetryRef.current = null;
        streamAttemptRef.current = 0;
        setStreamState("live");
      };
      source.addEventListener("notification", (event) => {
        try {
          JSON.parse((event as MessageEvent).data);
          if (streamRef.current === source) refreshWindow();
        } catch {
          setStreamState("fallback");
        }
      });
      const scheduleReconnect = (retryAfterMs?: unknown) => {
        if (disposed || accessDeniedRef.current || streamRef.current !== source)
          return;
        source.close();
        streamRef.current = null;
        const attempt = streamAttemptRef.current++;
        setStreamState("reconnecting");
        clearRetry();
        streamRetryRef.current = window.setTimeout(
          connectStream,
          retryAfterMs === undefined
            ? notificationStreamRetryDelay(attempt)
            : notificationStreamRetryDelayForHint(retryAfterMs, attempt),
        );
      };
      source.addEventListener("notification-error", (event) => {
        let retryAfterMs: unknown;
        try {
          const data = JSON.parse((event as MessageEvent).data);
          retryAfterMs = data?.retryAfterMs;
        } catch {
          retryAfterMs = undefined;
        }
        scheduleReconnect(retryAfterMs);
      });
      source.onerror = () => scheduleReconnect();
    };
    connectStream();
    return () => {
      disposed = true;
      controller.abort();
      fetchControllerRef.current?.abort();
      fetchControllerRef.current = null;
      generation.current++;
      loadingMoreRef.current = false;
      preferencesGeneration.current++;
      window.clearInterval(timer);
      clearRetry();
      closeStream();
    };
  }, [base, disabled, load]);

  useEffect(() => {
    const pending = nextFocusTargetRef.current;
    if (!pending || !open) return;
    nextFocusTargetRef.current = null;
    if (items.length === 0) {
      unreadToggleRef.current?.focus();
      return;
    }
    const targetIdx = Math.min(pending.fallbackIndex, items.length - 1);
    const targetId = items[targetIdx]?.id;
    const targetButton = targetId
      ? dialogRef.current?.querySelector<HTMLButtonElement>(
          `[data-notification-id="${targetId}"]`,
        )
      : null;
    if (targetButton) targetButton.focus();
    else unreadToggleRef.current?.focus();
  }, [items, open]);

  useEffect(() => {
    if (!open) return;
    closeButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setPreferencesOpen(false);
        setAlertsOpen(false);
        setOpen(false);
        window.requestAnimationFrame(() => triggerRef.current?.focus());
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(NOTIFICATION_FOCUSABLE_SELECTOR),
      ).filter((element) => !element.hidden && element.getClientRects().length);
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!active || !dialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  function changeCategoryFilter(next: NotificationCategoryFilter) {
    categoryFilterRef.current = next;
    setCategoryFilter(next);
    setItems([]);
    setFeedUnreadCount(0);
    setTotalMatching(0);
    setHasMore(false);
    setRetryLoadMore(null);
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setLoading(true);
    void load(undefined, {
      category: next,
      unreadOnly: unreadOnlyRef.current,
      skip: 0,
    });
  }

  function toggleUnreadOnly(next: boolean) {
    unreadOnlyRef.current = next;
    setUnreadOnly(next);
    setItems([]);
    setTotalMatching(0);
    setHasMore(false);
    setRetryLoadMore(null);
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setLoading(true);
    void load(undefined, {
      category: categoryFilterRef.current,
      unreadOnly: next,
      skip: 0,
    });
  }

  const loadPreferences = useCallback(
    async (signal?: AbortSignal) => {
      const generationId = ++preferencesGeneration.current;
      setPreferencesLoading(true);
      setPreferencesError("");
      try {
        const result = await api(
          `${base}/notifications/preferences`,
          "GET",
          undefined,
          signal,
        );
        if (generationId !== preferencesGeneration.current) return;
        const next = Array.isArray(result.mutedCategories)
          ? NOTIFICATION_CATEGORIES.map((category) => category.value).filter(
              (category) => result.mutedCategories.includes(category),
            )
          : [];
        setMutedCategories(next);
        setSavedMutedCategories(next);
      } catch (cause) {
        if ((cause as Error).name === "AbortError") return;
        if (generationId === preferencesGeneration.current) {
          setPreferencesError((cause as Error).message);
        }
      } finally {
        if (generationId === preferencesGeneration.current) {
          setPreferencesLoading(false);
        }
      }
    },
    [base],
  );

  function openPreferences() {
    setPreferencesOpen(true);
    setPreferencesNotice("");
    void loadPreferences();
  }

  function closePreferences() {
    setMutedCategories(savedMutedCategories);
    setPreferencesError("");
    setPreferencesNotice("");
    setPreferencesOpen(false);
  }

  function toggleCategory(category: string) {
    setPreferencesNotice("");
    setMutedCategories((current) =>
      current.includes(category)
        ? current.filter((value) => value !== category)
        : [...current, category],
    );
  }

  async function savePreferences() {
    setPreferencesBusy(true);
    setPreferencesError("");
    setPreferencesNotice("");
    const next = NOTIFICATION_CATEGORIES.map(
      (category) => category.value,
    ).filter((category) => mutedCategories.includes(category));
    try {
      const result = await api(`${base}/notifications/preferences`, "PUT", {
        mutedCategories: next,
      });
      const saved = Array.isArray(result.mutedCategories)
        ? result.mutedCategories
        : next;
      setMutedCategories(saved);
      setSavedMutedCategories(saved);
      setPreferencesNotice("Notification preferences saved.");
      setLoading(true);
      await load(undefined, {
        category: categoryFilterRef.current,
        unreadOnly: unreadOnlyRef.current,
      });
    } catch (cause) {
      setPreferencesError((cause as Error).message);
    } finally {
      setPreferencesBusy(false);
    }
  }

  async function setRead(
    notification: Notification,
    read: boolean,
    options?: { skipFocusRestore?: boolean },
  ): Promise<boolean> {
    if (accessDeniedRef.current) return false;
    setBusyId(notification.id);
    setError("");
    const currentIndex = itemsRef.current.findIndex(
      (item) => item.id === notification.id,
    );
    const loadedCount = itemsRef.current.length;
    try {
      const updated = await api(
        `${base}/notifications/${notification.id}/${read ? "read" : "unread"}`,
        "POST",
      );
      if (accessDeniedRef.current) return false;
      if (read && unreadOnlyRef.current) {
        if (!options?.skipFocusRestore && currentIndex >= 0) {
          nextFocusTargetRef.current = {
            fallbackIndex: currentIndex,
            removedId: notification.id,
          };
        }
        const refreshTake = Math.min(
          100,
          Math.max(
            NOTIFICATION_PAGE_SIZE,
            Math.ceil(Math.max(1, loadedCount) / NOTIFICATION_PAGE_SIZE) *
              NOTIFICATION_PAGE_SIZE,
          ),
        );
        await load(undefined, {
          category: categoryFilterRef.current,
          unreadOnly: true,
          skip: 0,
          take: refreshTake,
        });
      } else {
        setItems((current) =>
          current.map((item) =>
            item.id === notification.id
              ? { ...item, readAt: updated.readAt }
              : item,
          ),
        );
        await load(undefined, {
          category: categoryFilterRef.current,
          unreadOnly: unreadOnlyRef.current,
          skip: 0,
          take: Math.min(100, Math.max(NOTIFICATION_PAGE_SIZE, loadedCount)),
        });
      }
      return true;
    } catch (cause) {
      const status = (cause as { status?: number })?.status ?? 0;
      if (status === 401 || status === 403) {
        clearProtectedNotifications(
          status === 401
            ? "Your session is no longer authorized. Notifications were cleared."
            : "Notifications are not available in this workspace.",
        );
        return false;
      }
      setError(
        sanitizeNotificationError(
          (cause as Error).message,
          "Could not update notification status. Please try again.",
        ),
      );
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function readAll() {
    if (accessDeniedRef.current) return;
    setBusyId("all");
    setError("");
    try {
      const query =
        categoryFilterRef.current === "ALL"
          ? ""
          : `?category=${encodeURIComponent(categoryFilterRef.current)}`;
      await api(`${base}/notifications/read-all${query}`, "POST");
      setLoading(true);
      await load(undefined, {
        category: categoryFilterRef.current,
        unreadOnly: unreadOnlyRef.current,
        skip: 0,
      });
    } catch (cause) {
      const status = (cause as { status?: number })?.status ?? 0;
      if (status === 401 || status === 403) {
        clearProtectedNotifications(
          status === 401
            ? "Your session is no longer authorized. Notifications were cleared."
            : "Notifications are not available in this workspace.",
        );
        return;
      }
      setError(
        sanitizeNotificationError(
          (cause as Error).message,
          "Could not mark notifications as read. Please try again.",
        ),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function openNotification(notification: Notification) {
    if (
      !notification.readAt &&
      !(await setRead(notification, true, { skipFocusRestore: true }))
    ) {
      return;
    }
    setOpen(false);
    setPreferencesOpen(false);
    setAlertsOpen(false);
    onOpenNotification?.(notification);
  }

  return (
    <div className="notification-center">
      <button
        ref={triggerRef}
        className="icon-button notification-trigger"
        type="button"
        aria-label={
          unreadCount
            ? `Notifications (${unreadCount} unread)`
            : "Notifications"
        }
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={19} />
        {unreadCount > 0 && (
          <span
            className="notification-count"
            aria-label={`${unreadCount} unread`}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
      {open && (
        <section
          id={dialogId}
          ref={dialogRef}
          className="notification-popover"
          role="dialog"
          aria-label="Notifications"
          aria-labelledby={dialogTitleId}
          aria-modal="true"
          tabIndex={-1}
        >
          <div className="notification-popover-head">
            <div>
              <span className="eyebrow muted">WORKSPACE UPDATES</span>
              <h2 id={dialogTitleId}>
                {preferencesOpen
                  ? "Notification preferences"
                  : alertsOpen
                    ? "Workspace alerts"
                    : "Notifications"}
              </h2>
              {!preferencesOpen && !alertsOpen && (
                <span className="notification-stream-status" role="status">
                  {streamState === "live"
                    ? "Live updates"
                    : streamState === "connecting"
                      ? "Connecting..."
                      : streamState === "reconnecting"
                        ? "Reconnecting..."
                        : "Auto-refresh enabled"}
                </span>
              )}
            </div>
            <div className="notification-popover-actions">
              {preferencesOpen || alertsOpen ? (
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Back to notifications"
                  title="Back to notifications"
                  disabled={preferencesOpen && preferencesBusy}
                  onClick={() => {
                    if (preferencesOpen) {
                      closePreferences();
                    } else {
                      setAlertsOpen(false);
                    }
                  }}
                >
                  <ArrowLeft size={16} />
                </button>
              ) : (
                <>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="Workspace alerts"
                    title="Workspace alerts"
                    disabled={busyId !== null}
                    onClick={() => setAlertsOpen(true)}
                  >
                    <ShieldAlert size={16} />
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="Notification preferences"
                    title="Notification preferences"
                    disabled={loading || busyId !== null}
                    onClick={openPreferences}
                  >
                    <Settings2 size={16} />
                  </button>
                </>
              )}
              <button
                className="icon-button"
                type="button"
                aria-label="Refresh notifications"
                title="Refresh notifications"
                disabled={
                  accessDenied ||
                  preferencesOpen ||
                  alertsOpen ||
                  loading ||
                  busyId !== null
                }
                onClick={() => {
                  setLoading(true);
                  void load(undefined, {
                    category: categoryFilterRef.current,
                    unreadOnly: unreadOnlyRef.current,
                    skip: 0,
                  });
                }}
              >
                <RotateCcw size={16} />
              </button>
              <button
                ref={closeButtonRef}
                className="icon-button"
                type="button"
                aria-label="Close notifications"
                onClick={() => {
                  if (preferencesOpen) closePreferences();
                  setAlertsOpen(false);
                  generation.current++;
                  fetchControllerRef.current?.abort();
                  fetchControllerRef.current = null;
                  setOpen(false);
                  window.requestAnimationFrame(() =>
                    triggerRef.current?.focus(),
                  );
                }}
              >
                <X size={17} />
              </button>
            </div>
          </div>
          {alertsOpen ? (
            <WorkspaceAlertsView base={base} active={open && alertsOpen} />
          ) : preferencesOpen ? (
            <div className="notification-preferences">
              <p className="notification-preferences-copy">
                Choose which in-app categories appear in your feed and unread
                count. Changes apply only to your account in this workspace.
              </p>
              {preferencesError && (
                <p className="notification-error" role="alert">
                  {preferencesError}
                </p>
              )}
              {preferencesNotice && (
                <p className="notification-success" role="status">
                  {preferencesNotice}
                </p>
              )}
              {preferencesLoading ? (
                <div className="notification-empty">
                  <LoaderCircle className="spin" size={18} /> Loading
                  preferences…
                </div>
              ) : (
                <div className="notification-preference-list">
                  {NOTIFICATION_CATEGORIES.map((category) => (
                    <label
                      className="notification-preference-row"
                      key={category.value}
                    >
                      <input
                        type="checkbox"
                        checked={mutedCategories.includes(category.value)}
                        disabled={preferencesBusy}
                        onChange={() => toggleCategory(category.value)}
                      />
                      <span className="notification-preference-copy">
                        <strong>{category.label}</strong>
                        <small>{category.description}</small>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              <div className="notification-preferences-actions">
                <button
                  className="text-button"
                  type="button"
                  disabled={preferencesBusy}
                  onClick={closePreferences}
                >
                  Cancel
                </button>
                <button
                  className="button primary"
                  type="button"
                  disabled={
                    preferencesBusy || preferencesLoading || !preferencesDirty
                  }
                  onClick={() => void savePreferences()}
                >
                  {preferencesBusy ? "Saving…" : "Save preferences"}
                </button>
              </div>
            </div>
          ) : (
            <>
              {error && (
                <div
                  className="notification-error"
                  role="alert"
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <span>{error}</span>
                  {retryLoadMore !== null && !accessDenied && (
                    <button
                      type="button"
                      className="text-button"
                      disabled={loading || loadingMore || busyId !== null}
                      onClick={() => loadMore(retryLoadMore)}
                    >
                      Retry load more
                    </button>
                  )}
                </div>
              )}
              {!accessDenied &&
                (categoryFilter === "ALL"
                  ? unreadCount > 0
                  : feedUnreadCount > 0) && (
                  <button
                    className="text-button notification-read-all"
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void readAll()}
                  >
                    <Check size={15} />
                    {categoryFilter === "ALL"
                      ? "Mark all as read"
                      : `Mark all ${
                          NOTIFICATION_CATEGORIES.find(
                            (category) => category.value === categoryFilter,
                          )?.label ?? "filtered notifications"
                        } as read`}
                  </button>
                )}
              {!accessDenied && (
                <div
                  className="notification-filter-row"
                  style={{ flexWrap: "wrap", gap: "0.5rem" }}
                >
                  <label htmlFor="notification-category-filter">Show</label>
                  <select
                    id="notification-category-filter"
                    className="notification-filter"
                    value={categoryFilter}
                    disabled={loading || loadingMore || busyId !== null}
                    onChange={(event) =>
                      changeCategoryFilter(
                        event.target.value as NotificationCategoryFilter,
                      )
                    }
                  >
                    <option value="ALL">All categories</option>
                    {NOTIFICATION_CATEGORIES.map((category) => (
                      <option key={category.value} value={category.value}>
                        {category.label}
                        {unreadByCategory[category.value]
                          ? ` (${unreadByCategory[category.value]} unread)`
                          : ""}
                      </option>
                    ))}
                  </select>
                  <label
                    htmlFor={unreadToggleId}
                    className="check-label"
                    style={{ marginLeft: "auto" }}
                  >
                    <input
                      ref={unreadToggleRef}
                      id={unreadToggleId}
                      type="checkbox"
                      checked={unreadOnly}
                      disabled={busyId !== null}
                      onChange={(event) =>
                        toggleUnreadOnly(event.target.checked)
                      }
                    />
                    Unread only
                  </label>
                </div>
              )}
              {!accessDenied && !loading && (
                <p
                  className="muted"
                  role="status"
                  aria-live="polite"
                  style={{ margin: "0 0 0.5rem", fontSize: "0.8rem" }}
                >
                  {unreadOnly
                    ? `Showing ${items.length} of ${totalMatching} unread notification${totalMatching === 1 ? "" : "s"}${
                        categoryFilter === "ALL"
                          ? " (non-muted categories)"
                          : ` in ${categoryFilter}`
                      }.`
                    : `Showing ${items.length} of ${totalMatching} notification${totalMatching === 1 ? "" : "s"}.`}{" "}
                  {categoryFilter === "ALL"
                    ? "Mark all applies to all accessible unread notifications."
                    : `Mark all applies to ${categoryFilter} only.`}
                </p>
              )}
              <div className="notification-list" aria-live="polite">
                {accessDenied ? (
                  <div className="notification-empty">
                    Access to notifications is unavailable.
                  </div>
                ) : loading ? (
                  <div className="notification-empty">
                    <LoaderCircle className="spin" size={18} /> Loading updates…
                  </div>
                ) : items.length === 0 ? (
                  <div className="notification-empty">
                    {unreadOnly
                      ? "No unread notifications in this view."
                      : "You’re all caught up."}
                  </div>
                ) : (
                  items.map((notification) => {
                    const unread = !notification.readAt;
                    return (
                      <article
                        className={`notification-row ${unread ? "unread" : ""}`}
                        key={notification.id}
                      >
                        <button
                          className="notification-content"
                          type="button"
                          data-notification-id={notification.id}
                          onClick={() => void openNotification(notification)}
                          aria-label={`${notification.title}${unread ? ", unread" : ""}${notification.link ? ", open notification" : ""}`}
                        >
                          <span className="notification-category">
                            {notification.category}
                          </span>
                          <strong>{notification.title}</strong>
                          <span>{notification.body}</span>
                          <small>{relativeTime(notification.createdAt)}</small>
                        </button>
                        <button
                          className="notification-toggle"
                          type="button"
                          aria-label={
                            unread
                              ? "Mark notification as read"
                              : "Mark notification as unread"
                          }
                          disabled={busyId !== null}
                          onClick={() => void setRead(notification, unread)}
                        >
                          {unread ? <Check size={15} /> : <Bell size={15} />}
                        </button>
                      </article>
                    );
                  })
                )}
              </div>
              {!accessDenied && hasMore && !loading && (
                <button
                  className="text-button notification-load-more"
                  type="button"
                  disabled={loadingMore || busyId !== null}
                  onClick={() => loadMore()}
                >
                  {loadingMore ? "Loading more…" : "Load more"}
                </button>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
