import "../support/isolated";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const db = new PrismaClient();
const orgs: string[] = [];
const users: string[] = [];
const base = process.env.TEST_API_URL || "http://127.0.0.1:4000/api";

function client() {
  let cookie = "";
  return {
    async call(path: string, method = "GET", data?: unknown) {
      const r = await fetch(base + path, {
        method,
        headers: {
          cookie,
          "X-Requested-With": "MarketingOS",
          "Content-Type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      });
      const set = r.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0]!;
      return { status: r.status, body: await r.json() };
    },
    async upload(org: string, bytes: Buffer, name: string, mime: string) {
      const form = new FormData();
      form.set("file", new Blob([new Uint8Array(bytes)], { type: mime }), name);
      form.set("rightsConfirmed", "true");
      form.set("tags", "video-studio, completion");
      form.set("rightsNote", "Synthetic fixture for Video Studio completion");
      const r = await fetch(base + `/workspaces/${org}/assets`, {
        method: "POST",
        headers: { cookie, "X-Requested-With": "MarketingOS" },
        body: form,
      });
      return { status: r.status, body: await r.json() };
    },
  };
}

after(async () => {
  await db.renderJob.deleteMany({ where: { organizationId: { in: orgs } } });
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

test(
  "Video Studio HTTP contract: scene audio options, music fades, idempotent render requestKey, stale-revision approval rejection, and tenant isolation",
  { timeout: 120000 },
  async () => {
    await resetFixtureRateBudget();
    const owner = client();
    const outsider = client();
    const suffix = randomUUID();
    for (const [c, name] of [
      [owner, "VS Owner"],
      [outsider, "VS Outsider"],
    ] as const) {
      const reg = await c.call("/auth/register", "POST", {
        name,
        email: `${name.replaceAll(" ", "")}-${suffix}@example.test`,
        password: "A secure test password 123",
      });
      assert.equal(reg.status, 201);
      users.push(reg.body.user.id);
      const org = await c.call("/organizations", "POST", {
        name: `${name} org`,
        timezone: "UTC",
      });
      assert.equal(org.status, 201);
      orgs.push(org.body.id);
    }

    const root = `/workspaces/${orgs[0]}`;
    const img = await owner.upload(
      orgs[0]!,
      readFileSync(".local/media-fixtures/product.png"),
      "vs-img.png",
      "image/png",
    );
    const wav = await owner.upload(
      orgs[0]!,
      readFileSync(".local/media-fixtures/tone.wav"),
      "vs-tone.wav",
      "audio/wav",
    );
    assert.equal(img.status, 201);
    assert.equal(wav.status, 201);

    const content = await owner.call(`${root}/content`, "POST", {
      title: "VS Completion HTTP Draft",
      platform: "YouTube",
      format: "Video",
      hook: "Hook text",
      body: "Body copy",
      cta: "Try now",
      scenes: [
        {
          id: "vs-s1",
          purpose: "Opening",
          duration: 2,
          voiceover: "Welcome",
          visual: "Product",
          visualFit: "cover",
          cameraMotion: "slow-zoom",
          onScreenText: "One",
          caption: "Fallback",
          captionCues: [{ start: 0.25, end: 1.5, text: "First cue" }],
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: img.body.asset.id,
          audioAssetId: wav.body.asset.id,
          audioVolume: 0.5,
          audioMuted: false,
          audioStartOffset: 0.25,
        },
        {
          id: "vs-s2",
          purpose: "Muted close",
          duration: 2,
          voiceover: "",
          visual: "",
          visualFit: "contain",
          cameraMotion: "static",
          onScreenText: "Two",
          caption: "Close",
          captionCues: [],
          transition: "Fade",
          music: "",
          sfx: "",
          cta: "Act",
          visualAssetId: null,
          audioAssetId: wav.body.asset.id,
          audioMuted: true,
        },
      ],
    });
    assert.equal(content.status, 201);
    assert.equal(content.body.scenes[0].audioVolume, 0.5);
    assert.equal(content.body.scenes[0].audioStartOffset, 0.25);
    assert.equal(content.body.scenes[1].audioMuted, true);

    // Invalid audioVolume > 1 rejected strictly.
    const badVol = await owner.call(
      `${root}/content/${content.body.id}`,
      "PUT",
      {
        revision: content.body.revision,
        title: content.body.title,
        platform: "YouTube",
        format: "Video",
        hook: "Hook text",
        body: "Body copy",
        cta: "Try now",
        scenes: [{ ...content.body.scenes[0], audioVolume: 5 }],
      },
    );
    assert.equal(badVol.status, 400);

    // Idempotent render requestKey returns same job without duplication.
    const requestKey = randomUUID();
    const renderPayload = {
      contentId: content.body.id,
      revision: content.body.revision,
      requestKey,
      options: {
        aspect: "16:9",
        resolution: "720",
        captions: true,
        musicAssetId: wav.body.asset.id,
        musicVolume: 0.2,
        musicFadeIn: 0.4,
        musicFadeOut: 0.4,
        background: "#183c2b",
      },
    };
    const r1 = await owner.call(`${root}/renders`, "POST", renderPayload);
    const r2 = await owner.call(`${root}/renders`, "POST", renderPayload);
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    assert.equal(r1.body.id, r2.body.id);

    // Conflicting reuse of same requestKey returns 409.
    const rConflict = await owner.call(`${root}/renders`, "POST", {
      ...renderPayload,
      options: { ...renderPayload.options, musicVolume: 0.3 },
    });
    assert.equal(rConflict.status, 409);

    // Cross-tenant read denied.
    assert.equal(
      (await outsider.call(`${root}/renders/${r1.body.id}`)).status,
      404,
    );

    // Wait for worker completion? Actually check only if online, else cancel cleanly
    // so HTTP tests pass fast even if worker is separate; wait up to 45s when online.
    const status = await owner.call(`${root}/assets/status`);
    if (status.body.renderWorkerOnline) {
      let job = r1.body;
      for (
        let i = 0;
        i < 45 && ["QUEUED", "RUNNING"].includes(job.status);
        i++
      ) {
        await new Promise((r) => setTimeout(r, 1000));
        job = (await owner.call(`${root}/renders/${r1.body.id}`)).body;
      }
      assert.equal(job.status, "SUCCEEDED");
      // Editing content bumps revision and blocks approving the old render!
      const edited = await owner.call(
        `${root}/content/${content.body.id}`,
        "PUT",
        {
          revision: content.body.revision,
          title: "VS Completion Revised",
          platform: "YouTube",
          format: "Video",
          hook: "Hook text",
          body: "Body copy",
          cta: "Try now",
          scenes: content.body.scenes,
        },
      );
      assert.equal(edited.status, 200);
      assert.equal(
        (
          await owner.call(
            `${root}/content/${content.body.id}/review`,
            "POST",
            { revision: edited.body.revision },
          )
        ).status,
        201,
      );
      assert.equal(
        (
          await owner.call(
            `${root}/content/${content.body.id}/approve`,
            "POST",
            {
              revision: edited.body.revision,
              factsAndRightsReviewed: true,
            },
          )
        ).status,
        201,
      );
      const staleApprove = await owner.call(
        `${root}/renders/${r1.body.id}/approve`,
        "POST",
        { reviewed: true },
      );
      assert.equal(staleApprove.status, 409);

      // Version history restore creates a new draft revision and clears approval.
      const restored = await owner.call(
        `${root}/content/${content.body.id}/restore/1`,
        "POST",
        { revision: edited.body.revision },
      );
      assert.equal(restored.status, 201);
      assert.equal(restored.body.status, "DRAFT");
      assert.equal(restored.body.revision, edited.body.revision + 1);
      assert.equal(restored.body.approvedAt, null);
    } else {
      await owner.call(`${root}/renders/${r1.body.id}/cancel`, "POST");
    }
  },
);
