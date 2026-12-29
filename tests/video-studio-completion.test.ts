import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activeSceneAtPlayhead,
  activeCueForScene,
  asrSourceKey,
  captionReadabilityHint,
  createBlankScene,
  describeDurationImpact,
  diffContentSnapshots,
  duplicateSceneDeep,
  isSupportedTransitionValue,
  parseSceneDurationDraft,
  sceneContentSignature,
  shiftCaptionCues,
  totalScenesDuration,
  validateSceneSuggestionOutput,
  type StudioScene,
} from "../packages/core/video-studio";
import {
  canRedo,
  canUndo,
  createEditorHistory,
  draftSignature,
  isHistoryDirty,
  markHistorySaved,
  recordHistoryEdit,
  redoHistory,
  undoHistory,
} from "../packages/core/editor-history";
import {
  asrTranscriptResultSchema,
  buildSyntheticAsrFixture,
  validateTranscriptForScene,
} from "../packages/core/asr";
import { evaluateVideoEditorChecks } from "../packages/core/video-editor-checks";
import { renderSegmentCacheKey } from "../packages/core/render-cache";
import {
  captionSrt,
  probeMedia,
  renderOptions,
  runProcess,
  sha256,
  validateRenderedProbe,
} from "../packages/core/media";
import { renderVideo } from "../packages/core/renderer";
import { sceneSchema } from "../packages/core/ai";
import { ObjectStore } from "../packages/core/object-store";

test("Milestone A: deep-clone duplicate isolates nested captionCues and playhead resolves exact boundaries", () => {
  const s1: StudioScene = {
    ...createBlankScene("sc-1"),
    purpose: "Opening",
    duration: 2,
    captionCues: [{ start: 0.2, end: 1.5, text: "Hello" }],
  };
  const copy = duplicateSceneDeep(s1, "sc-1-copy");
  assert.notEqual(copy.id, s1.id);
  assert.equal(copy.purpose, "Opening copy");
  assert.notEqual(copy.captionCues, s1.captionCues);
  copy.captionCues![0]!.text = "Mutated copy";
  assert.equal(s1.captionCues![0]!.text, "Hello");

  const s2: StudioScene = { ...createBlankScene("sc-2"), duration: 3 };
  const s3: StudioScene = { ...createBlankScene("sc-3"), duration: 5 };
  assert.equal(activeSceneAtPlayhead([], 0), null);
  assert.equal(activeSceneAtPlayhead([s1, s2, s3], -1)?.scene.id, "sc-1");
  assert.equal(activeSceneAtPlayhead([s1, s2, s3], 0)?.scene.id, "sc-1");
  assert.equal(activeSceneAtPlayhead([s1, s2, s3], 1.999)?.scene.id, "sc-1");
  assert.equal(activeSceneAtPlayhead([s1, s2, s3], 2)?.scene.id, "sc-2");
  assert.equal(activeSceneAtPlayhead([s1, s2, s3], 5)?.scene.id, "sc-3");
  assert.equal(activeSceneAtPlayhead([s1, s2, s3], 10)?.scene.id, "sc-3");
  assert.equal(activeSceneAtPlayhead([s1, s2, s3], 10)?.localTime, 5);
  assert.equal(activeSceneAtPlayhead([s1, s2, s3], 99)?.scene.id, "sc-3");
  assert.equal(totalScenesDuration([s1, s2, s3]), 10);
});

test("Milestone B: table-driven duration parsing never coerces blank to 0 and computes accurate impact", () => {
  const cases: Array<[string, boolean, string | null]> = [
    ["", false, "blank"],
    ["   ", false, "blank"],
    ["abc", false, "invalid"],
    ["1", true, null],
    ["60", true, null],
    ["2.345", true, null],
    ["0", false, "min"],
    ["0.999", false, "min"],
    ["60.001", false, "max"],
    ["2.3456", false, "precision"],
    ["2.5000", true, null],
  ];
  for (const [raw, ok, reason] of cases) {
    const parsed = parseSceneDurationDraft(raw);
    assert.equal(parsed.ok, ok, `raw=${JSON.stringify(raw)}`);
    assert.equal(parsed.reason, reason, `raw=${JSON.stringify(raw)}`);
    if (!ok && reason === "blank") assert.ok(Number.isNaN(parsed.value));
  }
  assert.equal(parseSceneDurationDraft("1", true).ok, false);

  const scenes: StudioScene[] = [
    {
      ...createBlankScene("a"),
      duration: 5,
      audioAssetId: "11111111-1111-4111-8111-111111111111",
      captionCues: [{ start: 0, end: 4, text: "Stay inside" }],
    },
    { ...createBlankScene("b"), duration: 4 },
  ];
  const shrink = describeDurationImpact(scenes, 0, 3, 6);
  assert.equal(shrink.valid, true);
  assert.equal(shrink.deltaSeconds, -2);
  assert.equal(shrink.nextTotalSeconds, 7);
  assert.equal(shrink.affectedFollowingScenes, 1);
  assert.deepEqual(shrink.overflowingCueIndexes, [1]);
  assert.equal(shrink.audioImpact, "trimmed");

  const pad = describeDurationImpact(scenes, 0, 8, 3);
  assert.equal(pad.audioImpact, "padded");
  assert.equal(pad.overflowingCueIndexes.length, 0);

  const muted = describeDurationImpact(
    [{ ...scenes[0]!, audioMuted: true }, scenes[1]!],
    0,
    4,
    10,
  );
  assert.equal(muted.audioImpact, "muted");
});

test("Milestone B: bounded undo/redo coalesces typing, preserves NaN vs null, invalidates redo, and tracks dirty across save", () => {
  type Draft = { title: string; dur: number; scenes: StudioScene[] };
  const initial: Draft = {
    title: "Start",
    dur: 3,
    scenes: [createBlankScene("sc-a")],
  };
  let h = createEditorHistory({
    scopeKey: "org1:doc1",
    initialDraft: initial,
    selectedSceneId: "sc-a",
    maxEntries: 5,
    now: 1000,
  });
  assert.equal(isHistoryDirty(h), false);
  assert.equal(canUndo(h), false);
  assert.equal(canRedo(h), false);

  // Coalesced typing burst within 800ms collapses into 1 undo entry.
  h = recordHistoryEdit(
    h,
    { ...initial, title: "Start 1" },
    { coalesceKey: "title", now: 1100, selectedSceneId: "sc-a" },
  );
  h = recordHistoryEdit(
    h,
    { ...initial, title: "Start 12" },
    { coalesceKey: "title", now: 1400, selectedSceneId: "sc-a" },
  );
  assert.equal(h.past.length, 1);
  assert.equal(h.present.draft.title, "Start 12");
  assert.equal(isHistoryDirty(h), true);

  // Blank duration (NaN) stays distinct from null and marks dirty.
  const nanSig = draftSignature({ dur: Number.NaN });
  const nullSig = draftSignature({ dur: null });
  assert.notEqual(nanSig, nullSig);

  // Save updates baseline without clearing undo stack -> undo after save marks dirty!
  h = markHistorySaved(h, h.present.draft);
  assert.equal(isHistoryDirty(h), false);
  h = undoHistory(h);
  assert.equal(h.present.draft.title, "Start");
  assert.equal(isHistoryDirty(h), true);

  // Redo restores saved state cleanly.
  h = redoHistory(h);
  assert.equal(h.present.draft.title, "Start 12");
  assert.equal(isHistoryDirty(h), false);

  // Undo then branch invalidates redo.
  h = undoHistory(h);
  assert.equal(canRedo(h), true);
  h = recordHistoryEdit(
    h,
    { ...initial, title: "Branch" },
    { forceNewEntry: true, now: 3000, selectedSceneId: "sc-b" },
  );
  assert.equal(canRedo(h), false);
  assert.equal(h.present.selectedSceneId, "sc-b");

  // Enforce maxEntries bound across 25 discrete edits.
  for (let i = 0; i < 25; i++) {
    h = recordHistoryEdit(
      h,
      { ...initial, title: `Edit ${i}` },
      { forceNewEntry: true, now: 4000 + i * 1000 },
    );
  }
  assert.equal(h.past.length, 5);

  // Snapshot diff detects field change, reorder, add, and remove.
  const diff = diffContentSnapshots(
    {
      title: "Old",
      scenes: [
        { ...createBlankScene("1"), purpose: "A" },
        { ...createBlankScene("2"), purpose: "B" },
      ],
    },
    {
      title: "New",
      scenes: [
        { ...createBlankScene("2"), purpose: "B" },
        { ...createBlankScene("1"), purpose: "A changed" },
        { ...createBlankScene("3"), purpose: "C" },
      ],
    },
  );
  assert.equal(diff.fieldDiffs.length, 1);
  assert.equal(diff.sceneDiffs.find((s) => s.id === "2")?.status, "reordered");
  assert.equal(diff.sceneDiffs.find((s) => s.id === "1")?.status, "changed");
  assert.equal(diff.sceneDiffs.find((s) => s.id === "3")?.status, "added");
});

test("Milestone D: cue shift, readability hints, and honest ASR fixture contract", () => {
  const cues = [
    { start: 0.5, end: 1.5, text: "First" },
    { start: 1.5, end: 2.5, text: "Second" },
  ];
  assert.equal(shiftCaptionCues(cues, 0, 5).ok, false);
  assert.equal(shiftCaptionCues(cues, -0.6, 5).ok, false);
  assert.equal(shiftCaptionCues(cues, 3, 5).ok, false);
  assert.equal(shiftCaptionCues(cues, 0.1234, 5).ok, false);
  const shifted = shiftCaptionCues(cues, 0.5, 5);
  assert.equal(shifted.ok, true);
  if (shifted.ok) {
    assert.deepEqual(
      shifted.nextCues.map((c) => [c.start, c.end]),
      [
        [1, 2],
        [2, 3],
      ],
    );
  }
  const fast = captionReadabilityHint({
    start: 0,
    end: 1,
    text: "This sentence is much too fast to read comfortably in one single second.",
  });
  assert.ok(fast.warning);

  const fx = buildSyntheticAsrFixture({
    audioAssetId: "22222222-2222-4222-8222-222222222222",
    sceneDuration: 4,
    voiceoverScript: "Namaste friends. Try our new product today!",
  });
  assert.equal(fx.syntheticFixture, true);
  assert.equal(asrTranscriptResultSchema.safeParse(fx).success, true);
  assert.equal(validateTranscriptForScene(fx.segments, 4).ok, true);
  assert.equal(validateTranscriptForScene([], 4).ok, false);
  assert.equal(
    validateTranscriptForScene([{ start: 0, end: 6, text: "Overflow" }], 4).ok,
    false,
  );
});

test("Milestone E: all 10 Section 31 AI video editor checks report honest basis without invented scores", () => {
  const scenes: StudioScene[] = [
    {
      ...createBlankScene("sc-1"),
      duration: 3,
      purpose: "Opening hook",
      onScreenText: "Quick launch",
      transition: "Cut",
      visualAssetId: "33333333-3333-4333-8333-333333333333",
      audioAssetId: "44444444-4444-4444-8444-444444444444",
    },
    {
      ...createBlankScene("sc-2"),
      duration: 4,
      purpose: "Product demo",
      transition: "Dissolve", // invalid!
      visualAssetId: "99999999-9999-4999-8999-999999999999", // missing!
      cta: "Try it today",
    },
  ];
  assert.equal(isSupportedTransitionValue("Dissolve"), false);
  assert.equal(isSupportedTransitionValue("fade"), true);
  const assets = new Map([
    [
      "33333333-3333-4333-8333-333333333333",
      {
        id: "33333333-3333-4333-8333-333333333333",
        kind: "IMAGE",
        width: 200,
        height: 200,
      },
    ],
    [
      "44444444-4444-4444-8444-444444444444",
      {
        id: "44444444-4444-4444-8444-444444444444",
        kind: "AUDIO",
        duration: 3,
      },
    ],
  ]);
  const checks = evaluateVideoEditorChecks({
    hook: "Stop scrolling!",
    cta: "",
    scenes,
    assetsById: assets,
    renderOptions: {
      aspect: "9:16",
      resolution: "1080",
      captions: true,
      musicAssetId: "55555555-5555-4555-8555-555555555555",
      musicVolume: 0.45,
    },
  });
  assert.equal(checks.length, 10);
  const byId = new Map(checks.map((c) => [c.id, c]));
  assert.equal(byId.get("visual-quality")?.status, "block");
  assert.equal(byId.get("transitions")?.status, "block");
  assert.equal(byId.get("voice-energy")?.basis, "UNAVAILABLE_AI");
  assert.equal(byId.get("audio-balance")?.status, "warning");
  assert.equal(byId.get("product-timing")?.basis, "HEURISTIC");
  assert.equal(byId.get("product-timing")?.status, "pass");
  assert.equal(byId.get("cta")?.status, "pass");
});

test("Milestones C/D/F: real FFmpeg render verifies scene order, Fade boundary, caption timing, audio mute/volume/offset/fades, and cache key backward compatibility", async () => {
  const fontCandidates = [
    process.env.RENDER_FONT_PATH,
    "C:\\Windows\\Fonts\\arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ].filter(Boolean) as string[];
  const fontPath = fontCandidates.find((p) => existsSync(p));
  assert.ok(
    fontPath,
    "Expected a usable TTF font for FFmpeg render verification",
  );

  const prevFont = process.env.RENDER_FONT_PATH;
  process.env.RENDER_FONT_PATH = fontPath;

  const work = await mkdtemp(join(tmpdir(), "mos-vs-test-"));
  const files = new Map<string, string>();
  const cache = new Map<string, { objectKey: string; bytes: number }>();

  const store = {
    async ready() {},
    async download(key: string, dest: string) {
      const src = files.get(key);
      if (!src) throw new Error(`Missing key ${key}`);
      await writeFile(dest, await readFile(src));
    },
    async putFile(key: string, src: string) {
      const target = join(
        work,
        `obj-${files.size}-${key.replace(/[^a-z0-9.]/gi, "_")}`,
      );
      await writeFile(target, await readFile(src));
      files.set(key, target);
    },
    async remove(key: string) {
      files.delete(key);
    },
  } as unknown as ObjectStore;

  try {
    // Generate 2 distinct visual PNGs (red vs blue) and 2 synthetic audio WAVs (440Hz & 880Hz).
    const redPng = join(work, "red.png");
    const bluePng = join(work, "blue.png");
    const toneA = join(work, "toneA.wav");
    const toneMusic = join(work, "music.wav");
    await runProcess("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=640x360:d=1",
      "-frames:v",
      "1",
      redPng,
    ]);
    await runProcess("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=640x360:d=1",
      "-frames:v",
      "1",
      bluePng,
    ]);
    await runProcess("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2.5:sample_rate=48000",
      "-ac",
      "2",
      toneA,
    ]);
    await runProcess("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=880:duration=3:sample_rate=48000",
      "-ac",
      "2",
      toneMusic,
    ]);

    const mkAsset = async (id: string, path: string, kind: string) => {
      const bytes = await readFile(path);
      const key = `org-vs/assets/${id}`;
      files.set(key, path);
      return {
        id,
        objectKey: key,
        sha256: sha256(bytes),
        kind,
        bytes: bytes.length,
      };
    };
    const assetRed = await mkAsset(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      redPng,
      "IMAGE",
    );
    const assetBlue = await mkAsset(
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      bluePng,
      "IMAGE",
    );
    const assetTone = await mkAsset(
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      toneA,
      "AUDIO",
    );
    const assetMusic = await mkAsset(
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      toneMusic,
      "AUDIO",
    );

    // Verify legacy options & cache keys stay byte-for-byte identical when new optional audio fields are omitted.
    const legacyOpts = renderOptions.parse({
      aspect: "16:9",
      resolution: "720",
    });
    assert.equal("musicFadeIn" in legacyOpts, false);
    assert.equal("musicFadeOut" in legacyOpts, false);
    const parsedLegacyScene = sceneSchema.parse({
      id: "s1",
      purpose: "P",
      duration: 2,
      voiceover: "",
      visual: "",
      onScreenText: "Hi",
      caption: "",
      transition: "Cut",
      music: "",
      sfx: "",
      cta: "",
    });
    assert.equal("audioVolume" in parsedLegacyScene, false);
    assert.equal("audioMuted" in parsedLegacyScene, false);
    assert.equal("audioStartOffset" in parsedLegacyScene, false);

    const kLegacy = renderSegmentCacheKey({
      scene: parsedLegacyScene,
      options: legacyOpts,
      fontHashes: ["fh"],
      width: 1280,
      height: 720,
      overlays: [{ text: "Hi" }],
    });
    const kVol = renderSegmentCacheKey({
      scene: { ...parsedLegacyScene, audioVolume: 0.4 },
      options: legacyOpts,
      fontHashes: ["fh"],
      width: 1280,
      height: 720,
      overlays: [{ text: "Hi" }],
    });
    const kMute = renderSegmentCacheKey({
      scene: { ...parsedLegacyScene, audioMuted: true },
      options: legacyOpts,
      fontHashes: ["fh"],
      width: 1280,
      height: 720,
      overlays: [{ text: "Hi" }],
    });
    const kOff = renderSegmentCacheKey({
      scene: { ...parsedLegacyScene, audioStartOffset: 0.5 },
      options: legacyOpts,
      fontHashes: ["fh"],
      width: 1280,
      height: 720,
      overlays: [{ text: "Hi" }],
    });
    assert.notEqual(kLegacy, kVol);
    assert.notEqual(kLegacy, kMute);
    assert.notEqual(kLegacy, kOff);

    const baseScenes: StudioScene[] = [
      {
        ...createBlankScene("sc-1"),
        purpose: "Red opening",
        duration: 2,
        onScreenText: "Scene One",
        caption: "Fallback",
        captionCues: [{ start: 0.5, end: 1.5, text: "First Cue" }],
        visualAssetId: assetRed.id,
        audioAssetId: assetTone.id,
        audioVolume: 0.6,
        audioStartOffset: 0.5,
        visualFit: "cover",
        cameraMotion: "slow-zoom",
        transition: "Cut",
      },
      {
        ...createBlankScene("sc-2"),
        purpose: "Blue fade muted",
        duration: 3,
        onScreenText: "Scene Two",
        caption: "Blue Caption",
        visualAssetId: assetBlue.id,
        audioAssetId: assetTone.id,
        audioMuted: true,
        visualFit: "contain",
        transition: "Fade",
      },
      {
        ...createBlankScene("sc-3"),
        purpose: "Solid green offset past EOF",
        duration: 2,
        onScreenText: "Scene Three",
        caption: "Third Caption",
        audioAssetId: assetTone.id,
        audioStartOffset: 10, // past 2.5s clip -> must safely pad silence!
        transition: "Cut",
      },
    ];

    const opts = renderOptions.parse({
      aspect: "16:9",
      resolution: "720",
      captions: true,
      background: "#00aa00",
      musicAssetId: assetMusic.id,
      musicVolume: 0.15,
      musicFadeIn: 0.4,
      musicFadeOut: 0.4,
    });

    const out1 = await renderVideo({
      organizationId: "org-vs",
      id: "render-1",
      scenes: baseScenes.map((s) => sceneSchema.parse(s)),
      options: opts,
      assets: [assetRed, assetBlue, assetTone, assetMusic],
      store,
      signal: new AbortController().signal,
      progress: async () => {},
      cacheGet: async (k) => cache.get(k) ?? null,
      cachePut: async (k, e) => {
        cache.set(k, e);
      },
    });
    assert.equal(out1.reusedScenes, 0);
    assert.equal(out1.duration, 7);
    assert.equal(out1.width, 1280);
    assert.equal(out1.height, 720);
    const mp4 = files.get(out1.outputKey)!;
    assert.ok((await stat(mp4)).size > 10000);
    const probe = await probeMedia(mp4);
    validateRenderedProbe(probe, 1280, 720, 7);

    // Sample RGB bytes at (x, y) using even 2x2 crop for yuv420p compatibility.
    const rgbAt = async (sec: number, x = 100, y = 360) => {
      const outRaw = join(work, `px-${sec}-${x}-${y}.rgb`);
      await runProcess("ffmpeg", [
        "-y",
        "-ss",
        String(sec),
        "-i",
        mp4,
        "-frames:v",
        "1",
        "-vf",
        `crop=2:2:${x}:${y}`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        outRaw,
      ]);
      const buf = await readFile(outRaw);
      return [buf[0]!, buf[1]!, buf[2]!];
    };
    const p1 = await rgbAt(1.0); // Red
    const pFadeEdge = await rgbAt(2.02); // Scene 2 fade-in near black
    const p2 = await rgbAt(3.5); // Blue
    const p3 = await rgbAt(6.0); // Green card
    assert.ok(p1[0] > 160 && p1[2] < 80, `Scene 1 expected red, got ${p1}`);
    assert.ok(
      pFadeEdge[2] < p2[2] - 40,
      `Scene 2 fade edge should darken: edge=${pFadeEdge}, mid=${p2}`,
    );
    assert.ok(p2[2] > 160 && p2[0] < 80, `Scene 2 expected blue, got ${p2}`);
    assert.ok(p3[1] > 120 && p3[0] < 80, `Scene 3 expected green, got ${p3}`);

    // Verify caption cue [0.5, 1.5] appears at t=1.0s and disappears at t=0.2s & t=1.8s (bottom-center band).
    const capBandDiff = async (secA: number, secB: number) => {
      const dump = async (s: number) => {
        const p = join(work, `band-${s}.rgb`);
        await runProcess("ffmpeg", [
          "-y",
          "-ss",
          String(s),
          "-i",
          mp4,
          "-frames:v",
          "1",
          "-vf",
          "crop=240:80:520:590",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgb24",
          p,
        ]);
        return readFile(p);
      };
      const a = await dump(secA);
      const b = await dump(secB);
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - b[i]!);
      return diff / a.length;
    };
    const cueOnVsBefore = await capBandDiff(0.2, 1.0);
    const cueOnVsAfter = await capBandDiff(1.0, 1.8);
    assert.ok(
      cueOnVsBefore > 10,
      `Caption cue should change pixels on entry (diff=${cueOnVsBefore})`,
    );
    assert.ok(
      cueOnVsAfter > 10,
      `Caption cue should change pixels on exit (diff=${cueOnVsAfter})`,
    );

    // Export sanitized playable local sample when MOS_EXPORT_SAMPLE_DIR is set.
    if (process.env.MOS_EXPORT_SAMPLE_DIR) {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(process.env.MOS_EXPORT_SAMPLE_DIR, { recursive: true });
      await writeFile(
        join(process.env.MOS_EXPORT_SAMPLE_DIR, "sample-video-studio.mp4"),
        await readFile(mp4),
      );
      await writeFile(
        join(process.env.MOS_EXPORT_SAMPLE_DIR, "sample-video-studio.srt"),
        captionSrt(baseScenes.map((s) => sceneSchema.parse(s))),
      );
      await writeFile(
        join(process.env.MOS_EXPORT_SAMPLE_DIR, "sample-probe.json"),
        JSON.stringify(
          {
            width: out1.width,
            height: out1.height,
            duration: out1.duration,
            formatDuration: probe.format?.duration,
            videoCodec: probe.streams?.find(
              (s: any) => s.codec_type === "video",
            )?.codec_name,
            audioCodec: probe.streams?.find(
              (s: any) => s.codec_type === "audio",
            )?.codec_name,
            audioSampleRate: probe.streams?.find(
              (s: any) => s.codec_type === "audio",
            )?.sample_rate,
            audioChannels: probe.streams?.find(
              (s: any) => s.codec_type === "audio",
            )?.channels,
            sceneOrderRgb: {
              s1_red: p1,
              s2_fadeEdge: pFadeEdge,
              s2_blue: p2,
              s3_green: p3,
            },
            captionBandDiff: {
              onVsBefore: cueOnVsBefore,
              onVsAfter: cueOnVsAfter,
            },
          },
          null,
          2,
        ),
      );
    }

    // Audio RMS helper for verifying mute, volume scaling, and music fade-in.
    const rmsWindow = async (file: string, start: number, dur: number) => {
      const raw = join(work, `rms-${start}-${dur}-${files.size}.raw`);
      await runProcess("ffmpeg", [
        "-y",
        "-ss",
        String(start),
        "-t",
        String(dur),
        "-i",
        file,
        "-f",
        "s16le",
        "-ac",
        "2",
        "-ar",
        "48000",
        raw,
      ]);
      const buf = await readFile(raw);
      let sum = 0;
      const samples = Math.floor(buf.length / 2);
      for (let i = 0; i < samples; i++) {
        const v = buf.readInt16LE(i * 2) / 32768;
        sum += v * v;
      }
      return samples ? Math.sqrt(sum / samples) : 0;
    };

    const outLoud = await renderVideo({
      organizationId: "org-vs",
      id: "render-loud",
      scenes: [
        sceneSchema.parse({
          ...baseScenes[0]!,
          audioVolume: 1,
          audioStartOffset: 0,
        }),
      ],
      options: renderOptions.parse({
        aspect: "16:9",
        resolution: "720",
        captions: false,
      }),
      assets: [assetRed, assetTone],
      store,
      signal: new AbortController().signal,
      progress: async () => {},
      cacheGet: async () => null,
      cachePut: async () => {},
    });
    const outQuiet = await renderVideo({
      organizationId: "org-vs",
      id: "render-quiet",
      scenes: [
        sceneSchema.parse({
          ...baseScenes[0]!,
          audioVolume: 0.3,
          audioStartOffset: 0,
        }),
      ],
      options: renderOptions.parse({
        aspect: "16:9",
        resolution: "720",
        captions: false,
      }),
      assets: [assetRed, assetTone],
      store,
      signal: new AbortController().signal,
      progress: async () => {},
      cacheGet: async () => null,
      cachePut: async () => {},
    });
    const rmsLoud = await rmsWindow(files.get(outLoud.outputKey)!, 0.3, 1.0);
    const rmsQuiet = await rmsWindow(files.get(outQuiet.outputKey)!, 0.3, 1.0);
    assert.ok(
      rmsQuiet < rmsLoud * 0.5,
      `Quiet narration RMS (${rmsQuiet}) must be well below loud (${rmsLoud})`,
    );

    // Music fade-in produces quieter start window than steady-state middle.
    const outFadeMusic = await renderVideo({
      organizationId: "org-vs",
      id: "render-music-fade",
      scenes: [sceneSchema.parse({ ...baseScenes[1]!, duration: 2 })], // muted narration
      options: renderOptions.parse({
        aspect: "16:9",
        resolution: "720",
        captions: false,
        musicAssetId: assetMusic.id,
        musicVolume: 0.3,
        musicFadeIn: 0.8,
        musicFadeOut: 0.8,
      }),
      assets: [assetBlue, assetTone, assetMusic],
      store,
      signal: new AbortController().signal,
      progress: async () => {},
      cacheGet: async () => null,
      cachePut: async () => {},
    });
    const fadeStart = await rmsWindow(
      files.get(outFadeMusic.outputKey)!,
      0.02,
      0.15,
    );
    const fadeMid = await rmsWindow(
      files.get(outFadeMusic.outputKey)!,
      0.85,
      0.3,
    );
    const fadeEnd = await rmsWindow(
      files.get(outFadeMusic.outputKey)!,
      1.82,
      0.15,
    );
    assert.ok(
      fadeStart < fadeMid * 0.5,
      `Music fade-in start (${fadeStart}) must be quieter than mid (${fadeMid})`,
    );
    assert.ok(
      fadeEnd < fadeMid * 0.5,
      `Music fade-out end (${fadeEnd}) must be quieter than mid (${fadeMid})`,
    );

    // Targeted edit on scene 2 -> reuses scenes 1 & 3 (2/3 reused)!
    const editedScenes = baseScenes.map((s) =>
      s.id === "sc-2" ? { ...s, onScreenText: "Scene Two Updated" } : s,
    );
    const out2 = await renderVideo({
      organizationId: "org-vs",
      id: "render-2",
      scenes: editedScenes.map((s) => sceneSchema.parse(s)),
      options: opts,
      assets: [assetRed, assetBlue, assetTone, assetMusic],
      store,
      signal: new AbortController().signal,
      progress: async () => {},
      cacheGet: async (k) => cache.get(k) ?? null,
      cachePut: async (k, e) => {
        cache.set(k, e);
      },
    });
    assert.equal(out2.reusedScenes, 2);

    // SRT export matches exact cue timestamps across unequal scenes.
    const srt = captionSrt(baseScenes.map((s) => sceneSchema.parse(s)));
    assert.match(srt, /00:00:00,500 --> 00:00:01,500\nFirst Cue/);
    assert.match(srt, /00:00:02,000 --> 00:00:05,000\nBlue Caption/);
    assert.match(srt, /00:00:05,000 --> 00:00:07,000\nThird Caption/);

    // Verify scene-level audio mute yields near-silence when music is off.
    const outMuted = await renderVideo({
      organizationId: "org-vs",
      id: "render-muted",
      scenes: [sceneSchema.parse({ ...baseScenes[1]!, duration: 2 })],
      options: renderOptions.parse({
        aspect: "16:9",
        resolution: "720",
        captions: false,
      }),
      assets: [assetBlue, assetTone],
      store,
      signal: new AbortController().signal,
      progress: async () => {},
      cacheGet: async () => null,
      cachePut: async () => {},
    });
    const mutedPcm = join(work, "muted.raw");
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      files.get(outMuted.outputKey)!,
      "-f",
      "s16le",
      "-ac",
      "2",
      "-ar",
      "48000",
      mutedPcm,
    ]);
    const pcmBuf = await readFile(mutedPcm);
    let maxSample = 0;
    for (let i = 0; i < pcmBuf.length - 1; i += 2) {
      maxSample = Math.max(maxSample, Math.abs(pcmBuf.readInt16LE(i)));
    }
    assert.equal(
      maxSample,
      0,
      "Muted narration scene with no music must decode to pure silence",
    );
  } finally {
    if (prevFont === undefined) delete process.env.RENDER_FONT_PATH;
    else process.env.RENDER_FONT_PATH = prevFont;
    await rm(work, { recursive: true, force: true });
  }
});

test("Review fixes: strict suggestion validation, sceneContentSignature, asrSourceKey, and audio cache invalidation", () => {
  const baseScene = createBlankScene("s-val-1");
  const sig1 = sceneContentSignature(baseScene);
  const sig2 = sceneContentSignature({
    ...baseScene,
    purpose: "Edited locally",
  });
  assert.notEqual(sig1, sig2);

  // ASR source key changes for every binding dimension.
  const baseAsr = {
    workspaceScope: "/workspaces/org-1",
    contentScopeKey: "item:c-1",
    sceneId: "s-val-1",
    audioAssetId: "11111111-1111-4111-8111-111111111111",
    sceneDuration: 4,
    voiceoverScript: "Hello",
    contentRevision: 1,
  };
  const baseKey = asrSourceKey(baseAsr);
  assert.notEqual(
    baseKey,
    asrSourceKey({
      ...baseAsr,
      audioAssetId: "22222222-2222-4222-8222-222222222222",
    }),
  );
  assert.notEqual(baseKey, asrSourceKey({ ...baseAsr, sceneDuration: 5 }));
  assert.notEqual(
    baseKey,
    asrSourceKey({ ...baseAsr, voiceoverScript: "Changed" }),
  );
  assert.notEqual(baseKey, asrSourceKey({ ...baseAsr, contentRevision: 2 }));
  assert.notEqual(baseKey, asrSourceKey({ ...baseAsr, sceneId: "s-other" }));
  assert.notEqual(
    baseKey,
    asrSourceKey({ ...baseAsr, contentScopeKey: "item:c-2" }),
  );
  assert.notEqual(
    baseKey,
    asrSourceKey({ ...baseAsr, workspaceScope: "/workspaces/org-2" }),
  );

  // Suggestion validator accepts valid rewrite fields and strips preserved/untrusted keys.
  const valid = validateSceneSuggestionOutput({
    id: "evil-id",
    visualAssetId: null,
    audioAssetId: null,
    audioMuted: true,
    captionCues: [{ start: 0, end: 1, text: "evil" }],
    purpose: "Punchy hook",
    duration: 3.5,
    voiceover: "Hello world.",
    visual: "Product zoom",
    onScreenText: "Try now",
    caption: "Hello",
    transition: "Fade",
    music: "",
    sfx: "",
    cta: "Start",
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal("id" in valid.data, false);
    assert.equal("visualAssetId" in valid.data, false);
    assert.equal("audioMuted" in valid.data, false);
    assert.equal("captionCues" in valid.data, false);
    assert.equal(valid.data.duration, 3.5);
  }

  // Rejects invalid durations and non-string fields.
  assert.equal(
    validateSceneSuggestionOutput({
      purpose: "x",
      duration: 0,
      voiceover: "",
      visual: "",
      onScreenText: "",
      caption: "",
      transition: "Cut",
      music: "",
      sfx: "",
      cta: "",
    }).ok,
    false,
  );
  assert.equal(
    validateSceneSuggestionOutput({
      purpose: "x",
      duration: 61,
      voiceover: "",
      visual: "",
      onScreenText: "",
      caption: "",
      transition: "Cut",
      music: "",
      sfx: "",
      cta: "",
    }).ok,
    false,
  );
  assert.equal(
    validateSceneSuggestionOutput({
      purpose: "x",
      duration: 2.1234,
      voiceover: "",
      visual: "",
      onScreenText: "",
      caption: "",
      transition: "Cut",
      music: "",
      sfx: "",
      cta: "",
    }).ok,
    false,
  );
  assert.equal(
    validateSceneSuggestionOutput({
      purpose: 123,
      duration: 2,
      voiceover: "",
      visual: "",
      onScreenText: "",
      caption: "",
      transition: "Cut",
      music: "",
      sfx: "",
      cta: "",
    }).ok,
    false,
  );
  assert.equal(validateSceneSuggestionOutput(null).ok, false);

  // Cache key invalidates when audioVolume, audioMuted, or audioStartOffset changes.
  const audioSha = "a".repeat(64);
  const sharedCacheInput = {
    options: renderOptions.parse({
      aspect: "16:9",
      resolution: "720",
      captions: true,
    }),
    fontHashes: ["b".repeat(64)],
    width: 1280,
    height: 720,
    overlays: [],
    audioSha,
  };
  const keyDefault = renderSegmentCacheKey({
    ...sharedCacheInput,
    scene: sceneSchema.parse({
      ...baseScene,
      audioAssetId: "11111111-1111-4111-8111-111111111111",
    }),
  });
  const keyMuted = renderSegmentCacheKey({
    ...sharedCacheInput,
    scene: sceneSchema.parse({
      ...baseScene,
      audioAssetId: "11111111-1111-4111-8111-111111111111",
      audioMuted: true,
    }),
  });
  const keyVol = renderSegmentCacheKey({
    ...sharedCacheInput,
    scene: sceneSchema.parse({
      ...baseScene,
      audioAssetId: "11111111-1111-4111-8111-111111111111",
      audioVolume: 0.4,
    }),
  });
  const keyOffset = renderSegmentCacheKey({
    ...sharedCacheInput,
    scene: sceneSchema.parse({
      ...baseScene,
      audioAssetId: "11111111-1111-4111-8111-111111111111",
      audioStartOffset: 0.5,
    }),
  });
  assert.notEqual(keyDefault, keyMuted);
  assert.notEqual(keyDefault, keyVol);
  assert.notEqual(keyDefault, keyOffset);
  assert.notEqual(keyVol, keyOffset);
});

test("script timing retains every sentence or refuses an oversized draft without truncation", () => {
  const options = {
    audioAssetId: "22222222-2222-4222-8222-222222222222",
    sceneDuration: 3.017,
  };
  const script = (n: number) =>
    Array.from({ length: n }, (_, i) => "Line " + i + ".").join(" ");
  const result = buildSyntheticAsrFixture({
    ...options,
    voiceoverScript: script(60),
  });
  assert.equal(result.segments.map((x) => x.text).join(" "), script(60));
  assert.equal(result.segments.at(-1)?.end, options.sceneDuration);
  assert.ok(
    validateTranscriptForScene(result.segments, options.sceneDuration).ok,
  );
  assert.throws(
    () => buildSyntheticAsrFixture({ ...options, voiceoverScript: script(61) }),
    RangeError,
  );
  assert.throws(
    () =>
      buildSyntheticAsrFixture({
        ...options,
        voiceoverScript: "a".repeat(299) + "😀",
      }),
    RangeError,
  );
  assert.equal(
    validateTranscriptForScene(
      [...result.segments, { start: 3.017, end: 4, text: "Extra" }],
      4,
    ).ok,
    false,
  );
});

test("draft preview does not revive captions in the final silent gap or drift at decimal boundaries", () => {
  const scene = {
    ...createBlankScene("last"),
    duration: 4,
    captionCues: [{ start: 0, end: 1, text: "Opening" }],
  };
  assert.equal(activeCueForScene(scene, 4), null);
  assert.equal(activeCueForScene(scene, 1), null);
  assert.equal(activeCueForScene(scene, 0.999)?.text, "Opening");
  const scenes = [
    { ...scene, duration: 1.1 },
    { ...scene, duration: 1.2 },
    scene,
  ];
  assert.equal(
    activeSceneAtPlayhead(
      [{ duration: 1.1 }, { duration: 2.2 }, { duration: 1 }],
      3.3,
    )?.index,
    2,
  );
  assert.equal(
    activeSceneAtPlayhead(
      [{ duration: 1.1 }, { duration: 2.2 }, { duration: 1 }],
      3.29999,
    )?.index,
    1,
  );
  const hit = activeSceneAtPlayhead(scenes, 3.3)!;
  assert.equal(hit.localTime, 1);
  assert.equal(activeCueForScene(scene, hit.localTime), null);
  assert.equal(
    activeCueForScene({ ...scene, captionCues: [], caption: "Full scene" }, 4)
      ?.text,
    "Full scene",
  );
});
test("caption shifts reject incomplete, invalid and overlapping draft timings", () => {
  const cue = { start: 0, end: 1, text: "Caption" };
  for (const start of [NaN, Infinity, -0.1, 0.0001])
    assert.equal(shiftCaptionCues([{ ...cue, start }], 0.2, 4).ok, false);
  assert.equal(shiftCaptionCues([cue, cue], 0.2, 4).ok, false);
  assert.equal(shiftCaptionCues([cue], 0.2, NaN).ok, false);
  assert.equal(shiftCaptionCues([cue], 1e-14, 4).ok, false);
});

test("script-timed drafts stay inside fractional scenes without shortening exact milliseconds", () => {
  for (const [sceneDuration, end] of [
    [1.2346, 1.234],
    [59.9999, 59.999],
    [1.001, 1.001],
    [1.0009, 1],
    [60, 60],
  ] as const) {
    const result = buildSyntheticAsrFixture({
      audioAssetId: "10000000-0000-4000-8000-000000000001",
      sceneDuration,
      voiceoverScript: "One. Two.",
    });
    assert.equal(result.segments.at(-1)?.end, end);
    assert.ok(validateTranscriptForScene(result.segments, sceneDuration).ok);
  }
});
