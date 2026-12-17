import { youtubePolicyMaintenanceCurrent } from "./youtube-policy";

type Controls = Parameters<typeof youtubePolicyMaintenanceCurrent>[0] & {
  YOUTUBE_LIVE_DISPATCH_ENABLED?: string;
  YOUTUBE_SCHEDULED_DISPATCH_ENABLED?: string;
};

function switchState(value: string | undefined) {
  if (value === "true") return "enabled";
  return value === undefined || value === "false" ? "disabled" : "invalid";
}

// Deployment checks only. Workspace approval, revision, actor, connection,
// schedule and duplicate-send checks still apply at the point of dispatch.
export function youtubeDispatchControls(config: Controls, now = new Date()) {
  const live = switchState(config.YOUTUBE_LIVE_DISPATCH_ENABLED);
  const schedule = switchState(config.YOUTUBE_SCHEDULED_DISPATCH_ENABLED);
  const manual =
    live !== "enabled"
      ? live
      : youtubePolicyMaintenanceCurrent(config, now)
        ? "enabled"
        : "review_required";
  return {
    manual,
    scheduled:
      schedule !== "enabled"
        ? schedule
        : live !== "enabled"
          ? "live_required"
          : manual,
    // Checking an existing upload session never initiates a new upload.
    reconciliation: live,
  } as const;
}
