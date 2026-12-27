import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveNotificationLink } from "../apps/web/app/notification-links";

test("Growth notifications accept only the canonical current workspace destination", () => {
  const base = "/workspaces/org-a";
  assert.deepEqual(resolveNotificationLink(base, base + "/growth"), {
    kind: "growth",
  });
  for (const link of [
    "/workspaces/org-b/growth",
    "/workspaces/org-b/../org-a/growth",
    "https://organic-notification.invalid" + base + "/growth",
    base + "/growth?record=other",
    base + "/growth#other",
    base + "/growth/extra",
    base + "/growth/",
    base + "/content/one%2Ftwo",
    base + "/content/one?private=true",
    base + "/content/../growth",
  ])
    assert.equal(resolveNotificationLink(base, link), null);
  assert.equal(resolveNotificationLink("", "/growth"), null);
});
