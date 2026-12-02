import assert from "node:assert/strict";
import { test } from "node:test";
import { interruptPhysicalWorkers } from "../scripts/physical-worker-interruption.mjs";

test("physical capture keeps barrier-held worker leases live until process kill", async () => {
  const project = "omos-compose-verify-0123456789abcdef-restore";
  const names = [`${project}-crash-render`, `${project}-crash-media`];
  const killed = new Set<string>();
  const events: string[] = [];
  let redisSizeReads = 0;

  const command = async (args: string[]) => {
    const [verb, ...rest] = args;
    if (verb === "inspect") {
      const name = rest[0];
      const kind = name.endsWith("-crash-render") ? "render" : "media";
      const isKilled = killed.has(name);
      return JSON.stringify([
        {
          Id: `${name}-id`,
          Config: {
            Cmd: ["node"],
            Labels: {
              "com.docker.compose.project": project,
              "com.docker.compose.service":
                kind === "render" ? "render-worker" : "media-worker",
            },
          },
          HostConfig: { RestartPolicy: { Name: "no" } },
          State: {
            Running: !isKilled,
            Pid: isKilled ? 0 : 123,
            ExitCode: isKilled ? 137 : 0,
            FinishedAt: "synthetic-finished-at",
            Paused: false,
          },
          RestartCount: 0,
        },
      ]);
    }
    if (verb === "kill") {
      events.push("worker-kill");
      killed.add(rest.at(-1)!);
      return "";
    }
    if (verb === "volume" && rest[0] === "inspect")
      return JSON.stringify([
        { Labels: { "com.docker.compose.project": project } },
      ]);
    if (verb === "rm" && rest[0] === "-f") return "";
    throw new Error(`Unexpected Docker command: ${args.join(" ")}`);
  };

  const compose = async (_project: string, args: string[]) => {
    if (args[0] === "run") {
      events.push("worker-start");
      return "";
    }
    if (args[0] === "config")
      return JSON.stringify({
        volumes: { redis_data: { name: `${project}_redis_data` } },
      });
    if (args[0] === "exec" && args.at(-1) === "DBSIZE") {
      redisSizeReads++;
      return redisSizeReads === 1 ? "4" : "0";
    }
    if (args[0] === "exec" && args.at(-1) === "FLUSHALL") return "OK";
    throw new Error(`Unexpected Compose command: ${args.join(" ")}`);
  };

  const result = await interruptPhysicalWorkers({
    project,
    nonce: "0123456789abcdef",
    appState: {
      ids: { "pitr-a": "pitr-a", render: "render-id", media: "media-id" },
      mediaFixture: { outputKey: "pitr-a/generated/media-id/retained.png" },
    },
    compose,
    command,
    node: async (_project, mode) => {
      if (mode === "physical-media-process-barriers")
        return { barriers: [], media: null };
      if (mode === "physical-media-process-expiry") {
        events.push("lease-expiry");
        assert.equal(killed.size, names.length);
        return { elapsedMs: 0 };
      }
      throw new Error(`Unexpected fixture mode: ${mode}`);
    },
    query: async () => "",
    preparePoint: async () => ({ target: "synthetic" }),
    capturePoint: async (
      _barrier,
      _prepared,
      killWorkersBeforeSourceRestart,
    ) => {
      events.push("physical-capture");
      assert.equal(killed.size, 0);
      assert.equal(events.includes("worker-pause"), false);
      assert.equal(typeof killWorkersBeforeSourceRestart, "function");
      await killWorkersBeforeSourceRestart();
      events.push("source-restart");
      return { captureSha256: "a".repeat(64) };
    },
    snapshot: async () => ({ rows: "unchanged" }),
  });

  const capture = events.indexOf("physical-capture");
  const firstKill = events.indexOf("worker-kill");
  const lastKill = events.lastIndexOf("worker-kill");
  const sourceRestart = events.indexOf("source-restart");
  const expiry = events.indexOf("lease-expiry");
  assert.ok(capture >= 0 && capture < firstKill);
  assert.ok(lastKill < sourceRestart);
  assert.ok(lastKill < expiry);
  assert.equal(
    events.filter((event) => event === "worker-kill").length,
    names.length,
  );
  assert.equal(result.physicalPoint?.heldActualWorkerProcesses, names.length);
  assert.equal(
    result.checks.actualWorkerProcessesKilledAtAcknowledgedBoundaries,
    true,
  );
});
