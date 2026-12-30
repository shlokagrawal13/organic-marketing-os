"use client";
import { PersonalExport } from "./personal-export";
import {
  useState,
  useLayoutEffect,
  useEffect,
  useCallback,
  useRef,
} from "react";
import {
  LayoutDashboard,
  Brain,
  Palette,
  CalendarDays,
  FolderOpen,
  Lightbulb,
  BarChart3,
  Plug,
  Settings,
  Activity,
  ArrowUpRight,
  ArrowRight,
  Plus,
  Sparkles,
  Check,
  ChevronRight,
  Menu,
  X,
  Sun,
  Moon,
  LogOut,
  Search,
  Users,
  Download,
  RotateCcw,
  ShieldCheck,
  ServerCog,
  ChevronDown,
  CheckCircle2,
  Clock3,
  PenLine,
  Layers3,
  Film,
  Image as ImageIcon,
  FlaskConical,
} from "lucide-react";
import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
import { parseWorkspaceActivity, type ActivityRow } from "./workspace-activity";
import { api, download } from "./api-client";
import { BrandMark } from "./auth-ui";
import ContentWorkspace from "./content-workspace";
import Team from "./team";
import MediaWorkspace from "./media-workspace";
import OperationsWorkspace from "./operations-workspace";
import CreditsWorkspace from "./credits-workspace";
import SocialConnectionsPanel from "./social-connections-panel";
import WorkspaceYoutubePolicyPanel from "./workspace-youtube-policy-panel";
import ResearchWorkspace from "./research-workspace";
import GrowthWorkspace from "./growth-workspace";
import WorkspaceSearch, { type SearchResult } from "./workspace-search";
import { useRevisionPersistence } from "./use-revision-persistence";
import BrandSaveStatus from "./brand-save-status";
import WorkspaceSettings from "./workspace-settings";
import NotificationsPanel from "./notifications-panel";
import { resolveNotificationLink } from "./notification-links";
import AccountSecurityPanel from "./account-security-panel";
import TimeSavedWorkspace from "./time-saved-workspace";
import CommandCenterCards from "./command-center-cards";
import WorkspaceSwitcher from "./workspace-switcher";
type Any = Record<string, any>;
const initialProfile = {
  name: "",
  businessType: "",
  industry: "",
  website: "",
  products: "",
  pricing: "",
  offers: "",
  audience: "",
  problems: "",
  benefits: "",
  usp: "",
  competitors: "",
  market: "",
  languages: "English",
  goals: "",
  platforms: [] as string[],
};
const initialDna = {
  voice: "",
  vocabulary: "",
  avoid: "",
  humor: "",
  storytelling: "",
  visualStyle: "",
  colors: [] as string[],
  typography: "",
  editingStyle: "",
  pacing: "",
  music: "",
  captionStyle: "",
  thumbnailStyle: "",
  hookStyle: "",
  ctaStyle: "",
};
const platforms = [
  "Instagram",
  "Facebook",
  "YouTube",
  "LinkedIn",
  "X",
  "Telegram",
  "Pinterest",
  "TikTok",
];
export function Empty({
  icon: Icon = Layers3,
  title,
  children,
  action,
}: {
  icon?: any;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon size={25} />
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}
export function Field({
  name,
  label,
  value,
  onChange,
  placeholder,
  area = false,
  required = false,
  type = "text",
}: Any) {
  return (
    <label>
      {label}
      {area ? (
        <textarea
          name={name}
          value={value || ""}
          onChange={(e) => onChange(name, e.target.value)}
          placeholder={placeholder}
          maxLength={4000}
          required={required}
        />
      ) : (
        <input
          name={name}
          type={type}
          value={value || ""}
          onChange={(e) => onChange(name, e.target.value)}
          placeholder={placeholder}
          maxLength={500}
          required={required}
        />
      )}
    </label>
  );
}
export default function Workspace({
  session,
  onReload,
  platformPanel,
}: {
  session: Any;
  onReload: (
    suppressError?: boolean,
  ) => void | Promise<
    boolean | "authenticated" | "unauthorized" | "error" | "stale" | void
  >;
  platformPanel: React.ReactNode;
}) {
  const [navVersion, setNavVersion] = useState(0),
    [contentDirty, setContentDirty] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsOverrides, setSettingsOverrides] = useState<
    Record<string, Any>
  >({});
  const rememberSettings = useCallback((value: Any) => {
    setSettingsOverrides((current) => ({ ...current, [value.id]: value }));
  }, []);
  const [policyDirty, setPolicyDirty] = useState(false);
  const [researchDirty, setResearchDirty] = useState(false);
  const [growthDirty, setGrowthDirty] = useState(false);
  const [searchTarget, setSearchTarget] = useState<SearchResult | null>(null);
  const [notificationContentId, setNotificationContentId] = useState<
    string | null
  >(null);
  const [notificationAiJobId, setNotificationAiJobId] = useState<string | null>(
    null,
  );
  const [notificationRenderId, setNotificationRenderId] = useState<
    string | null
  >(null);
  const [orgId, setOrgId] = useState(
      () => session.memberships[0]?.organizationId ?? "",
    ),
    [view, setView] = useState("dashboard"),
    [navOpen, setNavOpen] = useState(false),
    [mobileViewport, setMobileViewport] = useState(false),
    [dark, setDark] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const mobileMenuRef = useRef<HTMLButtonElement>(null);
  const mobileCloseRef = useRef<HTMLButtonElement>(null);
  const moveFocusOutOfSidebar = useCallback((preferMenuTrigger = false) => {
    const sidebar = sidebarRef.current;
    const active = document.activeElement;
    const activeInSidebar =
      sidebar && active instanceof HTMLElement && sidebar.contains(active);
    if (!preferMenuTrigger && !activeInSidebar) return;
    if (preferMenuTrigger && mobileMenuRef.current) {
      mobileMenuRef.current.focus();
    } else {
      mainRef.current?.focus();
    }
    if (
      sidebar &&
      document.activeElement instanceof HTMLElement &&
      sidebar.contains(document.activeElement)
    ) {
      mainRef.current?.focus();
    }
  }, []);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 760px)");
    const update = () => {
      if (mq.matches) {
        moveFocusOutOfSidebar(false);
      } else {
        setNavOpen(false);
      }
      setMobileViewport(mq.matches);
    };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [moveFocusOutOfSidebar]);
  const sidebarCollapsed = mobileViewport && !navOpen;
  const sidebarTabIndex = sidebarCollapsed ? -1 : undefined;
  const closeNav = useCallback(
    (restoreFocus = false) => {
      moveFocusOutOfSidebar(restoreFocus);
      setNavOpen(false);
    },
    [moveFocusOutOfSidebar],
  );
  useLayoutEffect(() => {
    if (!navOpen) return;
    // Focus during the opening commit so a later frame cannot steal focus
    // from someone already typing in the workspace finder.
    mobileCloseRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeNav(true);
        return;
      }
      if (event.key !== "Tab" || !sidebarRef.current) return;
      const focusables = Array.from(
        sidebarRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => {
        const style = getComputedStyle(el);
        return (
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          el.getClientRects().length > 0
        );
      });
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [navOpen, closeNav]);
  const [brain, setBrain] = useState<Any | null>(null),
    [progress, setProgress] = useState<Any>({ percent: 0, steps: [] }),
    [activity, setActivity] = useState<ActivityRow[]>([]),
    [versions, setVersions] = useState<Any[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [actionBusy, setBusy] = useState(false);
  const [switchPending, setSwitchPending] = useState(false),
    [sessionRefreshing, setSessionRefreshing] = useState(false),
    [switchError, setSwitchError] = useState(""),
    [filterResetToken, setFilterResetToken] = useState(0);
  const switchGeneration = useRef(0);
  const switchController = useRef<AbortController | null>(null);
  const pendingSelectFocusRef = useRef(false);
  const [selectFocusTick, setSelectFocusTick] = useState(0);
  const workspaceSelectRef = useRef<HTMLSelectElement | null>(null);
  const lastUserIdRef = useRef(session.user.id);
  const mainEditEpochRef = useRef(0);
  const hasDirtyRef = useRef(false);
  const brandDirtyRef = useRef(false);
  const childDirtyRef = useRef({
    content: false,
    policy: false,
    research: false,
    growth: false,
    settings: false,
  });
  const setBrandDirty = useCallback((value: boolean) => {
    brandDirtyRef.current = value;
    setDirty(value);
  }, []);
  const reportContentDirty = useCallback((value: boolean) => {
    childDirtyRef.current.content = value;
    setContentDirty(value);
  }, []);
  const reportPolicyDirty = useCallback((value: boolean) => {
    childDirtyRef.current.policy = value;
    setPolicyDirty(value);
  }, []);
  const reportResearchDirty = useCallback((value: boolean) => {
    childDirtyRef.current.research = value;
    setResearchDirty(value);
  }, []);
  const reportGrowthDirty = useCallback((value: boolean) => {
    childDirtyRef.current.growth = value;
    setGrowthDirty(value);
  }, []);
  const reportSettingsDirty = useCallback((value: boolean) => {
    childDirtyRef.current.settings = value;
    setSettingsDirty(value);
  }, []);
  const [childWritePending, setChildWritePending] = useState(false);
  const childWritesRef = useRef({
    content: false,
    research: false,
    growth: false,
    policy: false,
    media: false,
    social: false,
    team: false,
  });
  const hasChildWritePending = () =>
    childWritesRef.current.content ||
    childWritesRef.current.research ||
    childWritesRef.current.growth ||
    childWritesRef.current.policy ||
    childWritesRef.current.media ||
    childWritesRef.current.social ||
    childWritesRef.current.team;
  const syncChildWrites = useCallback(() => {
    setChildWritePending(hasChildWritePending());
  }, []);
  const reportContentWritePending = useCallback(
    (value: boolean) => {
      childWritesRef.current.content = value;
      syncChildWrites();
    },
    [syncChildWrites],
  );
  const reportResearchWritePending = useCallback(
    (value: boolean) => {
      childWritesRef.current.research = value;
      syncChildWrites();
    },
    [syncChildWrites],
  );
  const reportGrowthWritePending = useCallback(
    (value: boolean) => {
      childWritesRef.current.growth = value;
      syncChildWrites();
    },
    [syncChildWrites],
  );
  const reportPolicyWritePending = useCallback(
    (value: boolean) => {
      childWritesRef.current.policy = value;
      syncChildWrites();
    },
    [syncChildWrites],
  );
  const reportMediaWritePending = useCallback(
    (value: boolean) => {
      childWritesRef.current.media = value;
      syncChildWrites();
    },
    [syncChildWrites],
  );
  const reportSocialWritePending = useCallback(
    (value: boolean) => {
      childWritesRef.current.social = value;
      syncChildWrites();
    },
    [syncChildWrites],
  );
  const reportTeamWritePending = useCallback(
    (value: boolean) => {
      childWritesRef.current.team = value;
      syncChildWrites();
    },
    [syncChildWrites],
  );
  const clearChildWrites = useCallback(() => {
    childWritesRef.current.content = false;
    childWritesRef.current.research = false;
    childWritesRef.current.growth = false;
    childWritesRef.current.policy = false;
    childWritesRef.current.media = false;
    childWritesRef.current.social = false;
    childWritesRef.current.team = false;
    setChildWritePending(false);
  }, []);
  const clearChildDirty = useCallback(() => {
    childDirtyRef.current.content = false;
    childDirtyRef.current.policy = false;
    childDirtyRef.current.research = false;
    childDirtyRef.current.growth = false;
    childDirtyRef.current.settings = false;
    setContentDirty(false);
    setPolicyDirty(false);
    setResearchDirty(false);
    setGrowthDirty(false);
    setSettingsDirty(false);
  }, []);
  const isWorkspaceDirty = () =>
    brandDirtyRef.current ||
    childDirtyRef.current.content ||
    childDirtyRef.current.policy ||
    childDirtyRef.current.research ||
    childDirtyRef.current.growth ||
    childDirtyRef.current.settings ||
    hasDirtyRef.current;
  const hasMemberships = session.memberships.length > 0;
  const userChanged = lastUserIdRef.current !== session.user.id;
  const membershipMissing =
    hasMemberships &&
    !session.memberships.some((m: Any) => m.organizationId === orgId);
  const needsReset = userChanged || membershipMissing;
  const member = hasMemberships
    ? (session.memberships.find((m: Any) => m.organizationId === orgId) ??
      session.memberships[0])
    : null;
  const activeOrgId = member?.organizationId ?? "";
  const org = member
      ? settingsOverrides[activeOrgId] || member.organization
      : { id: "", name: "", timezone: "UTC" },
    editable = member
      ? ["OWNER", "ADMIN", "EDITOR"].includes(member.role)
      : false,
    admin = member ? ["OWNER", "ADMIN"].includes(member.role) : false;
  const [profile, setProfile] = useState<Any>(initialProfile),
    [dna, setDna] = useState<Any>(initialDna),
    [dirty, setDirty] = useState(false);
  hasDirtyRef.current =
    dirty ||
    contentDirty ||
    policyDirty ||
    researchDirty ||
    growthDirty ||
    settingsDirty;
  const base = activeOrgId ? `/workspaces/${activeOrgId}` : "";
  const effectiveScope = hasMemberships
    ? `${session.user.id}:${activeOrgId}`
    : "";
  const navigationBusy = actionBusy || settingsBusy || switchPending;
  const currentOrgName = useRef(org.name);
  currentOrgName.current = org.name;
  const activeBase = useRef(base);
  activeBase.current = base;
  const activeScope = useRef(effectiveScope);
  activeScope.current = effectiveScope;
  const loadGeneration = useRef(0);
  const metadataGeneration = useRef(0);
  const [knowledgeEpoch, setKnowledgeEpoch] = useState(0);
  const knowledgeView = view === "brand" || view === "dna";
  const brandPersistence = useRevisionPersistence<Any, Any>({
    scope: `${effectiveScope}:${knowledgeEpoch}`,
    payload: { profile, creativeDna: dna },
    dirty,
    canSave: editable && !loading && !needsReset && hasMemberships,
    automatic:
      editable &&
      !loading &&
      !needsReset &&
      hasMemberships &&
      knowledgeView &&
      !!brain,
    pauseAutomatic: switchPending,
    creation: !brain,
    busy: actionBusy || switchPending,
    write: (payload, automatic) =>
      api(
        base + "/brand",
        "PUT",
        {
          ...payload,
          revision: brain?.revision || 0,
          ...(automatic ? { autosave: true } : {}),
        },
        AbortSignal.timeout(20000),
      ),
    onSaved(r, unchanged) {
      setBrain(r.brain);
      setProgress(r.progress);
      setBrandDirty(!unchanged);
      if (unchanged) {
        setProfile({ ...initialProfile, name: org.name, ...r.brain.profile });
        setDna({ ...initialDna, ...r.brain.creativeDna });
      }
      setError("");
      setNotice(unchanged ? "Brand knowledge saved." : "");
      const generation = loadGeneration.current;
      const metadata = ++metadataGeneration.current;
      const scope = effectiveScope;
      readProtectedSnapshot([
        api(
          base + "/brand/versions",
          "GET",
          undefined,
          AbortSignal.timeout(20000),
        ),
        api(
          base + "/activity",
          "GET",
          undefined,
          AbortSignal.timeout(20000),
        ).then((rows) => parseWorkspaceActivity(rows, base)),
      ])
        .then(([v, a]) => {
          if (
            activeScope.current === scope &&
            activeBase.current === base &&
            generation === loadGeneration.current &&
            metadata === metadataGeneration.current
          ) {
            setVersions(v);
            setActivity(a);
          }
        })
        .catch((error) => {
          if (
            activeScope.current === scope &&
            activeBase.current === base &&
            generation === loadGeneration.current &&
            metadata === metadataGeneration.current
          ) {
            if (accessDenied(error)) {
              setVersions([]);
              setActivity([]);
            }
            setError(
              "Brand knowledge was saved, but history could not refresh. Reload the latest saved knowledge to refresh history.",
            );
          }
        });
    },
  });
  const busy = actionBusy || brandPersistence.saving;
  const switchBlocked =
    actionBusy || settingsBusy || brandPersistence.saving || childWritePending;
  const load = useCallback(async () => {
    if (
      !effectiveScope ||
      needsReset ||
      activeScope.current !== effectiveScope ||
      activeBase.current !== base
    )
      return;
    const scope = effectiveScope;
    const generation = ++loadGeneration.current;
    setKnowledgeEpoch((value) => value + 1);
    setLoading(true);
    setError("");
    try {
      const [b, a, v] = await readProtectedSnapshot([
        api(base + "/brand", "GET", undefined, AbortSignal.timeout(20000)),
        api(
          base + "/activity",
          "GET",
          undefined,
          AbortSignal.timeout(20000),
        ).then((rows) => parseWorkspaceActivity(rows, base)),
        api(
          base + "/brand/versions",
          "GET",
          undefined,
          AbortSignal.timeout(20000),
        ),
      ]);
      if (
        generation !== loadGeneration.current ||
        activeScope.current !== scope ||
        activeBase.current !== base
      )
        return;
      setBrain(b.brain);
      setProgress(b.progress);
      setProfile({
        ...initialProfile,
        name: currentOrgName.current,
        ...b.brain?.profile,
      });
      setDna({ ...initialDna, ...b.brain?.creativeDna });
      setActivity(a);
      setVersions(v);
      setBrandDirty(false);
    } catch (e) {
      if (
        generation === loadGeneration.current &&
        activeScope.current === scope &&
        activeBase.current === base
      ) {
        if (accessDenied(e)) {
          setActivity([]);
          setVersions([]);
          setError(
            "Workspace history is no longer available. Check your access.",
          );
        } else setError((e as Error).message);
      }
    } finally {
      if (
        generation === loadGeneration.current &&
        activeScope.current === scope &&
        activeBase.current === base
      )
        setLoading(false);
    }
  }, [base, effectiveScope, needsReset]);
  // Reset session/membership changes BEFORE running load so a fallback workspace
  // load is never discarded by a subsequent reset effect with identical deps.
  useEffect(() => {
    if (!userChanged && !membershipMissing && hasMemberships) return;
    lastUserIdRef.current = session.user.id;
    switchGeneration.current++;
    switchController.current?.abort();
    switchController.current = null;
    pendingSelectFocusRef.current = false;
    setSessionRefreshing(false);
    setSwitchPending(false);
    if (userChanged) {
      setSwitchError("");
      setSettingsOverrides({});
    } else {
      setSwitchError((current) =>
        current.includes("Refreshing your workspace list")
          ? "You no longer have access to that workspace. Your workspace list has been refreshed."
          : current,
      );
    }
    setOrgId(hasMemberships ? session.memberships[0].organizationId : "");
    clearChildDirty();
    clearChildWrites();
    setSearchTarget(null);
    setNotificationContentId(null);
    setNotificationAiJobId(null);
    setNotificationRenderId(null);
    setNavVersion((value) => value + 1);
    setView("dashboard");
    setNavOpen(false);
    setError("");
    setNotice("");
    setKnowledgeEpoch((value) => value + 1);
    loadGeneration.current++;
    setLoading(hasMemberships);
    setBusy(false);
    setBrandDirty(false);
    setBrain(null);
    setProfile(initialProfile);
    setDna(initialDna);
    setProgress({ percent: 0, steps: [] });
    setVersions([]);
    setActivity([]);
    setFilterResetToken((value) => value + 1);
  }, [
    userChanged,
    membershipMissing,
    hasMemberships,
    session.user.id,
    session.memberships,
  ]);
  useEffect(() => {
    if (!hasMemberships || needsReset) return;
    load();
    return () => {
      loadGeneration.current++;
    };
  }, [load, hasMemberships, needsReset]);
  useEffect(() => {
    return () => {
      switchGeneration.current++;
      switchController.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (switchPending || !pendingSelectFocusRef.current) return;
    pendingSelectFocusRef.current = false;
    if (sidebarCollapsed) return;
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      active === workspaceSelectRef.current ||
      active.id === "workspace-finder-input" ||
      (active instanceof HTMLElement && active.matches(":disabled"))
    ) {
      workspaceSelectRef.current?.focus();
    }
  }, [switchPending, selectFocusTick, sidebarCollapsed]);
  useEffect(() => {
    const url = new URL(window.location.href);
    const youtube = url.searchParams.get("youtube");
    if (youtube !== "connected" && youtube !== "failed") return;
    setView("integrations");
    setNotice(
      youtube === "connected"
        ? "YouTube authorization returned. Verify the channel status below."
        : "YouTube connection was not completed. Check configuration or retry from Connections.",
    );
    url.searchParams.delete("youtube");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  useEffect(() => {
    const value = localStorage.getItem("organic-theme") === "dark";
    setDark(value);
    document.documentElement.dataset.theme = value ? "dark" : "light";
  }, []);
  useEffect(() => {
    function protect(e: BeforeUnloadEvent) {
      if (
        dirty ||
        policyDirty ||
        researchDirty ||
        growthDirty ||
        settingsDirty
      ) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, policyDirty, researchDirty, growthDirty, settingsDirty]);
  useEffect(() => {
    const timer = setInterval(
      () => api("/auth/renew", "POST").catch(() => {}),
      6 * 3600000,
    );
    return () => clearInterval(timer);
  }, []);
  function go(next: string, discardConfirmed = false) {
    if (navigationBusy && !discardConfirmed) return;
    if (
      !discardConfirmed &&
      (contentDirty || childDirtyRef.current.content) &&
      !confirm("Discard unsaved content changes?")
    )
      return;
    if (
      !discardConfirmed &&
      (policyDirty || childDirtyRef.current.policy) &&
      !confirm("Discard unsaved YouTube policy changes?")
    )
      return;
    if (
      !discardConfirmed &&
      (researchDirty || childDirtyRef.current.research) &&
      !confirm("Discard unsaved research changes?")
    )
      return;
    if (
      !discardConfirmed &&
      (growthDirty || childDirtyRef.current.growth) &&
      !confirm("Discard unsaved growth experiment changes?")
    )
      return;
    if (
      !discardConfirmed &&
      (settingsDirty || childDirtyRef.current.settings) &&
      !confirm("Discard unsaved workspace settings?")
    )
      return;
    const leaveKnowledge = !["brand", "dna"].includes(next);
    if (
      leaveKnowledge &&
      (dirty || brandDirtyRef.current) &&
      !discardConfirmed &&
      !confirm("Discard unsaved brand knowledge changes?")
    )
      return;
    if (leaveKnowledge && knowledgeView) {
      setKnowledgeEpoch((value) => value + 1);
      loadGeneration.current++;
      setLoading(false);
      setProfile({ ...initialProfile, name: org.name, ...brain?.profile });
      setDna({ ...initialDna, ...brain?.creativeDna });
      setBrandDirty(false);
    }
    if (!leaveKnowledge && !knowledgeView) void load();
    clearChildDirty();
    setSearchTarget(null);
    setNotificationContentId(null);
    setNotificationAiJobId(null);
    setNotificationRenderId(null);
    setNavVersion((v) => v + 1);
    setView(next);
    const activeInSidebar =
      document.activeElement instanceof HTMLElement &&
      Boolean(sidebarRef.current?.contains(document.activeElement));
    if (navOpen || (mobileViewport && activeInSidebar)) {
      mainRef.current?.focus();
    }
    setNavOpen(false);
    setError("");
    setNotice("");
  }
  function theme() {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    localStorage.setItem("organic-theme", next ? "dark" : "light");
  }
  function openNotification(notification: {
    link?: string | null;
    data?: Record<string, unknown> | null;
  }) {
    const target = resolveNotificationLink(base, notification.link);
    if (!target) {
      setNotice("This notification is no longer available in this workspace.");
      return;
    }
    if (target.kind === "content") {
      go("content");
      setNotificationContentId(target.id);
      return;
    }
    if (target.kind === "ai") {
      go("create");
      setNotificationAiJobId(target.id);
      return;
    }
    if (target.kind === "render") {
      go("video");
      setNotificationRenderId(target.id);
      return;
    }
    if (target.kind === "publications") {
      go("calendar");
      return;
    }
    if (target.kind === "media") {
      go("assets");
      return;
    }
    if (target.kind === "growth") {
      go("growth");
      return;
    }
    if (target.kind === "billing") {
      if (admin) go("credits");
      else {
        go("dashboard");
        setNotice("Billing details are available to workspace administrators.");
      }
      return;
    }
    const contentId =
      typeof notification.data?.contentId === "string"
        ? notification.data.contentId
        : null;
    if (contentId) {
      go("content");
      setNotificationContentId(contentId);
    } else {
      go("calendar");
      setNotice("Open the publication calendar to review this request.");
    }
  }
  async function action(fn: () => Promise<any>, success: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      setNotice(success);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function signOut(allDevices: boolean) {
    if (navigationBusy) return;
    if (
      isWorkspaceDirty() &&
      !confirm(
        "Discard unsaved changes and sign out? A save already started may still finish.",
      )
    )
      return;
    void action(async () => {
      await api(allDevices ? "/auth/logout-all" : "/auth/logout", "POST");
      window.dispatchEvent(
        new CustomEvent("organic-settings-signout", {
          detail: session.user.id,
        }),
      );
      try {
        const prefix = `organic-settings-draft-v1:${session.user.id}:`;
        for (let index = localStorage.length - 1; index >= 0; index--) {
          const key = localStorage.key(index);
          if (key?.startsWith(prefix)) localStorage.removeItem(key);
        }
      } catch {
        // Logout still completes when browser storage is unavailable.
      }
      switchGeneration.current++;
      switchController.current?.abort();
      switchController.current = null;
      setSwitchError("");
      setSettingsOverrides({});
      setFilterResetToken((value) => value + 1);
      onReload();
    }, "");
  }
  async function handleSwitchWorkspace(targetOrgId: string) {
    if (
      targetOrgId === activeOrgId ||
      navigationBusy ||
      brandPersistence.saving ||
      hasChildWritePending()
    )
      return;
    const targetMembership = session.memberships.find(
      (m: Any) => m.organizationId === targetOrgId,
    );
    if (!targetMembership) {
      setSwitchError("That workspace is not available for your account.");
      return;
    }
    const wasDirtyAtStart = isWorkspaceDirty();
    if (wasDirtyAtStart && !confirm("Discard unsaved workspace changes?"))
      return;
    const editEpochAtStart = mainEditEpochRef.current;
    const currentSwitch = ++switchGeneration.current;
    switchController.current?.abort();
    const controller = new AbortController();
    switchController.current = controller;
    const drawerWasOpen = navOpen;
    const restoreSelectFocus = () => {
      if (drawerWasOpen) return;
      pendingSelectFocusRef.current = true;
      setSelectFocusTick((value) => value + 1);
    };
    setSwitchPending(true);
    setSwitchError("");
    try {
      const verified = await api(
        `/workspaces/${encodeURIComponent(targetOrgId)}`,
        "GET",
        undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (
        controller.signal.aborted ||
        switchGeneration.current !== currentSwitch
      )
        return;
      if (
        !verified ||
        typeof verified !== "object" ||
        verified.id !== targetOrgId ||
        typeof verified.name !== "string" ||
        typeof verified.timezone !== "string"
      ) {
        setSwitchError(
          "Could not verify access to that workspace. Your current workspace is unchanged.",
        );
        restoreSelectFocus();
        return;
      }
      const editedDuringCheck = mainEditEpochRef.current !== editEpochAtStart;
      const becameDirtyDuringCheck = !wasDirtyAtStart && isWorkspaceDirty();
      if (
        (editedDuringCheck || becameDirtyDuringCheck) &&
        !confirm(
          "New unsaved changes were made while checking workspace access. Discard them and switch?",
        )
      ) {
        restoreSelectFocus();
        return;
      }
      const existingOverride = settingsOverrides[targetOrgId];
      if (
        typeof verified.settingsRevision === "number" &&
        verified.settingsRevision >=
          (typeof existingOverride?.settingsRevision === "number"
            ? existingOverride.settingsRevision
            : -1)
      ) {
        rememberSettings({
          id: verified.id,
          name: verified.name,
          timezone: verified.timezone,
          settingsRevision: verified.settingsRevision,
        });
      }
      setOrgId(targetOrgId);
      go("dashboard", true);
      setKnowledgeEpoch((value) => value + 1);
      loadGeneration.current++;
      setLoading(true);
      setBusy(false);
      setBrandDirty(false);
      clearChildDirty();
      clearChildWrites();
      setBrain(null);
      setProfile(initialProfile);
      setDna(initialDna);
      setProgress({ percent: 0, steps: [] });
      setVersions([]);
      setActivity([]);
      setFilterResetToken((value) => value + 1);
      restoreSelectFocus();
    } catch (e) {
      if (
        controller.signal.aborted ||
        switchGeneration.current !== currentSwitch
      )
        return;
      const status = (e as { status?: number })?.status;
      if (status === 401) {
        setSwitchError("");
        setSettingsOverrides({});
        setBrandDirty(false);
        clearChildDirty();
        clearChildWrites();
        setBrain(null);
        setProfile(initialProfile);
        setDna(initialDna);
        setProgress({ percent: 0, steps: [] });
        setVersions([]);
        setActivity([]);
        setFilterResetToken((value) => value + 1);
        setSessionRefreshing(true);
        const refreshed = await onReload(false);
        if (
          controller.signal.aborted ||
          switchGeneration.current !== currentSwitch
        )
          return;
        if (refreshed === "authenticated" || refreshed === true) void load();
        return;
      }
      if (status === 403 || status === 404) {
        setSwitchError(
          "You no longer have access to that workspace. Refreshing your workspace list…",
        );
        setFilterResetToken((value) => value + 1);
        const refreshed = await onReload(true);
        if (
          controller.signal.aborted ||
          switchGeneration.current !== currentSwitch
        )
          return;
        if (refreshed === "stale") return;
        setSwitchError(
          refreshed === false || refreshed === "error"
            ? "You no longer have access to that workspace, and your workspace list could not be refreshed. Try again."
            : "You no longer have access to that workspace. Your workspace list has been refreshed.",
        );
        restoreSelectFocus();
        return;
      }
      if ((e as { name?: string })?.name === "TimeoutError") {
        setSwitchError(
          "Checking access to that workspace timed out. Your current workspace is unchanged.",
        );
        restoreSelectFocus();
        return;
      }
      setSwitchError(
        "Could not verify access to that workspace. Your current workspace is unchanged.",
      );
      restoreSelectFocus();
    } finally {
      if (switchGeneration.current === currentSwitch) {
        switchController.current = null;
        setSessionRefreshing(false);
        setSwitchPending(false);
      }
    }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    await brandPersistence.save();
  }
  function updateProfile(key: string, value: any) {
    setProfile((p) => ({ ...p, [key]: value }));
    setBrandDirty(true);
  }
  function updateDna(key: string, value: any) {
    setDna((d) => ({ ...d, [key]: value }));
    setBrandDirty(true);
  }
  const items = [
    { id: "dashboard", label: "Command center", icon: LayoutDashboard },
    { id: "search", label: "Workspace search", icon: Search },
    { id: "brand", label: "Brand Brain", icon: Brain },
    { id: "dna", label: "Creative DNA", icon: Palette },
    { id: "research", label: "Research", icon: Search },
    { id: "create", label: "Create with AI", icon: Sparkles },
    { id: "content", label: "Content library", icon: FolderOpen },
    { id: "assets", label: "Asset library", icon: ImageIcon },
    { id: "video", label: "Video studio", icon: Film },
    { id: "campaigns", label: "Campaigns", icon: Lightbulb },
    { id: "calendar", label: "Calendar", icon: CalendarDays },
    { id: "analytics", label: "Performance", icon: BarChart3 },
    { id: "growth", label: "Growth & experiments", icon: FlaskConical },
    ...(member && member.role !== "CLIENT"
      ? [{ id: "time-saved", label: "Time saved", icon: Clock3 }]
      : []),
    { id: "activity", label: "Activity", icon: Activity },
    ...(admin
      ? [
          { id: "operations", label: "Workspace health", icon: ShieldCheck },
          { id: "credits", label: "Credits & usage", icon: Activity },
        ]
      : []),
    ...(platformPanel
      ? [{ id: "platform", label: "Platform operations", icon: ServerCog }]
      : []),
  ];
  const titles: Any = {
    dashboard: "Command center",
    search: "Workspace search",
    brand: "Brand Brain",
    dna: "Creative DNA",
    activity: "Activity",
    settings: "Workspace settings",
    integrations: "Connections",
    create: "Create with AI",
    content: "Content library",
    campaigns: "Campaigns",
    calendar: "Calendar",
    analytics: "Performance",
    "time-saved": "Time saved",
    assets: "Asset library",
    video: "Video studio",
    operations: "Workspace health",
    platform: "Platform operations",
    credits: "Credits & usage",
    research: "Research",
    growth: "Growth & experiments",
  };
  if (!hasMemberships || !member)
    return (
      <main className="setup">
        <div role="alert" className="panel">
          <h1>No workspace available</h1>
          <p>Your account currently has no active workspace memberships.</p>
          <button
            className="button primary"
            type="button"
            onClick={() => void onReload()}
          >
            Refresh workspaces
          </button>
        </div>
      </main>
    );
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {navOpen && (
        <div
          className="nav-scrim"
          aria-hidden="true"
          onClick={() => closeNav(true)}
        />
      )}
      <aside
        id="workspace-sidebar"
        ref={sidebarRef}
        aria-label="Workspace navigation"
        className={`sidebar ${navOpen ? "open" : ""}`}
        inert={sidebarCollapsed}
        aria-hidden={sidebarCollapsed || undefined}
      >
        <div className="wordmark">
          <BrandMark />
          organic
          <button
            ref={mobileCloseRef}
            type="button"
            className="mobile-close icon-button"
            aria-label="Close navigation"
            tabIndex={sidebarTabIndex}
            onClick={() => closeNav(true)}
          >
            <X size={20} />
          </button>
        </div>
        <WorkspaceSwitcher
          memberships={session.memberships}
          settingsOverrides={settingsOverrides}
          orgId={activeOrgId}
          role={member.role}
          displayName={org.name}
          disabled={switchBlocked}
          switching={switchPending}
          sessionRefreshing={sessionRefreshing}
          tabIndex={sidebarTabIndex}
          filterResetToken={filterResetToken}
          switchError={switchError}
          onClearSwitchError={() => setSwitchError("")}
          onSelectWorkspace={(nextOrgId) => {
            void handleSwitchWorkspace(nextOrgId);
          }}
          selectRef={workspaceSelectRef}
        />
        <span className="nav-label">WORKSPACE</span>
        <nav
          aria-label="Main navigation"
          aria-hidden={sidebarCollapsed || undefined}
        >
          {items.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              tabIndex={sidebarTabIndex}
              disabled={navigationBusy}
              className={`nav-item ${view === id ? "active" : ""}`}
              onClick={() => go(id)}
              aria-current={view === id ? "page" : undefined}
            >
              <Icon size={19} />
              {label}
              {id === "brand" && brain && (
                <Check size={14} className="nav-end" />
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="brand-progress">
            <div>
              <span>Your brand foundation</span>
              <b>{progress.percent}%</b>
            </div>
            <progress
              value={progress.percent}
              max={100}
              aria-label="Brand foundation progress"
            />
            <button
              type="button"
              tabIndex={sidebarTabIndex}
              disabled={navigationBusy}
              onClick={() => go("brand")}
            >
              Continue setup <ArrowRight size={14} />
            </button>
          </div>
          <button
            type="button"
            tabIndex={sidebarTabIndex}
            className={`nav-item ${view === "integrations" ? "active" : ""}`}
            disabled={navigationBusy}
            aria-current={view === "integrations" ? "page" : undefined}
            onClick={() => go("integrations")}
          >
            <Plug size={19} />
            Connections
          </button>
          <button
            type="button"
            tabIndex={sidebarTabIndex}
            className={`nav-item ${view === "settings" ? "active" : ""}`}
            disabled={navigationBusy}
            aria-current={view === "settings" ? "page" : undefined}
            onClick={() => go("settings")}
          >
            <Settings size={19} />
            Settings
          </button>
          <div className="sidebar-user">
            <span className="user-avatar" aria-hidden="true">
              {session.user.name.slice(0, 1)}
            </span>
            <div>
              <b>{session.user.name}</b>
              <small>{session.user.email}</small>
            </div>
            <button
              type="button"
              tabIndex={sidebarTabIndex}
              className="icon-button"
              aria-label="Sign out"
              title="Sign out"
              disabled={navigationBusy}
              onClick={() => signOut(false)}
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="topbar">
          <button
            ref={mobileMenuRef}
            type="button"
            className="icon-button mobile-menu"
            aria-label="Open navigation"
            aria-expanded={navOpen}
            aria-controls="workspace-sidebar"
            onClick={() => setNavOpen(true)}
          >
            <Menu size={21} />
          </button>
          <div className="breadcrumb">
            Workspace <ChevronRight size={14} />
            <strong>{titles[view]}</strong>
          </div>
          <div className="topbar-right">
            <span className="timezone">{org.timezone}</span>
            <NotificationsPanel
              base={base}
              disabled={navigationBusy}
              onOpenNotification={openNotification}
            />
            <button
              type="button"
              className="icon-button"
              onClick={theme}
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            >
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <span className="user-avatar small" aria-hidden="true">
              {session.user.name.slice(0, 1)}
            </span>
          </div>
        </header>
        <main
          id="main"
          ref={mainRef}
          className="main-content"
          tabIndex={-1}
          inert={switchPending}
          aria-busy={switchPending || undefined}
          onInputCapture={() => {
            mainEditEpochRef.current += 1;
          }}
          onChangeCapture={() => {
            mainEditEpochRef.current += 1;
          }}
        >
          {error && (
            <div className="alert error" role="alert">
              {error}
              <button
                type="button"
                className="text-button"
                onClick={() => setError("")}
              >
                Dismiss
              </button>
            </div>
          )}
          {notice && (
            <div className="toast" role="status">
              <CheckCircle2 size={18} />
              {notice}
              <button
                type="button"
                className="icon-button"
                aria-label="Dismiss notification"
                onClick={() => setNotice("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {loading || needsReset ? (
            <div className="page-loading" role="status">
              Loading workspace…
            </div>
          ) : (
            <>
              {view === "search" && (
                <WorkspaceSearch
                  key={effectiveScope}
                  base={base}
                  onOpen={(result) => {
                    go(
                      result.kind === "content"
                        ? "content"
                        : result.kind === "campaign"
                          ? "campaigns"
                          : result.kind === "research"
                            ? "research"
                            : "assets",
                    );
                    setSearchTarget(result);
                  }}
                />
              )}
              {[
                "create",
                "content",
                "campaigns",
                "calendar",
                "analytics",
              ].includes(view) && (
                <ContentWorkspace
                  key={`${effectiveScope}:${view}:${navVersion}`}
                  base={base}
                  view={view}
                  workspaceTimezone={org.timezone}
                  role={member.role}
                  onNavigate={go}
                  onDirtyChange={reportContentDirty}
                  onWritePendingChange={reportContentWritePending}
                  initialContentId={
                    searchTarget?.kind === "content"
                      ? searchTarget.id
                      : notificationContentId || undefined
                  }
                  initialAiJobId={notificationAiJobId || undefined}
                  initialCampaignId={
                    searchTarget?.kind === "campaign"
                      ? searchTarget.id
                      : undefined
                  }
                />
              )}
              {["assets", "video"].includes(view) && (
                <MediaWorkspace
                  key={`${effectiveScope}:${view}:${navVersion}`}
                  base={base}
                  role={member.role}
                  view={view}
                  onNavigate={go}
                  onWritePendingChange={reportMediaWritePending}
                  initialAssetId={
                    searchTarget?.kind === "asset" ? searchTarget.id : undefined
                  }
                  initialRenderId={notificationRenderId || undefined}
                />
              )}
              {view === "research" && (
                <ResearchWorkspace
                  key={`${effectiveScope}:${member.role}:${navVersion}`}
                  base={base}
                  role={member.role}
                  onDirtyChange={reportResearchDirty}
                  onWritePendingChange={reportResearchWritePending}
                  initialRecordId={
                    searchTarget?.kind === "research"
                      ? searchTarget.id
                      : undefined
                  }
                />
              )}
              {view === "growth" && (
                <GrowthWorkspace
                  key={`${effectiveScope}:${member.role}:${navVersion}`}
                  base={base}
                  role={member.role}
                  onDirtyChange={reportGrowthDirty}
                  onWritePendingChange={reportGrowthWritePending}
                />
              )}
              {view === "time-saved" && (
                <TimeSavedWorkspace
                  key={`${effectiveScope}:${member.role}:${navVersion}`}
                  base={base}
                  role={member.role}
                  onOpenContent={(contentId) => {
                    go("content");
                    setNotificationContentId(contentId);
                  }}
                />
              )}
              {view === "operations" && admin && (
                <OperationsWorkspace key={effectiveScope} base={base} />
              )}
              {view === "platform" &&
                (platformPanel ?? (
                  <p role="alert">Platform access is unavailable.</p>
                ))}
              {view === "credits" && admin && (
                <CreditsWorkspace
                  key={effectiveScope}
                  base={base}
                  organizationId={activeOrgId}
                />
              )}
              {view === "dashboard" && (
                <>
                  <div className="page-heading">
                    <div>
                      <span className="eyebrow muted">
                        YOUR MARKETING, ALL TOGETHER
                      </span>
                      <h1>
                        Let’s make your next move,{" "}
                        {session.user.name.split(" ")[0]}.
                      </h1>
                      <p>
                        {profile.goals ||
                          "A clear brand foundation is the start of every good marketing decision."}
                      </p>
                    </div>
                    <button
                      className="button primary"
                      onClick={() => go(brain ? "create" : "brand")}
                    >
                      <Plus size={18} />
                      {brain ? "Create with AI" : "Set up your brand"}
                    </button>
                  </div>
                  <div className="dashboard-grid">
                    <section className="focus-panel">
                      <div className="section-label">
                        <Sparkles size={18} />
                        YOUR NEXT BEST STEP{" "}
                        <span>
                          {Math.min(
                            4,
                            progress.steps.filter((s: Any) => s.done).length +
                              1,
                          )
                            .toString()
                            .padStart(2, "0")}{" "}
                          / 04
                        </span>
                      </div>
                      <h2>
                        {progress.percent === 100
                          ? "Your foundation is in place."
                          : "Good marketing starts with knowing your business."}
                      </h2>
                      <p>
                        {progress.percent === 100
                          ? "Keep your business knowledge current as your products and audience evolve. Your saved profile provides context for future AI work."
                          : "Give your workspace the context behind your business. Start with your offer, your audience and what makes your brand different."}
                      </p>
                      <button
                        className="button lime"
                        onClick={() =>
                          go(progress.percent === 100 ? "create" : "brand")
                        }
                      >
                        {progress.percent === 100
                          ? "Create with your brand"
                          : "Build your Brand Brain"}
                        <ArrowRight size={17} />
                      </button>
                      <div className="focus-foot">
                        <ShieldCheck size={15} /> You stay in control of every
                        important decision.
                      </div>
                    </section>
                    <section className="panel setup-checklist">
                      <div className="section-top">
                        <h3>Your foundation</h3>
                        <span className="pill">
                          {progress.percent}% complete
                        </span>
                      </div>
                      <p>A little context goes a long way.</p>
                      {progress.steps.map((s: Any, i: number) => (
                        <button
                          key={s.label}
                          onClick={() => go(i === 3 ? "dna" : "brand")}
                        >
                          <span
                            className={`step-check ${s.done ? "done" : ""}`}
                          >
                            {s.done ? <Check size={13} /> : i + 1}
                          </span>
                          <span>{s.label}</span>
                          <ChevronRight size={15} />
                        </button>
                      ))}
                    </section>
                  </div>
                  <div className="metrics">
                    <section className="metric">
                      <span>Brand knowledge</span>
                      <b>{brain ? "Saved" : "Not set up"}</b>
                      <small>
                        {brain
                          ? `Revision ${brain.revision} · ${new Date(brain.updatedAt).toLocaleDateString()}`
                          : "Tell us about your business"}
                      </small>
                    </section>
                    <section className="metric">
                      <span>Creative identity</span>
                      <b>
                        {dna.voice && dna.visualStyle
                          ? "Defined"
                          : "Needs your input"}
                      </b>
                      <small>Voice, visuals and creative rules</small>
                    </section>
                    <section className="metric">
                      <span>Channel performance</span>
                      <b>—</b>
                      <small>No connected analytics source</small>
                    </section>
                  </div>
                  <div className="dashboard-grid bottom-grid">
                    <section className="panel">
                      <div className="section-top">
                        <h3>Recent activity</h3>
                        <button
                          className="text-button"
                          onClick={() => go("activity")}
                        >
                          View all <ArrowUpRight size={15} />
                        </button>
                      </div>
                      <ActivityList rows={activity.slice(0, 4)} />
                    </section>
                    <section className="panel brand-summary">
                      <div className="section-top">
                        <h3>Brand at a glance</h3>
                        <Brain size={19} />
                      </div>
                      {brain ? (
                        <>
                          <h2>{profile.name}</h2>
                          <p>{profile.usp || profile.products}</p>
                          <div className="tag-row">
                            {profile.platforms.map((p: string) => (
                              <span key={p} className="pill">
                                {p}
                              </span>
                            ))}
                          </div>
                          <button
                            className="text-button"
                            onClick={() => go("brand")}
                          >
                            Open Brand Brain <ArrowRight size={16} />
                          </button>
                        </>
                      ) : (
                        <Empty icon={Brain} title="Your brand belongs here">
                          Add your audience, offer and positioning to bring this
                          workspace to life.
                        </Empty>
                      )}
                    </section>
                  </div>
                  <CommandCenterCards
                    base={base}
                    role={member.role}
                    refreshKey={`${effectiveScope}:${member.role}:${brain?.revision ?? 0}:${navVersion}`}
                    onNavigate={(target) => go(target)}
                    onOpenContent={(contentId) => {
                      go("content");
                      setNotificationContentId(contentId);
                    }}
                  />
                </>
              )}
              {(view === "brand" || view === "dna") && (
                <>
                  <div className="page-heading">
                    <div>
                      <span className="eyebrow muted">
                        THE CONTEXT BEHIND EVERY CREATIVE DECISION
                      </span>
                      <h1>{titles[view]}</h1>
                      <p>
                        {view === "brand"
                          ? "A living source of truth for what you do and who you serve."
                          : "The voice, visuals and creative rules that make your work yours."}
                      </p>
                    </div>
                    <span className="pill">
                      {dirty
                        ? "Unsaved changes"
                        : brain
                          ? `Saved · revision ${brain.revision}`
                          : "Not saved yet"}
                    </span>
                  </div>
                  <BrandSaveStatus
                    saving={brandPersistence.saving}
                    saved={brandPersistence.saved}
                    failure={brandPersistence.failure}
                    editable={editable}
                    created={!!brain}
                    dirty={dirty}
                    busy={busy}
                    onExport={() =>
                      download("brand-knowledge-draft.json", {
                        profile,
                        creativeDna: dna,
                      })
                    }
                    onReload={() => {
                      if (
                        !dirty ||
                        confirm(
                          "Discard local brand edits and reload the latest saved knowledge? Export first if you need to keep them.",
                        )
                      )
                        void load();
                    }}
                  />
                  <form className="brand-form" onSubmit={save}>
                    <fieldset
                      disabled={!editable || actionBusy || switchPending}
                    >
                      <div className="form-main">
                        {view === "brand" ? (
                          <>
                            <section className="panel">
                              <div className="form-section-heading">
                                <span>01</span>
                                <div>
                                  <h3>The business</h3>
                                  <p>
                                    Start with what your customers should
                                    understand.
                                  </p>
                                </div>
                              </div>
                              <div className="form-grid">
                                <Field
                                  name="name"
                                  label="Brand name"
                                  value={profile.name}
                                  onChange={updateProfile}
                                  required
                                />
                                <Field
                                  name="website"
                                  label="Website"
                                  type="url"
                                  value={profile.website}
                                  onChange={updateProfile}
                                  placeholder="https://yourbrand.com"
                                />
                                <Field
                                  name="businessType"
                                  label="Business type"
                                  value={profile.businessType}
                                  onChange={updateProfile}
                                  placeholder="SaaS, creator, local business…"
                                />
                                <Field
                                  name="industry"
                                  label="Industry"
                                  value={profile.industry}
                                  onChange={updateProfile}
                                  placeholder="Your category"
                                />
                              </div>
                              <Field
                                name="products"
                                label="Products and services"
                                value={profile.products}
                                onChange={updateProfile}
                                area
                                placeholder="What do you offer, and how does it help?"
                              />
                              <Field
                                name="usp"
                                label="What makes you different?"
                                value={profile.usp}
                                onChange={updateProfile}
                                area
                                placeholder="Specific strengths, proof points and positioning"
                              />
                              <details>
                                <summary>
                                  Pricing, offers and competitors
                                </summary>
                                <div className="form-grid">
                                  <Field
                                    name="pricing"
                                    label="Pricing"
                                    value={profile.pricing}
                                    onChange={updateProfile}
                                    area
                                  />
                                  <Field
                                    name="offers"
                                    label="Current offers"
                                    value={profile.offers}
                                    onChange={updateProfile}
                                    area
                                  />
                                </div>
                                <Field
                                  name="competitors"
                                  label="Competitors"
                                  value={profile.competitors}
                                  onChange={updateProfile}
                                  area
                                  placeholder="Names, websites and what you do differently"
                                />
                              </details>
                            </section>
                            <section className="panel">
                              <div className="form-section-heading">
                                <span>02</span>
                                <div>
                                  <h3>The people you serve</h3>
                                  <p>Write about real needs and problems.</p>
                                </div>
                              </div>
                              <Field
                                name="audience"
                                label="Target audience"
                                value={profile.audience}
                                onChange={updateProfile}
                                area
                              />
                              <div className="form-grid">
                                <Field
                                  name="problems"
                                  label="Customer problems"
                                  value={profile.problems}
                                  onChange={updateProfile}
                                  area
                                />
                                <Field
                                  name="benefits"
                                  label="Benefits you provide"
                                  value={profile.benefits}
                                  onChange={updateProfile}
                                  area
                                />
                                <Field
                                  name="market"
                                  label="Location / market"
                                  value={profile.market}
                                  onChange={updateProfile}
                                  placeholder="India, global, a specific city…"
                                />
                                <Field
                                  name="languages"
                                  label="Languages"
                                  value={profile.languages}
                                  onChange={updateProfile}
                                />
                              </div>
                            </section>
                            <section className="panel">
                              <div className="form-section-heading">
                                <span>03</span>
                                <div>
                                  <h3>Where you want to go</h3>
                                  <p>
                                    Choose the outcomes that matter for your
                                    business.
                                  </p>
                                </div>
                              </div>
                              <Field
                                name="goals"
                                label="Marketing goals"
                                value={profile.goals}
                                onChange={updateProfile}
                                area
                                placeholder="For example: qualified leads, awareness, community growth"
                              />
                              <fieldset className="field-group">
                                <legend>Focus platforms</legend>
                                <div className="platform-options">
                                  {platforms.map((p) => (
                                    <label className="check-option" key={p}>
                                      <input
                                        type="checkbox"
                                        checked={profile.platforms.includes(p)}
                                        onChange={(e) =>
                                          updateProfile(
                                            "platforms",
                                            e.target.checked
                                              ? [...profile.platforms, p]
                                              : profile.platforms.filter(
                                                  (v: string) => v !== p,
                                                ),
                                          )
                                        }
                                      />
                                      {p}
                                    </label>
                                  ))}
                                </div>
                              </fieldset>
                            </section>
                          </>
                        ) : (
                          <>
                            <section className="panel">
                              <div className="form-section-heading">
                                <span>01</span>
                                <div>
                                  <h3>How your brand sounds</h3>
                                  <p>Give your content a recognizable voice.</p>
                                </div>
                              </div>
                              <Field
                                name="voice"
                                label="Brand voice and tone"
                                value={dna.voice}
                                onChange={updateDna}
                                area
                                placeholder="Helpful and direct. Confident without making exaggerated claims."
                              />
                              <div className="form-grid">
                                <Field
                                  name="vocabulary"
                                  label="Words and phrases to use"
                                  value={dna.vocabulary}
                                  onChange={updateDna}
                                  area
                                />
                                <Field
                                  name="avoid"
                                  label="Words and claims to avoid"
                                  value={dna.avoid}
                                  onChange={updateDna}
                                  area
                                />
                                <Field
                                  name="humor"
                                  label="Humor style"
                                  value={dna.humor}
                                  onChange={updateDna}
                                />
                                <Field
                                  name="hookStyle"
                                  label="Hook style"
                                  value={dna.hookStyle}
                                  onChange={updateDna}
                                />
                              </div>
                              <Field
                                name="storytelling"
                                label="Storytelling approach"
                                value={dna.storytelling}
                                onChange={updateDna}
                                area
                              />
                              <Field
                                name="ctaStyle"
                                label="Call-to-action style"
                                value={dna.ctaStyle}
                                onChange={updateDna}
                              />
                            </section>
                            <section className="panel">
                              <div className="form-section-heading">
                                <span>02</span>
                                <div>
                                  <h3>How your brand looks</h3>
                                  <p>Keep the creative direction consistent.</p>
                                </div>
                              </div>
                              <Field
                                name="visualStyle"
                                label="Visual identity"
                                value={dna.visualStyle}
                                onChange={updateDna}
                                area
                                placeholder="Composition, photography and visual references"
                              />
                              <div className="form-grid">
                                <Field
                                  name="typography"
                                  label="Typography"
                                  value={dna.typography}
                                  onChange={updateDna}
                                />
                                <fieldset className="field-group">
                                  <legend>Brand colors</legend>
                                  <div className="color-inputs">
                                    {[0, 1, 2].map((i) => (
                                      <input
                                        key={i}
                                        type="color"
                                        aria-label={`Brand color ${i + 1}`}
                                        value={
                                          dna.colors[i] ||
                                          ["#335be7", "#c8f34d", "#19221f"][i]
                                        }
                                        onChange={(e) => {
                                          const colors = [...dna.colors];
                                          while (colors.length < 3)
                                            colors.push(
                                              ["#335be7", "#c8f34d", "#19221f"][
                                                colors.length
                                              ],
                                            );
                                          colors[i] = e.target.value;
                                          updateDna("colors", colors);
                                        }}
                                      />
                                    ))}
                                  </div>
                                </fieldset>
                                <Field
                                  name="captionStyle"
                                  label="Caption style"
                                  value={dna.captionStyle}
                                  onChange={updateDna}
                                />
                                <Field
                                  name="thumbnailStyle"
                                  label="Thumbnail style"
                                  value={dna.thumbnailStyle}
                                  onChange={updateDna}
                                />
                              </div>
                              <details>
                                <summary>Video and audio direction</summary>
                                <Field
                                  name="editingStyle"
                                  label="Editing style"
                                  value={dna.editingStyle}
                                  onChange={updateDna}
                                  area
                                />
                                <div className="form-grid">
                                  <Field
                                    name="pacing"
                                    label="Pacing"
                                    value={dna.pacing}
                                    onChange={updateDna}
                                  />
                                  <Field
                                    name="music"
                                    label="Music preferences"
                                    value={dna.music}
                                    onChange={updateDna}
                                  />
                                </div>
                              </details>
                            </section>
                          </>
                        )}
                      </div>
                    </fieldset>
                    <aside className="form-side">
                      <section className="panel">
                        <Brain size={25} />
                        <h3>
                          {view === "brand"
                            ? "Context that stays with you"
                            : "Keep it unmistakably yours"}
                        </h3>
                        <p>
                          {view === "brand"
                            ? "Your profile is saved to this workspace. You can update it as your business changes."
                            : "Your business profile and Creative DNA save together. Switching between these editors keeps your local changes."}
                        </p>
                        <button
                          className="button primary wide"
                          disabled={
                            !editable ||
                            busy ||
                            switchPending ||
                            brandPersistence.failure?.kind === "conflict" ||
                            brandPersistence.failure?.kind === "uncertain"
                          }
                        >
                          {busy ? "Saving…" : "Save brand"}
                          <Check size={16} />
                        </button>
                        {!editable && (
                          <small>Your role has read-only access.</small>
                        )}
                        <span className="save-note">
                          {dirty
                            ? "You have unsaved changes."
                            : "All saved changes are versioned."}
                        </span>
                      </section>
                      <section className="panel">
                        <div className="section-top">
                          <h3>Version history</h3>
                          <Clock3 size={16} />
                        </div>
                        {versions.length ? (
                          versions.slice(0, 5).map((v) => (
                            <div className="version-row" key={v.id}>
                              <div>
                                <b>Revision {v.revision}</b>
                                <small>
                                  {new Date(v.createdAt).toLocaleString()}
                                </small>
                              </div>
                              {editable && v.revision !== brain?.revision && (
                                <button
                                  type="button"
                                  className="icon-button"
                                  title={`Restore revision ${v.revision}`}
                                  aria-label={`Restore revision ${v.revision}`}
                                  disabled={busy || dirty || switchPending}
                                  onClick={() =>
                                    action(async () => {
                                      await api(
                                        base + `/brand/restore/${v.revision}`,
                                        "POST",
                                        { revision: brain?.revision },
                                      );
                                      await load();
                                    }, "Brand version restored.")
                                  }
                                >
                                  <RotateCcw size={16} />
                                </button>
                              )}
                            </div>
                          ))
                        ) : (
                          <p className="small-copy">
                            Your first save starts your version history.
                          </p>
                        )}
                      </section>
                    </aside>
                  </form>
                </>
              )}
              {view === "activity" && (
                <ActivityPanel
                  key={JSON.stringify([
                    effectiveScope,
                    member.role,
                    navVersion,
                  ])}
                  base={base}
                  name={org.name}
                  onDenied={() => {
                    metadataGeneration.current++;
                    loadGeneration.current++;
                    setLoading(false);
                    setVersions([]);
                    setActivity([]);
                  }}
                />
              )}
              {view === "integrations" && (
                <>
                  <div className="page-heading">
                    <div>
                      <h1>Connections</h1>
                      <p>Bring your tools into the marketing workflow.</p>
                    </div>
                  </div>
                  <div className="alert">
                    AI providers and billing are configured by your
                    administrator. Generated media is available when its
                    provider is enabled. YouTube account connection and upload
                    review are available; video posting and external analytics
                    are still pending.
                  </div>
                  <SocialConnectionsPanel
                    key={effectiveScope}
                    base={base}
                    role={member.role}
                    onWritePendingChange={reportSocialWritePending}
                  />
                  <WorkspaceYoutubePolicyPanel
                    key={`${effectiveScope}:${member.role}:${navVersion}`}
                    base={base}
                    role={member.role}
                    onDirtyChange={reportPolicyDirty}
                    onWritePendingChange={reportPolicyWritePending}
                  />
                  <section className="panel connection-list">
                    <div>
                      <div className="connection-icon">
                        <Film size={22} />
                      </div>
                      <div>
                        <h3>Media library & video rendering</h3>
                        <p>
                          Upload or generate media, attach it to scenes, and
                          render an MP4 for review and download.
                        </p>
                      </div>
                      <button className="button" onClick={() => go("assets")}>
                        Open assets
                      </button>
                    </div>
                    {[
                      "AI text generation",
                      "Image, video & voice generation",
                      "Other social publishing",
                      "Performance analytics",
                      "Stripe billing",
                    ].map((label, i) => (
                      <div key={label}>
                        <div className="connection-icon">
                          {i === 0 ? (
                            <Sparkles size={22} />
                          ) : i === 2 ? (
                            <Plug size={22} />
                          ) : (
                            <Layers3 size={22} />
                          )}
                        </div>
                        <div>
                          <h3>{label}</h3>
                          <p>
                            {i === 0
                              ? "Text generation supports a primary and fallback provider; configure server credentials, model and rates."
                              : i === 1
                                ? "Generate private media from the Asset library when your administrator enables a model and price."
                                : i === 2
                                  ? "Other platforms require official authorization and a publishing adapter. YouTube posting is also pending."
                                  : i === 4
                                    ? "Plans, credit history and invoices are available with configured billing credentials."
                                    : "External analytics connectors are not implemented yet."}
                          </p>
                        </div>
                        <span className="pill">
                          {[0, 1, 4].includes(i)
                            ? "Server configuration"
                            : "Not available"}
                        </span>
                      </div>
                    ))}
                  </section>
                </>
              )}
              {view === "settings" && (
                <>
                  <div className="page-heading">
                    <div>
                      <h1>Workspace settings</h1>
                      <p>Manage your business space and account.</p>
                    </div>
                    <button
                      className="button"
                      onClick={() =>
                        download("brand-export.json", {
                          organization: org,
                          brand: brain,
                          versions,
                        })
                      }
                    >
                      <Download size={16} />
                      Export brand data
                    </button>
                  </div>
                  <div className="settings-grid">
                    <WorkspaceSettings
                      key={`${effectiveScope}:${navVersion}`}
                      base={base}
                      userId={session.user.id}
                      role={member.role}
                      editable={admin && !actionBusy}
                      onDirtyChange={reportSettingsDirty}
                      onBusyChange={setSettingsBusy}
                      onSaved={rememberSettings}
                    />
                    <section className="panel">
                      <h3>Your account</h3>
                      <div className="account-row">
                        <span>Email</span>
                        <b>{session.user.email}</b>
                      </div>
                      <div className="account-row">
                        <span>Role</span>
                        <span className="pill">{member.role}</span>
                      </div>
                      <div className="account-row">
                        <span>Email verification</span>
                        <b>
                          {session.user.verifiedAt
                            ? "Verified"
                            : "Not verified"}
                        </b>
                      </div>
                      {!session.user.verifiedAt && (
                        <button
                          className="button"
                          disabled={busy}
                          onClick={() =>
                            action(
                              () => api("/auth/request-verification", "POST"),
                              "Verification email sent.",
                            )
                          }
                        >
                          Send verification email
                        </button>
                      )}
                      <button
                        className="text-button"
                        disabled={navigationBusy}
                        onClick={() => signOut(true)}
                      >
                        Sign out of all devices
                      </button>
                    </section>
                  </div>
                  <AccountSecurityPanel onSessionExpired={onReload} />
                  {session.user.verifiedAt && (
                    <PersonalExport
                      key={session.user.id}
                      userId={session.user.id}
                      onExpired={onReload}
                    />
                  )}
                  {admin && (
                    <Team
                      key={`${effectiveScope}:${member.role}`}
                      base={base}
                      owner={member.role === "OWNER"}
                      onWritePendingChange={reportTeamWritePending}
                      onSessionExpired={onReload}
                    />
                  )}
                </>
              )}
            </>
          )}
        </main>
        <footer className="app-footer">
          <span>ORGANIC / MARKETING OS</span>
          <span>Your work, with intention.</span>
        </footer>
      </div>
    </div>
  );
}
function ActivityPanel({
  base,
  name,
  onDenied,
}: {
  base: string;
  name: string;
  onDenied: () => void;
}) {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const deny = useRef(onDenied);
  deny.current = onDenied;
  const read = useCallback(
    async (exporting = false) => {
      if (pending.current) return;
      const controller = new AbortController();
      pending.current = controller;
      setBusy(true);
      setError("");
      try {
        const response = await api(
          base + "/activity",
          "GET",
          undefined,
          AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        );
        if (controller.signal.aborted) return;
        const latest = parseWorkspaceActivity(response, base);
        setRows(latest);
        if (exporting) download("workspace-activity.json", latest);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (accessDenied(err)) {
          setRows(null);
          deny.current();
          setError(
            "Activity is no longer available. Check your workspace access.",
          );
        } else {
          setError("Could not refresh activity. Please try again.");
        }
      } finally {
        if (pending.current === controller) {
          pending.current = null;
          setBusy(false);
        }
      }
    },
    [base],
  );
  useLayoutEffect(() => {
    void read();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [read]);
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Workspace activity</h1>
          <p>Up to 100 recent changes across {name}.</p>
        </div>
        <button
          type="button"
          className="button"
          disabled={busy || !rows}
          onClick={() => void read(true)}
        >
          <Download size={16} /> Export
        </button>
      </div>
      <section className="panel" aria-busy={busy}>
        {error && (
          <>
            <p role="alert">{error}</p>
            <button
              type="button"
              className="button"
              onClick={() => void read()}
            >
              Retry activity
            </button>
          </>
        )}
        {busy && <p role="status">Refreshing activity…</p>}
        {rows && <ActivityList rows={rows} />}
      </section>
    </>
  );
}

function ActivityList({ rows }: { rows: ActivityRow[] }) {
  return rows.length ? (
    <div className="activity-list">
      {rows.map((row) => (
        <div key={row.id}>
          <span className="activity-icon">
            <Check size={15} />
          </span>
          <div>
            <b>
              {row.action
                .replaceAll(".", " ")
                .replace(/^./, (v: string) => v.toUpperCase())}
            </b>
            <small>{new Date(row.createdAt).toLocaleString()}</small>
          </div>
          {row.detail?.revision !== undefined && (
            <span className="pill">v{row.detail.revision}</span>
          )}
        </div>
      ))}
    </div>
  ) : (
    <Empty icon={Activity} title="Your activity starts here">
      Changes to your workspace will appear as you work.
    </Empty>
  );
}
