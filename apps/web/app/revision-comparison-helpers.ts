export type FieldComparisonEntry = {
  field: string;
  label: string;
  before: string;
  after: string;
  beforeUnavailable: boolean;
  afterUnavailable: boolean;
};

export type CaptionCueComparisonItem = {
  index: number;
  status: "changed" | "added" | "removed" | "unavailable";
  before: string;
  after: string;
};

export type SceneFieldComparison = {
  field: string;
  label: string;
  before: string;
  after: string;
  beforeUnavailable: boolean;
  afterUnavailable: boolean;
};

export type SceneComparisonStatus =
  "unchanged" | "changed" | "reordered" | "added" | "removed" | "unavailable";

export type SceneComparisonEntry = {
  key: string;
  displayLabel: string;
  status: SceneComparisonStatus;
  oldOrder: number | null;
  newOrder: number | null;
  moved: boolean;
  orderChange: { from: number; to: number } | null;
  audioChanged: boolean;
  fieldChanges: SceneFieldComparison[];
  captionCueChanges: CaptionCueComparisonItem[];
  unavailableReason: string | null;
};

export type RevisionComparisonCounts = {
  fieldChanges: number;
  changed: number;
  reordered: number;
  added: number;
  removed: number;
  unchanged: number;
  unavailable: number;
  moved: number;
  totalSceneChanges: number;
};

export type RevisionComparisonResult =
  | {
      available: false;
      unavailableReason: string;
      fieldDiffs: [];
      scenesStatus: "unavailable";
      scenesUnavailableReason: string;
      sceneEntries: [];
      counts: RevisionComparisonCounts;
      totalChanges: 0;
    }
  | {
      available: true;
      unavailableReason: null;
      fieldDiffs: FieldComparisonEntry[];
      scenesStatus: "available" | "partial" | "unavailable";
      scenesUnavailableReason: string | null;
      sceneEntries: SceneComparisonEntry[];
      counts: RevisionComparisonCounts;
      totalChanges: number;
    };

const EMPTY_COUNTS: RevisionComparisonCounts = {
  fieldChanges: 0,
  changed: 0,
  reordered: 0,
  added: 0,
  removed: 0,
  unchanged: 0,
  unavailable: 0,
  moved: 0,
  totalSceneChanges: 0,
};

const TEXT_FIELDS: Array<{ key: string; label: string }> = [
  { key: "title", label: "Title" },
  { key: "platform", label: "Platform" },
  { key: "format", label: "Format" },
  { key: "hook", label: "Hook" },
  { key: "body", label: "Body / script" },
  { key: "cta", label: "Call to action" },
];

const SCENE_TEXT_FIELDS: Array<{ key: string; label: string }> = [
  { key: "purpose", label: "Scene purpose" },
  { key: "voiceover", label: "Voiceover" },
  { key: "visual", label: "Visual direction" },
  { key: "visualFit", label: "Visual framing" },
  { key: "cameraMotion", label: "Camera motion" },
  { key: "onScreenText", label: "On-screen text" },
  { key: "caption", label: "Fallback caption" },
  { key: "transition", label: "Transition" },
  { key: "music", label: "Music" },
  { key: "sfx", label: "Sound effects" },
  { key: "cta", label: "Scene CTA" },
];

const NOT_RECORDED = "Not recorded in snapshot";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function sanitizeDisplayText(value: unknown, maxChars = 240): string {
  if (typeof value !== "string") return "(unavailable)";
  const cleaned = value.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
  if (cleaned === "") return "(empty)";
  const codePoints = Array.from(cleaned);
  if (codePoints.length > maxChars) {
    return `${codePoints.slice(0, maxChars).join("")}…`;
  }
  return cleaned;
}

export function buildRevisionScopeKey(input: {
  organizationId: unknown;
  itemId: unknown;
  itemStatus?: unknown;
  currentRevision: number;
  versionKeys: string[];
}): string {
  return JSON.stringify([
    typeof input.organizationId === "string" ? input.organizationId : "",
    typeof input.itemId === "string" ? input.itemId : "",
    typeof input.itemStatus === "string" ? input.itemStatus : "",
    input.currentRevision,
    input.versionKeys,
  ]);
}

function formatSecondsValue(value: unknown): {
  text: string;
  unavailable: boolean;
} {
  if (value === undefined) return { text: NOT_RECORDED, unavailable: true };
  if (value === null) return { text: "(none)", unavailable: false };
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { text: "(unavailable)", unavailable: true };
  }
  return { text: `${Number(value.toFixed(3))}s`, unavailable: false };
}

function formatVolumeValue(value: unknown): {
  text: string;
  unavailable: boolean;
} {
  if (value === undefined) return { text: NOT_RECORDED, unavailable: true };
  if (value === null) return { text: "(default)", unavailable: false };
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 2
  ) {
    return { text: "(unavailable)", unavailable: true };
  }
  return { text: `${Math.round(value * 100)}%`, unavailable: false };
}

function formatDateValue(value: unknown): {
  text: string;
  unavailable: boolean;
} {
  if (value === undefined) return { text: NOT_RECORDED, unavailable: true };
  if (value === null || value === "")
    return { text: "(none)", unavailable: false };
  if (typeof value !== "string")
    return { text: "(unavailable)", unavailable: true };
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed))
    return { text: "(invalid date)", unavailable: true };
  return { text: new Date(parsed).toISOString(), unavailable: false };
}

function formatTextField(value: unknown): {
  text: string;
  unavailable: boolean;
} {
  if (value === undefined) return { text: NOT_RECORDED, unavailable: true };
  if (value === null || value === "")
    return { text: "(empty)", unavailable: false };
  if (typeof value !== "string")
    return { text: "(unavailable)", unavailable: true };
  return { text: sanitizeDisplayText(value), unavailable: false };
}

function compareOpaqueRef(
  field: string,
  label: string,
  older: Record<string, unknown>,
  newer: Record<string, unknown>,
  noun: string,
): FieldComparisonEntry | null {
  const hasOld = field in older && older[field] !== undefined;
  const hasNew = field in newer && newer[field] !== undefined;
  const oldVal = older[field];
  const newVal = newer[field];

  const oldValid = oldVal === null || typeof oldVal === "string";
  const newValid = newVal === null || typeof newVal === "string";

  if (!hasOld && !hasNew) return null;
  if (hasOld && hasNew && oldValid && newValid && oldVal === newVal)
    return null;

  const oldPresent = typeof oldVal === "string" && oldVal.length > 0;
  const newPresent = typeof newVal === "string" && newVal.length > 0;

  let before: string;
  let beforeUnavailable = false;
  if (!hasOld) {
    before = NOT_RECORDED;
    beforeUnavailable = true;
  } else if (!oldValid) {
    before = "(unavailable)";
    beforeUnavailable = true;
  } else if (oldPresent && newPresent && oldVal !== newVal) {
    before = `Previous ${noun} (name unavailable in snapshot)`;
  } else {
    before = oldPresent ? `Assigned ${noun}` : "None";
  }

  let after: string;
  let afterUnavailable = false;
  if (!hasNew) {
    after = NOT_RECORDED;
    afterUnavailable = true;
  } else if (!newValid) {
    after = "(unavailable)";
    afterUnavailable = true;
  } else if (oldPresent && newPresent && oldVal !== newVal) {
    after = `Different ${noun} (name unavailable in snapshot)`;
  } else {
    after = newPresent ? `Assigned ${noun}` : "None";
  }

  return {
    field,
    label,
    before,
    after,
    beforeUnavailable,
    afterUnavailable,
  };
}

function formatCue(
  cue: unknown,
): { ok: true; text: string; key: string } | { ok: false } {
  if (!isPlainRecord(cue)) return { ok: false };
  const { start, end, text } = cue;
  if (
    typeof start !== "number" ||
    !Number.isFinite(start) ||
    typeof end !== "number" ||
    !Number.isFinite(end) ||
    typeof text !== "string"
  ) {
    return { ok: false };
  }
  const safeText = sanitizeDisplayText(text, 160);
  const formatted = `${Number(start.toFixed(3))}s–${Number(end.toFixed(3))}s: ${safeText}`;
  return { ok: true, text: formatted, key: JSON.stringify([start, end, text]) };
}

function compareCaptionCues(
  older: Record<string, unknown>,
  newer: Record<string, unknown>,
): CaptionCueComparisonItem[] {
  const oldHas = "captionCues" in older && older.captionCues !== undefined;
  const newHas = "captionCues" in newer && newer.captionCues !== undefined;
  if (!oldHas && !newHas) return [];

  if (
    oldHas &&
    older.captionCues !== null &&
    !Array.isArray(older.captionCues)
  ) {
    return [
      {
        index: 0,
        status: "unavailable",
        before: "Malformed cue list in historical snapshot",
        after: Array.isArray(newer.captionCues)
          ? `${newer.captionCues.length} cue(s)`
          : "Unavailable",
      },
    ];
  }
  if (
    newHas &&
    newer.captionCues !== null &&
    !Array.isArray(newer.captionCues)
  ) {
    return [
      {
        index: 0,
        status: "unavailable",
        before: Array.isArray(older.captionCues)
          ? `${older.captionCues.length} cue(s)`
          : "Unavailable",
        after: "Malformed cue list in current saved revision",
      },
    ];
  }

  const oldCues = Array.isArray(older.captionCues) ? older.captionCues : [];
  const newCues = Array.isArray(newer.captionCues) ? newer.captionCues : [];
  const maxLen = Math.max(oldCues.length, newCues.length);
  const diffs: CaptionCueComparisonItem[] = [];

  for (let i = 0; i < maxLen; i += 1) {
    const hasA = i < oldCues.length;
    const hasB = i < newCues.length;
    const a = hasA ? formatCue(oldCues[i]) : null;
    const b = hasB ? formatCue(newCues[i]) : null;

    if (hasA && hasB && a && b && a.ok && b.ok && a.key === b.key) continue;
    if ((hasA && a && !a.ok) || (hasB && b && !b.ok)) {
      diffs.push({
        index: i,
        status: "unavailable",
        before: hasA ? (a && a.ok ? a.text : "Invalid cue entry") : "(absent)",
        after: hasB ? (b && b.ok ? b.text : "Invalid cue entry") : "(absent)",
      });
      continue;
    }
    if (!hasA && hasB && b && b.ok) {
      diffs.push({
        index: i,
        status: "added",
        before: oldHas ? "(none)" : NOT_RECORDED,
        after: b.text,
      });
    } else if (hasA && !hasB && a && a.ok) {
      diffs.push({
        index: i,
        status: "removed",
        before: a.text,
        after: newHas ? "(removed)" : NOT_RECORDED,
      });
    } else if (a && b && a.ok && b.ok) {
      diffs.push({
        index: i,
        status: "changed",
        before: a.text,
        after: b.text,
      });
    }
  }
  return diffs;
}

function compareSingleSceneFields(
  oldScene: Record<string, unknown>,
  newScene: Record<string, unknown>,
): {
  fieldChanges: SceneFieldComparison[];
  captionCueChanges: CaptionCueComparisonItem[];
  audioChanged: boolean;
} {
  const fieldChanges: SceneFieldComparison[] = [];
  let audioChanged = false;

  for (const { key, label } of SCENE_TEXT_FIELDS) {
    const hasOld = key in oldScene && oldScene[key] !== undefined;
    const hasNew = key in newScene && newScene[key] !== undefined;
    if (!hasOld && !hasNew) continue;
    if (hasOld && hasNew && oldScene[key] === newScene[key]) continue;
    const before = formatTextField(oldScene[key]);
    const after = formatTextField(newScene[key]);
    fieldChanges.push({
      field: key,
      label,
      before: before.text,
      after: after.text,
      beforeUnavailable: before.unavailable,
      afterUnavailable: after.unavailable,
    });
  }

  // Duration
  if (
    ("duration" in oldScene || "duration" in newScene) &&
    !Object.is(oldScene.duration, newScene.duration)
  ) {
    const before = formatSecondsValue(oldScene.duration);
    const after = formatSecondsValue(newScene.duration);
    fieldChanges.push({
      field: "duration",
      label: "Duration",
      before: before.text,
      after: after.text,
      beforeUnavailable: before.unavailable,
      afterUnavailable: after.unavailable,
    });
  }

  // Opaque media asset references (never render raw UUIDs)
  const visualDiff = compareOpaqueRef(
    "visualAssetId",
    "Visual asset",
    oldScene,
    newScene,
    "visual asset",
  );
  if (visualDiff) fieldChanges.push(visualDiff);

  const audioDiff = compareOpaqueRef(
    "audioAssetId",
    "Narration audio",
    oldScene,
    newScene,
    "audio track",
  );
  if (audioDiff) {
    audioChanged = true;
    fieldChanges.push(audioDiff);
  }

  // Audio volume, mute, offset
  if (
    ("audioVolume" in oldScene || "audioVolume" in newScene) &&
    !Object.is(oldScene.audioVolume, newScene.audioVolume)
  ) {
    const before = formatVolumeValue(oldScene.audioVolume);
    const after = formatVolumeValue(newScene.audioVolume);
    if (!(before.unavailable && after.unavailable)) {
      audioChanged = true;
      fieldChanges.push({
        field: "audioVolume",
        label: "Audio volume",
        before: before.text,
        after: after.text,
        beforeUnavailable: before.unavailable,
        afterUnavailable: after.unavailable,
      });
    }
  }

  if (
    ("audioMuted" in oldScene || "audioMuted" in newScene) &&
    Boolean(oldScene.audioMuted) !== Boolean(newScene.audioMuted)
  ) {
    audioChanged = true;
    fieldChanges.push({
      field: "audioMuted",
      label: "Audio muted",
      before:
        oldScene.audioMuted === undefined
          ? NOT_RECORDED
          : oldScene.audioMuted
            ? "Muted"
            : "Unmuted",
      after:
        newScene.audioMuted === undefined
          ? NOT_RECORDED
          : newScene.audioMuted
            ? "Muted"
            : "Unmuted",
      beforeUnavailable: oldScene.audioMuted === undefined,
      afterUnavailable: newScene.audioMuted === undefined,
    });
  }

  if (
    ("audioStartOffset" in oldScene || "audioStartOffset" in newScene) &&
    !Object.is(oldScene.audioStartOffset, newScene.audioStartOffset)
  ) {
    const before = formatSecondsValue(oldScene.audioStartOffset);
    const after = formatSecondsValue(newScene.audioStartOffset);
    if (!(before.unavailable && after.unavailable)) {
      audioChanged = true;
      fieldChanges.push({
        field: "audioStartOffset",
        label: "Audio start offset",
        before: before.text,
        after: after.text,
        beforeUnavailable: before.unavailable,
        afterUnavailable: after.unavailable,
      });
    }
  }

  const captionCueChanges = compareCaptionCues(oldScene, newScene);
  return { fieldChanges, captionCueChanges, audioChanged };
}

function getValidSceneId(scene: unknown): string | null {
  if (!isPlainRecord(scene)) return null;
  if (typeof scene.id !== "string" || scene.id.trim().length === 0) {
    return null;
  }
  return scene.id;
}

function countSceneIds(scenes: unknown[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const scene of scenes) {
    const id = getValidSceneId(scene);
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

function sceneLabel(
  newOrder: number | null,
  oldOrder: number | null,
  purposeRaw: unknown,
): string {
  const idxText =
    newOrder !== null
      ? `Scene ${newOrder}`
      : oldOrder !== null
        ? `Historical scene ${oldOrder}`
        : "Scene";
  const purpose =
    typeof purposeRaw === "string" && purposeRaw.trim()
      ? sanitizeDisplayText(purposeRaw.trim(), 60)
      : "";
  return purpose ? `${idxText} · ${purpose}` : idxText;
}

function unavailableResult(reason: string): RevisionComparisonResult {
  return {
    available: false,
    unavailableReason: reason,
    fieldDiffs: [],
    scenesStatus: "unavailable",
    scenesUnavailableReason: reason,
    sceneEntries: [],
    counts: { ...EMPTY_COUNTS },
    totalChanges: 0,
  };
}

// Historical snapshots may omit identity. The persisted version row may not.
export function matchesRevisionHistory(
  versions: unknown,
  item: Record<string, unknown>,
  currentRevision: number,
) {
  if (
    !Array.isArray(versions) ||
    typeof item.id !== "string" ||
    !item.id ||
    typeof item.organizationId !== "string" ||
    !item.organizationId ||
    !Number.isSafeInteger(currentRevision) ||
    currentRevision < 1 ||
    item.revision !== currentRevision
  )
    return false;
  const seen = new Set<string>();
  let previous = Infinity;
  for (const row of versions) {
    if (
      !isPlainRecord(row) ||
      typeof row.id !== "string" ||
      !row.id.trim() ||
      seen.has(row.id) ||
      row.contentId !== item.id ||
      typeof row.revision !== "number" ||
      !Number.isSafeInteger(row.revision) ||
      row.revision < 1 ||
      row.revision > currentRevision ||
      row.revision >= previous
    )
      return false;
    seen.add(row.id);
    previous = row.revision;
    const snapshot = row.snapshot;
    if (
      isPlainRecord(snapshot) &&
      (("id" in snapshot && snapshot.id !== item.id) ||
        ("contentId" in snapshot && snapshot.contentId !== item.id) ||
        ("organizationId" in snapshot &&
          snapshot.organizationId !== item.organizationId) ||
        ("revision" in snapshot && snapshot.revision !== row.revision))
    )
      return false;
  }
  return true;
}

export function buildRevisionComparison(
  older: unknown,
  newer: unknown,
): RevisionComparisonResult {
  if (!isPlainRecord(older)) {
    return unavailableResult(
      "Comparison unavailable: historical revision snapshot is missing or malformed.",
    );
  }
  if (!isPlainRecord(newer)) {
    return unavailableResult(
      "Comparison unavailable: current saved revision data is missing or malformed.",
    );
  }

  // Guard against mismatched snapshot identity metadata when explicitly present.
  const olderItemId =
    typeof older.contentId === "string"
      ? older.contentId
      : typeof older.id === "string"
        ? older.id
        : null;
  const newerItemId =
    typeof newer.id === "string"
      ? newer.id
      : typeof newer.contentId === "string"
        ? newer.contentId
        : null;
  if (olderItemId && newerItemId && olderItemId !== newerItemId) {
    return unavailableResult(
      "Comparison unavailable: snapshot belongs to a different content item.",
    );
  }
  if (
    typeof older.organizationId === "string" &&
    typeof newer.organizationId === "string" &&
    older.organizationId !== newer.organizationId
  ) {
    return unavailableResult(
      "Comparison unavailable: snapshot belongs to a different workspace.",
    );
  }

  const fieldDiffs: FieldComparisonEntry[] = [];
  for (const { key, label } of TEXT_FIELDS) {
    const hasOld = key in older && older[key] !== undefined;
    const hasNew = key in newer && newer[key] !== undefined;
    if (!hasOld && !hasNew) continue;
    if (hasOld && hasNew && older[key] === newer[key]) continue;
    const before = formatTextField(older[key]);
    const after = formatTextField(newer[key]);
    fieldDiffs.push({
      field: key,
      label,
      before: before.text,
      after: after.text,
      beforeUnavailable: before.unavailable,
      afterUnavailable: after.unavailable,
    });
  }

  const campaignDiff = compareOpaqueRef(
    "campaignId",
    "Campaign",
    older,
    newer,
    "campaign",
  );
  if (campaignDiff) fieldDiffs.push(campaignDiff);

  if (
    ("plannedAt" in older || "plannedAt" in newer) &&
    older.plannedAt !== newer.plannedAt
  ) {
    const before = formatDateValue(older.plannedAt);
    const after = formatDateValue(newer.plannedAt);
    if (!(
      before.unavailable &&
      after.unavailable &&
      before.text === after.text
    )) {
      fieldDiffs.push({
        field: "plannedAt",
        label: "Planned date",
        before: before.text,
        after: after.text,
        beforeUnavailable: before.unavailable,
        afterUnavailable: after.unavailable,
      });
    }
  }

  const counts: RevisionComparisonCounts = {
    ...EMPTY_COUNTS,
    fieldChanges: fieldDiffs.length,
  };

  // Validate scenes arrays strictly — never treat missing/malformed as [].
  const olderHasScenes = Array.isArray(older.scenes);
  const newerHasScenes = Array.isArray(newer.scenes);
  if (!olderHasScenes || !newerHasScenes) {
    const reason = !olderHasScenes
      ? "Scene comparison unavailable: historical snapshot has missing or malformed scenes."
      : "Scene comparison unavailable: current saved revision has missing or malformed scenes.";
    return {
      available: true,
      unavailableReason: null,
      fieldDiffs,
      scenesStatus: "unavailable",
      scenesUnavailableReason: reason,
      sceneEntries: [],
      counts,
      totalChanges: fieldDiffs.length,
    };
  }

  const oldScenes = older.scenes as unknown[];
  const newScenes = newer.scenes as unknown[];
  const oldIdCounts = countSceneIds(oldScenes);
  const newIdCounts = countSceneIds(newScenes);

  const oldByUniqueId = new Map<
    string,
    { scene: Record<string, unknown>; order: number }
  >();
  const newByUniqueId = new Map<
    string,
    { scene: Record<string, unknown>; order: number }
  >();
  const sceneEntries: SceneComparisonEntry[] = [];
  let entrySeq = 0;
  let hasUnavailableScene = false;

  for (let i = 0; i < oldScenes.length; i += 1) {
    const raw = oldScenes[i];
    const id = getValidSceneId(raw);
    if (!id || !isPlainRecord(raw)) {
      hasUnavailableScene = true;
      counts.unavailable += 1;
      sceneEntries.push({
        key: `scene-entry-${entrySeq++}`,
        displayLabel: `Historical scene ${i + 1}`,
        status: "unavailable",
        oldOrder: i + 1,
        newOrder: null,
        moved: false,
        orderChange: null,
        audioChanged: false,
        fieldChanges: [],
        captionCueChanges: [],
        unavailableReason:
          "Missing scene identity in historical snapshot — comparison unavailable.",
      });
      continue;
    }
    if ((oldIdCounts.get(id) ?? 0) > 1 || (newIdCounts.get(id) ?? 0) > 1) {
      hasUnavailableScene = true;
      counts.unavailable += 1;
      sceneEntries.push({
        key: `scene-entry-${entrySeq++}`,
        displayLabel: sceneLabel(null, i + 1, raw.purpose),
        status: "unavailable",
        oldOrder: i + 1,
        newOrder: null,
        moved: false,
        orderChange: null,
        audioChanged: false,
        fieldChanges: [],
        captionCueChanges: [],
        unavailableReason:
          "Duplicate scene identity in snapshot — comparison unavailable.",
      });
      continue;
    }
    oldByUniqueId.set(id, { scene: raw, order: i + 1 });
  }

  for (let i = 0; i < newScenes.length; i += 1) {
    const raw = newScenes[i];
    const id = getValidSceneId(raw);
    if (!id || !isPlainRecord(raw)) {
      hasUnavailableScene = true;
      counts.unavailable += 1;
      sceneEntries.push({
        key: `scene-entry-${entrySeq++}`,
        displayLabel: `Current scene ${i + 1}`,
        status: "unavailable",
        oldOrder: null,
        newOrder: i + 1,
        moved: false,
        orderChange: null,
        audioChanged: false,
        fieldChanges: [],
        captionCueChanges: [],
        unavailableReason:
          "Missing scene identity in current saved revision — comparison unavailable.",
      });
      continue;
    }
    if ((newIdCounts.get(id) ?? 0) > 1 || (oldIdCounts.get(id) ?? 0) > 1) {
      // Only add if it wasn't already flagged via oldScenes duplicate check.
      if ((oldIdCounts.get(id) ?? 0) <= 1) {
        hasUnavailableScene = true;
        counts.unavailable += 1;
        sceneEntries.push({
          key: `scene-entry-${entrySeq++}`,
          displayLabel: sceneLabel(i + 1, null, raw.purpose),
          status: "unavailable",
          oldOrder: null,
          newOrder: i + 1,
          moved: false,
          orderChange: null,
          audioChanged: false,
          fieldChanges: [],
          captionCueChanges: [],
          unavailableReason:
            "Duplicate scene identity in current saved revision — comparison unavailable.",
        });
      }
      continue;
    }
    newByUniqueId.set(id, { scene: raw, order: i + 1 });
  }

  for (const [id, next] of newByUniqueId.entries()) {
    const prev = oldByUniqueId.get(id);
    if (!prev) {
      counts.added += 1;
      sceneEntries.push({
        key: `scene-entry-${entrySeq++}`,
        displayLabel: sceneLabel(next.order, null, next.scene.purpose),
        status: "added",
        oldOrder: null,
        newOrder: next.order,
        moved: false,
        orderChange: null,
        audioChanged:
          typeof next.scene.audioAssetId === "string" &&
          next.scene.audioAssetId.length > 0,
        fieldChanges: [],
        captionCueChanges: [],
        unavailableReason: null,
      });
      continue;
    }

    const { fieldChanges, captionCueChanges, audioChanged } =
      compareSingleSceneFields(prev.scene, next.scene);
    const moved = prev.order !== next.order;
    const hasContentChange =
      fieldChanges.length > 0 || captionCueChanges.length > 0;
    const status: SceneComparisonStatus = hasContentChange
      ? "changed"
      : moved
        ? "reordered"
        : "unchanged";

    if (status === "changed") counts.changed += 1;
    else if (status === "reordered") counts.reordered += 1;
    else counts.unchanged += 1;
    if (moved) counts.moved += 1;

    sceneEntries.push({
      key: `scene-entry-${entrySeq++}`,
      displayLabel: sceneLabel(
        next.order,
        prev.order,
        next.scene.purpose ?? prev.scene.purpose,
      ),
      status,
      oldOrder: prev.order,
      newOrder: next.order,
      moved,
      orderChange: moved ? { from: prev.order, to: next.order } : null,
      audioChanged,
      fieldChanges,
      captionCueChanges,
      unavailableReason: null,
    });
  }

  for (const [id, prev] of oldByUniqueId.entries()) {
    if (!newByUniqueId.has(id)) {
      counts.removed += 1;
      sceneEntries.push({
        key: `scene-entry-${entrySeq++}`,
        displayLabel: sceneLabel(null, prev.order, prev.scene.purpose),
        status: "removed",
        oldOrder: prev.order,
        newOrder: null,
        moved: false,
        orderChange: null,
        audioChanged:
          typeof prev.scene.audioAssetId === "string" &&
          prev.scene.audioAssetId.length > 0,
        fieldChanges: [],
        captionCueChanges: [],
        unavailableReason: null,
      });
    }
  }

  // Single count per changed/added/removed/reordered scene (moved+changed counted once!).
  counts.totalSceneChanges =
    counts.changed + counts.reordered + counts.added + counts.removed;
  const totalChanges = fieldDiffs.length + counts.totalSceneChanges;

  return {
    available: true,
    unavailableReason: null,
    fieldDiffs,
    scenesStatus: hasUnavailableScene ? "partial" : "available",
    scenesUnavailableReason: hasUnavailableScene
      ? "One or more scenes could not be matched safely because identity was missing or duplicated."
      : null,
    sceneEntries,
    counts,
    totalChanges,
  };
}
