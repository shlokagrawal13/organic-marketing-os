// Optional constrained-environment harness. CI uses native PostgreSQL and Redis.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  createWriteStream,
  writeFileSync,
  appendFileSync,
  existsSync,
} from "node:fs";
import { resolve, delimiter } from "node:path";
import { createServer } from "node:http";
import { SMTPServer } from "smtp-server";
import { startTestStorage } from "./test-storage.mjs";
import { generationFixture } from "./test-generation-provider.mjs";
const mediaFixture = generationFixture();
try {
  process.loadEnvFile(".env");
} catch {}
process.env.NODE_ENV = "development";
// The disposable verifier must never post to a real YouTube channel.
process.env.YOUTUBE_LIVE_DISPATCH_ENABLED = "false";
process.env.YOUTUBE_SCHEDULED_DISPATCH_ENABLED = "false";
const webPort = Number(
  process.argv
    .find((arg) => arg.startsWith("--web-port="))
    ?.slice("--web-port=".length) ?? 3000,
);
if (!Number.isInteger(webPort) || webPort < 1024 || webPort > 65535)
  throw new Error("Select a web port between 1024 and 65535.");
process.env.WEB_ORIGIN = `http://localhost:${webPort}`;
process.env.COOKIE_SECURE = "false";
process.env.SMTP_SECURE = "false";
process.env.BILLING_MODE = "self_hosted";
// This isolated profile exercises all registered optional Indic rendering. Production
// remains opt-in and must provide its own compatible runtime and trusted font.
process.env.RENDER_DEVANAGARI_ENABLED = "true";
process.env.RENDER_BENGALI_ENABLED = "true";
process.env.RENDER_GUJARATI_ENABLED = "true";
process.env.RENDER_GURMUKHI_ENABLED = "true";
process.env.RENDER_ODIA_ENABLED = "true";
process.env.RENDER_TAMIL_ENABLED = "true";
process.env.RENDER_TELUGU_ENABLED = "true";
process.env.RENDER_KANNADA_ENABLED = "true";
process.env.RENDER_MALAYALAM_ENABLED = "true";
process.env.RENDER_SINHALA_ENABLED = "true";
process.env.RENDER_THAI_ENABLED = "true";
process.env.RENDER_LAO_ENABLED = "true";
process.env.RENDER_KHMER_ENABLED = "true";
process.env.RENDER_MYANMAR_ENABLED = "true";
process.env.RENDER_TIBETAN_ENABLED = "true";
process.env.RENDER_HAN_ENABLED = "true";
process.env.RENDER_HIRAGANA_ENABLED = "true";
process.env.RENDER_KATAKANA_ENABLED = "true";
process.env.RENDER_HANGUL_ENABLED = "true";
process.env.RENDER_FONT_FALLBACK_PATHS ||= [
  process.env.TEST_DEVANAGARI_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf",
  process.env.TEST_BENGALI_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansBengali-Regular.ttf",
  process.env.TEST_GUJARATI_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansGujarati-Regular.ttf",
  process.env.TEST_GURMUKHI_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansGurmukhi-Regular.ttf",
  process.env.TEST_ODIA_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansOriya-Regular.ttf",
  process.env.TEST_TAMIL_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansTamil-Regular.ttf",
  process.env.TEST_TELUGU_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansTelugu-Regular.ttf",
  process.env.TEST_KANNADA_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansKannada-Regular.ttf",
  process.env.TEST_MALAYALAM_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansMalayalam-Regular.ttf",
  process.env.TEST_SINHALA_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansSinhala-Regular.ttf",
  process.env.TEST_THAI_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansThai-Regular.ttf",
  process.env.TEST_LAO_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansLao-Regular.ttf",
  process.env.TEST_KHMER_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansKhmer-Regular.ttf",
  process.env.TEST_MYANMAR_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansMyanmar-Regular.ttf",
  process.env.TEST_TIBETAN_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSerifTibetan-Regular.ttf",
  process.env.TEST_CJK_SC_FONT_PATH ||
    resolve(".local/test-cjk-fonts/NotoSansCJKsc-Regular.otf"),
].join(delimiter);
process.env.PLATFORM_ADMIN_USER_IDS = "";
// This UUID has no account until the isolated platform browser test creates
// one. Never pass the deployment allowlist into a fixture process.
const browserPlatformUser = randomUUID();
process.env.AI_STRATEGY_CREDITS = "5";
process.env.AI_CONTENT_CREDITS = "3";
process.env.AI_SCENE_CREDITS = "1";
delete process.env.SMTP_USER;
delete process.env.SMTP_PASSWORD;
const smtp = new SMTPServer({
  disabledCommands: ["AUTH", "STARTTLS"],
  authOptional: true,
  onData(stream, session, callback) {
    let body = "";
    stream.on("data", (chunk) => (body += chunk.toString()));
    stream.on("end", () => {
      appendFileSync(
        ".local/mailbox.ndjson",
        JSON.stringify({
          to: session.envelope.rcptTo.map((r) => r.address),
          body,
        }) + "\n",
      );
      callback();
    });
  },
});
const processes = [];
let storage;
let processFailure;
function start(cmd, args, log, env = process.env) {
  const child = spawn(cmd, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const file = createWriteStream(`.local/${log}.log`);
  child.stdout.pipe(file);
  child.stderr.pipe(file);
  processes.push(child);
  child.on("error", (error) => {
    processFailure = new Error(`Unable to start ${log}: ${error.message}`);
  });
  return child;
}
function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, {
      env: process.env,
      stdio: ["ignore", "inherit", "inherit"],
    });
    p.on("error", reject);
    p.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`)),
    );
  });
}
const native = process.argv.includes("--native");
const uiOnly = process.argv.includes("--ui-only");
const redisPortArgument = process.argv
  .find((arg) => arg.startsWith("--redis-port="))
  ?.slice("--redis-port=".length);
const redisPort = redisPortArgument ? Number(redisPortArgument) : 6379;
const smtpPortArgument = process.argv
  .find((arg) => arg.startsWith("--smtp-port="))
  ?.slice("--smtp-port=".length);
const smtpPort = smtpPortArgument ? Number(smtpPortArgument) : 1025;
const uiSpec = process.argv
  .find((arg) => arg.startsWith("--ui-spec="))
  ?.slice(10);
const httpSpec = process.argv
  .find((arg) => arg.startsWith("--http-spec="))
  ?.slice(12);
const skipMediaFixtures = process.argv.includes("--skip-media-fixtures");
if (uiSpec && !/^[a-z][a-z0-9-]*\.spec\.ts$/.test(uiSpec))
  throw new Error("Select a test filename such as generated-media.spec.ts.");
if (httpSpec && !/^[a-z-]+\.test\.ts$/.test(httpSpec))
  throw new Error("Select an HTTP test filename such as publications.test.ts.");
if (!Number.isInteger(redisPort) || redisPort < 1024 || redisPort > 65535)
  throw new Error("Select a Redis port between 1024 and 65535.");
if (!Number.isInteger(smtpPort) || smtpPort < 1024 || smtpPort > 65535)
  throw new Error("Select an SMTP port between 1024 and 65535.");
const notificationUiMediaSkip = uiOnly && uiSpec === "notifications.spec.ts";
const notificationHttpMediaSkip =
  ["data-export.test.ts", "notifications.test.ts"].includes(httpSpec) &&
  process.argv.includes("--skip-ui") &&
  process.argv.includes("--skip-recovery");
if (skipMediaFixtures && !notificationHttpMediaSkip && !notificationUiMediaSkip)
  throw new Error(
    "Skipping media fixtures is limited to data-export/notifications HTTP specs with UI and recovery skipped, or the focused notifications UI spec.",
  );
process.env.MOS_TEST_DATABASE = native ? "native" : "pglite";
if (native && process.env.MOS_ALLOW_NATIVE_TESTS !== "isolated-test-services")
  throw new Error(
    "Native tests require isolated DATABASE_URL/REDIS_URL services and MOS_ALLOW_NATIVE_TESTS=isolated-test-services.",
  );
// This harness uses fixed loopback ports (with an explicit Redis override for
// constrained workstations). Never let a test attach to an
// existing Redis, API, web, mail or object-storage service after a bind fails.
for (const port of [
  smtpPort,
  webPort,
  4000,
  4569,
  4998,
  4999,
  ...(!native ? [5433, redisPort] : []),
]) {
  for (const host of ["127.0.0.1", "::1"]) {
    const probe = createServer();
    try {
      await new Promise((resolve, reject) => {
        probe.once("error", reject);
        probe.listen(port, host, resolve);
      });
    } catch (error) {
      if (probe.listening) await new Promise((resolve) => probe.close(resolve));
      if (host === "::1" && error?.code === "EADDRNOTAVAIL") continue;
      throw new Error(
        `Owned fixture requires free ${host}:${port}; refusing to contact an existing service (${error.code || error.message}).`,
      );
    }
    await new Promise((resolve) => probe.close(resolve));
  }
}
mkdirSync(".local", { recursive: true });
writeFileSync(".local/mailbox.ndjson", "");
const db = native ? null : await PGlite.create();
const server = db
  ? new PGLiteSocketServer({
      db,
      port: 5433,
      host: "127.0.0.1",
      maxConnections: 10,
    })
  : null;
const fixtureCalls = {};
const fixtureResearchInputs = new Map();
const fixtureServer = createServer(async (req, res) => {
  if (req.url?.startsWith("/research-input?")) {
    const prompt = new URL(req.url, "http://127.0.0.1:4999").searchParams.get(
      "prompt",
    );
    const captured = fixtureResearchInputs.get(prompt);
    res.writeHead(captured ? 200 : 404, { "Content-Type": "application/json" });
    res.end(JSON.stringify(captured || {}));
    return;
  }
  if (req.url === "/stats") {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(fixtureCalls));
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (req.url?.startsWith("/primary")) {
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end("{}");
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }
  const strategy = {
    title: "Test-only strategy",
    goal: "Qualified conversations",
    audience: "Small teams",
    positioning: "Useful advice",
    pillars: [{ name: "Education", purpose: "Explain the problem" }],
    ideas: [
      {
        title: "A test idea",
        hook: "A useful question",
        platform: "LinkedIn",
        format: "Text",
        purpose: "Help the reader",
        cta: "Share your experience",
      },
    ],
    cadence: "One thoughtful draft",
    experiments: ["Compare two hooks"],
    assumptions: ["Fixture for automated tests; not live AI output"],
  };
  const draft = {
    title: "Test-only generated draft",
    platform: "LinkedIn",
    format: "Text",
    hook: "A useful question",
    body: "This is an automated provider fixture used only in testing.",
    cta: "Share your experience.",
    scenes: [],
  };
  const supplied = JSON.parse(parsed.messages?.[1]?.content || "{}");
  const input = supplied.input || {};
  const source = supplied.brand?.research?.evidence?.[0];
  strategy.recommendations = source
    ? [
        {
          id: "synthetic-recommendation",
          recommendation:
            "Test an educational post based on the supplied observation",
          basis: "RESEARCH",
          sourceRefs: [
            {
              sourceId: source.id,
              revision: source.revision,
              quote: source.summary,
            },
          ],
          assumption: "Synthetic fixture; relevance requires human review",
        },
      ]
    : [
        {
          id: "synthetic-assumption",
          recommendation: "Test an educational post with the proposed audience",
          basis: "ASSUMPTION",
          sourceRefs: [],
          assumption:
            "No usable research supplied; validate this synthetic hypothesis",
        },
      ];
  if (input.prompt?.startsWith("REF_UNKNOWN:"))
    strategy.recommendations[0] = {
      ...strategy.recommendations[0],
      basis: "RESEARCH",
      sourceRefs: [
        {
          sourceId: "00000000-0000-4000-8000-000000000001",
          revision: 1,
          quote: "Unknown synthetic source excerpt",
        },
      ],
    };
  if (input.prompt?.startsWith("REF_QUOTE:"))
    strategy.recommendations[0].sourceRefs[0].quote =
      "This synthetic quotation was never supplied";
  if (input.prompt?.startsWith("REF_MISSING:")) delete strategy.recommendations;
  fixtureResearchInputs.set(input.prompt || "unknown", {
    research: supplied.brand?.research ?? null,
    system: parsed.messages?.[0]?.content,
  });
  if (fixtureResearchInputs.size > 100)
    fixtureResearchInputs.delete(fixtureResearchInputs.keys().next().value);
  fixtureCalls[input.prompt || "unknown"] =
    (fixtureCalls[input.prompt || "unknown"] || 0) + 1;
  if (input.prompt?.startsWith("HOLD:")) {
    // Test-only provider holds the connection until a worker interruption closes it.
    const timer = setTimeout(() => {
      if (!res.destroyed) res.end("{}");
    }, 90000);
    res.on("close", () => clearTimeout(timer));
    return;
  }
  const output = parsed.messages?.[0]?.content?.includes("task scene")
    ? { ...input.scene, onScreenText: "A rewritten QA scene" }
    : parsed.messages?.[0]?.content?.includes("task strategy")
      ? strategy
      : draft;
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      choices: [
        {
          message: {
            content: input.prompt?.startsWith("INVALID:")
              ? '{"invalid":"test-only"}'
              : JSON.stringify(output),
          },
        },
      ],
      usage: { prompt_tokens: 200, completion_tokens: 100 },
    }),
  );
});
let failed = false;
try {
  const localRedis = resolve(".local/test-tools/redis-7.2.11/src/redis-server");
  const redisBinary =
    process.env.TEST_REDIS_BINARY ||
    (existsSync(localRedis) ? localRedis : "redis-server");
  if (!native) {
    try {
      await run(redisBinary, ["--version"]);
    } catch (error) {
      throw new Error(
        `Redis test runtime is unavailable: ${error.message}. Install redis-server, set TEST_REDIS_BINARY, or run python3 scripts/install_test_redis.py.`,
      );
    }
  }
  storage = await startTestStorage();
  if (!skipMediaFixtures) {
    mkdirSync(".local/media-fixtures", { recursive: true });
    // This PNG contains two English labels. Give drawtext an existing file:
    // some Windows FFmpeg builds crash when falling back to fontconfig.
    const labelFont =
      process.platform === "win32"
        ? "/Windows/Fonts/arial.ttf"
        : "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
    if (!existsSync(labelFont))
      throw new Error(`Missing media fixture font: ${labelFont}`);
    await run(process.env.FFMPEG_PATH || "ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x194b37:s=640x640:d=1",
      "-vf",
      `drawbox=x=55:y=70:w=530:h=500:color=0xc7f06b:t=8,drawtext=fontfile=${labelFont}:text='ORGANIC STUDIO':fontcolor=white:fontsize=38:x=(w-tw)/2:y=270,drawtext=fontfile=${labelFont}:text='QA MEDIA FIXTURE':fontcolor=white:fontsize=22:x=(w-tw)/2:y=335`,
      "-frames:v",
      "1",
      "-threads",
      "1",
      ".local/media-fixtures/product.png",
    ]);
    await run(process.env.FFMPEG_PATH || "ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=2",
      "-ac",
      "2",
      ".local/media-fixtures/tone.wav",
    ]);
    await run(process.env.FFMPEG_PATH || "ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=48000:cl=stereo",
      "-t",
      "60",
      "-c:a",
      "pcm_s16le",
      ".local/media-fixtures/large-audio.wav",
    ]);
    await run(process.env.FFMPEG_PATH || "ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x240:rate=30:duration=2",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "-pix_fmt",
      "yuv420p",
      ".local/media-fixtures/clip.mp4",
    ]);
    // Solid-color edge markers distinguish letterboxing from centered cropping
    // in decoded output without relying on screenshots or filter-string mocks.
    for (const [name, size, boxes, video] of [
      [
        "motion-square.png",
        "800x800",
        "drawbox=x=200:y=200:w=400:h=400:color=red:t=fill",
        false,
      ],
      ["framing-thin-wide.png", "8192x2", "null", false],
      ["framing-thin-tall.png", "2x8192", "null", false],
      [
        "framing-wide.png",
        "800x400",
        "drawbox=x=0:y=0:w=200:h=400:color=red:t=fill,drawbox=x=600:y=0:w=200:h=400:color=blue:t=fill",
        false,
      ],
      [
        "framing-wide.mp4",
        "800x400",
        "drawbox=x=0:y=0:w=200:h=400:color=red:t=fill,drawbox=x=600:y=0:w=200:h=400:color=blue:t=fill",
        true,
      ],
      [
        "framing-tall.png",
        "400x800",
        "drawbox=x=0:y=0:w=400:h=200:color=red:t=fill,drawbox=x=0:y=600:w=400:h=200:color=blue:t=fill",
        false,
      ],
    ]) {
      await run(process.env.FFMPEG_PATH || "ffmpeg", [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-nostdin",
        "-f",
        "lavfi",
        "-i",
        `color=c=0x00ff00:s=${size}:r=30:d=1`,
        "-vf",
        boxes,
        "-threads",
        "1",
        ...(video
          ? ["-c:v", "libx264", "-pix_fmt", "yuv420p"]
          : ["-frames:v", "1"]),
        `.local/media-fixtures/${name}`,
      ]);
    }
    // Check fixture integrity before testing uploads; a broken fixture is not
    // evidence of an application upload failure.
    const { probeMedia, validateProbe } =
      await import("../dist/packages/core/media.js");
    for (const [name, kind] of [
      ["product.png", "IMAGE"],
      ["tone.wav", "AUDIO"],
      ["large-audio.wav", "AUDIO"],
      ["clip.mp4", "VIDEO"],
      ["framing-wide.png", "IMAGE"],
      ["framing-wide.mp4", "VIDEO"],
      ["framing-tall.png", "IMAGE"],
      ["framing-thin-wide.png", "IMAGE"],
      ["framing-thin-tall.png", "IMAGE"],
    ])
      validateProbe(await probeMedia(`.local/media-fixtures/${name}`), kind);
  }
  if (server) await server.start();
  if (!native)
    process.env.DATABASE_URL =
      "postgresql://postgres:postgres@127.0.0.1:5433/postgres?schema=public&connection_limit=1&pgbouncer=true";
  if (!native) process.env.REDIS_URL = `redis://127.0.0.1:${redisPort}`;
  await new Promise((r) => smtp.listen(smtpPort, "127.0.0.1", r));
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_PORT = String(smtpPort);
  await new Promise((r) => fixtureServer.listen(4999, "127.0.0.1", r));
  delete process.env.AI_DAILY_JOB_LIMIT;
  process.env.AI_PRIMARY_ENABLED = "true";
  process.env.AI_FALLBACK_ENABLED = "true";
  process.env.AI_PRIMARY_URL = "http://127.0.0.1:4999/primary";
  process.env.AI_PRIMARY_KEY = "test-fixture";
  process.env.AI_PRIMARY_MODEL = "fixture";
  process.env.AI_PRIMARY_QUALITY = "premium";
  process.env.AI_PRIMARY_CAPABILITIES = "text,json,strategy,content,scene";
  process.env.AI_FALLBACK_URL = "http://127.0.0.1:4999/fallback";
  process.env.AI_FALLBACK_KEY = "test-fixture";
  process.env.AI_FALLBACK_MODEL = "fixture";
  process.env.AI_FALLBACK_QUALITY = "premium";
  process.env.AI_FALLBACK_CAPABILITIES = "text,json,strategy,content,scene";
  delete process.env.TEST_DISPOSABLE_REDIS_PID;
  if (!native) {
    const testRedis = start(
      redisBinary,
      [
        "--bind",
        "127.0.0.1",
        "--port",
        String(redisPort),
        // Disabling saves alone still allows Redis to load a local dump.rdb.
        "--dbfilename",
        `fixture-${randomUUID()}.rdb`,
        "--save",
        "",
        "--appendonly",
        "no",
      ],
      "redis",
    );
    process.env.TEST_DISPOSABLE_REDIS_PID = String(testRedis.pid);
  }
  process.env.MOS_ISOLATED_TEST_HARNESS = "true";
  await new Promise((r) => mediaFixture.listen(4998, "127.0.0.1", r));
  process.env.MEDIA_GENERATION_ENABLED = "true";
  process.env.OPENAI_MEDIA_API_KEY = "isolated-media-fixture";
  process.env.OPENAI_MEDIA_BASE_URL = "http://127.0.0.1:4998/v1";
  for (const kind of ["IMAGE", "VIDEO", "VOICE"]) {
    process.env[`MEDIA_${kind}_MODEL`] = `fixture-${kind.toLowerCase()}`;
    process.env[`MEDIA_${kind}_ESTIMATE_USD`] = "0.1";
    process.env[`MEDIA_${kind}_CREDITS`] = "2";
  }
  process.env.MEDIA_IMAGE_EDIT_ESTIMATE_USD = "0.2";
  process.env.MEDIA_IMAGE_EDIT_CREDITS = "3";
  await run("node", [
    "node_modules/prisma/build/index.js",
    "migrate",
    "deploy",
  ]);
  start("node", ["dist/apps/api/src/main.js"], "api", {
    ...process.env,
    PLATFORM_ADMIN_USER_IDS: browserPlatformUser,
    PLATFORM_QUEUE_AGE_ENABLED: "true",
    PLATFORM_QUEUE_AGE_PREVIEW_IDS: browserPlatformUser,
  });
  process.env.TEST_AI_WORKER_PID = String(
    start("node", ["dist/apps/api/src/worker.js"], "worker").pid,
  );
  process.env.TEST_MEDIA_WORKER_PID = String(
    start(
      "node",
      ["dist/apps/api/src/media-generation-worker.js"],
      "media-worker",
    ).pid,
  );
  process.env.TEST_RENDER_WORKER_PID = String(
    start("node", ["dist/apps/api/src/render-worker.js"], "render-worker").pid,
  );
  process.env.MOS_ISOLATED_TEST_HARNESS = "true";
  start(
    "node",
    [
      "node_modules/next/dist/bin/next",
      process.argv.includes("--production-web") ? "start" : "dev",
      "apps/web",
      "-p",
      String(webPort),
      "-H",
      "127.0.0.1",
    ],
    "web",
    {
      ...process.env,
      NODE_ENV: process.argv.includes("--production-web")
        ? "production"
        : "development",
    },
  );
  async function ready(url) {
    for (let i = 0; i < 60; i++) {
      if (processFailure) throw processFailure;
      try {
        if ((await fetch(url)).ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`Not ready: ${url}`);
  }
  await ready("http://127.0.0.1:4000/api/health");
  await ready(`http://127.0.0.1:${webPort}`);
  if (!uiOnly)
    await run("node", [
      "--import",
      "tsx",
      "--test",
      "--test-concurrency=1",
      httpSpec
        ? `tests/integration/${httpSpec}`
        : "tests/integration/*.test.ts",
    ]);
  if (!process.argv.includes("--skip-ui")) {
    // HTTP and browser suites are separate disposable phases but share one
    // loopback IP. Reset only their accumulated API rate counter so the last
    // browser case does not inherit hundreds of fixture calls from HTTP tests.
    // Production rate limiting stays enabled throughout both phases.
    if (!uiOnly) {
      const { default: Redis } = await import("ioredis");
      const redis = new Redis(process.env.REDIS_URL);
      try {
        let cursor = "0";
        do {
          const [next, keys] = await redis.scan(
            cursor,
            "MATCH",
            "rate:api:*",
            "COUNT",
            100,
          );
          cursor = next;
          if (keys.length) await redis.del(...keys);
        } while (cursor !== "0");
      } finally {
        redis.disconnect();
      }
    }
    if (!process.env.CHROMIUM_EXECUTABLE_PATH) {
      const { readFileSync, writeFileSync, chmodSync } =
        await import("node:fs");
      const { brotliDecompressSync } = await import("node:zlib");
      writeFileSync(
        ".local/chromium",
        brotliDecompressSync(
          readFileSync("node_modules/@sparticuz/chromium/bin/chromium.br"),
        ),
      );
      chmodSync(".local/chromium", 0o755);
      process.env.CHROMIUM_EXECUTABLE_PATH = process.cwd() + "/.local/chromium";
    }
    process.env.MOS_TEST_PLATFORM_USER_ID = browserPlatformUser;
    await run("node", [
      "node_modules/playwright/cli.js",
      "test",
      ...(uiSpec ? [`tests/ui/${uiSpec}`] : []),
    ]);
  }
  if (!uiOnly && !process.argv.includes("--skip-recovery"))
    await run("node", [
      "--import",
      "tsx",
      "--test",
      "--test-concurrency=1",
      "tests/recovery/*.test.ts",
    ]);
  console.log(
    uiOnly
      ? `Selected UI verification passed (${uiSpec || "all browser specs"}); HTTP/recovery suites skipped.`
      : httpSpec ||
          process.argv.includes("--skip-ui") ||
          process.argv.includes("--skip-recovery")
        ? `Selected verification passed (HTTP: ${httpSpec || "all"}; UI: ${process.argv.includes("--skip-ui") ? "skipped" : uiSpec || "all"}; recovery: ${process.argv.includes("--skip-recovery") ? "skipped" : "all"}).`
        : native
          ? "Verification passed against configured native PostgreSQL and Redis."
          : "Local verification passed. Database: PGlite WASM PostgreSQL; Redis: native test binary.",
  );
} catch (e) {
  failed = true;
  console.error(e.message);
} finally {
  for (const p of processes) p.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 500));
  for (const p of processes) if (p.exitCode === null) p.kill("SIGKILL");
  mediaFixture.closeAllConnections();
  mediaFixture.close();
  fixtureServer.close();
  smtp.close();
  await storage?.close();
  if (server) await server.stop();
  if (db) await db.close();
}
process.exit(failed ? 1 : 0);
