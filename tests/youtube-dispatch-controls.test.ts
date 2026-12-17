import { test } from "node:test";
import assert from "node:assert/strict";
import { youtubeDispatchControls } from "../packages/core/youtube-dispatch-controls";
import {
  youtubePolicyMaintenanceLifetimeMs,
  youtubePolicyVersion,
  youtubePolicySourceFingerprint,
} from "../packages/core/youtube-policy";

test("YouTube switches preserve exact opt-in and never promote scheduled uploads over live controls", () => {
  const now = new Date("2026-12-17T01:00:00Z");
  const policy = {
    YOUTUBE_POLICY_REVIEWED_AT: now.toISOString(),
    YOUTUBE_POLICY_REVIEWED_VERSION: youtubePolicyVersion,
    YOUTUBE_POLICY_SOURCE_FINGERPRINT: youtubePolicySourceFingerprint,
  };
  for (const live of [undefined, "false", "true", "TRUE", " true ", "1", ""])
    for (const scheduled of [undefined, "false", "true", "TRUE", ""]) {
      const state = youtubeDispatchControls(
        {
          ...policy,
          YOUTUBE_LIVE_DISPATCH_ENABLED: live,
          YOUTUBE_SCHEDULED_DISPATCH_ENABLED: scheduled,
        },
        now,
      );
      assert.equal(state.manual === "enabled", live === "true");
      assert.equal(state.reconciliation === "enabled", live === "true");
      assert.equal(
        state.scheduled === "enabled",
        live === "true" && scheduled === "true",
      );
      if (scheduled === "true" && live !== "true")
        assert.equal(state.scheduled, "live_required");
    }
});
test("expired or missing maintenance blocks new uploads but keeps status-only reconciliation separate", () => {
  const now = new Date("2026-12-17T01:00:00Z");
  const enabled = {
    YOUTUBE_LIVE_DISPATCH_ENABLED: "true",
    YOUTUBE_SCHEDULED_DISPATCH_ENABLED: "true",
  };
  const hold = {
    manual: "review_required",
    scheduled: "review_required",
    reconciliation: "enabled",
  };
  assert.deepEqual(youtubeDispatchControls(enabled, now), hold);
  const config = {
    ...enabled,
    YOUTUBE_POLICY_REVIEWED_AT: now.toISOString(),
    YOUTUBE_POLICY_REVIEWED_VERSION: youtubePolicyVersion,
    YOUTUBE_POLICY_SOURCE_FINGERPRINT: youtubePolicySourceFingerprint,
  };
  const expires = now.getTime() + youtubePolicyMaintenanceLifetimeMs;
  assert.equal(
    youtubeDispatchControls(config, new Date(expires - 1)).scheduled,
    "enabled",
  );
  assert.deepEqual(youtubeDispatchControls(config, new Date(expires)), hold);
  assert.deepEqual(
    youtubeDispatchControls(
      { ...config, YOUTUBE_POLICY_SOURCE_FINGERPRINT: "wrong" },
      now,
    ),
    hold,
  );
});
