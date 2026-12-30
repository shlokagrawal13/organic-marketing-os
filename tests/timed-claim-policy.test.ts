import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateClaimPolicy } from "../packages/core/claim-policy";
import { contentInput, checkContent } from "../packages/core/content";
import {
  claimPolicyForContent,
  isCurrentClaimEvidence,
  readCalendarDraft,
} from "../apps/api/src/claim-reviews";

const source = {
  title: "Overview",
  hook: "Our process",
  body: "Plan a campaign",
  cta: "Learn more",
  platform: "YouTube",
  format: "Video",
};
const opening = {
  id: "opening",
  purpose: "Intro",
  duration: 4,
  voiceover: "An introduction",
  visual: "A scene",
  onScreenText: "Overview",
  caption: "",
  transition: "Cut",
  music: "",
  sfx: "",
  cta: "",
};
const cues = [
  { start: 0, end: 1, text: "Trusted by 500 customers" },
  { start: 1, end: 2, text: "Research-backed" },
  { start: 2, end: 3, text: "Trusted by 500 customers" },
];

test("timed captions require distinct evidence even when cue text repeats", () => {
  const draft = { ...source, scenes: [{ ...opening, captionCues: cues }] };
  const policy = claimPolicyForContent(draft);
  assert.deepEqual(
    policy.claims.map((c) => c.location),
    cues.map((_, i) => `scenes[0].captionCues[${i}].text`),
  );
  assert.equal(new Set(policy.claims.map((c) => c.id)).size, 3);
  assert.deepEqual(readCalendarDraft(draft)?.policy, policy);
  const prior = claimPolicyForContent({ ...source, scenes: [opening] });
  assert.notEqual(prior.claimSetFingerprint, policy.claimSetFingerprint);
  assert.equal(
    isCurrentClaimEvidence(
      policy,
      "workspace",
      {
        organizationId: "workspace",
        policyVersion: prior.policyVersion,
        claimSetFingerprint: prior.claimSetFingerprint,
        resolutions: [],
      },
      new Date(),
    ),
    false,
  );
  assert.deepEqual(
    evaluateClaimPolicy({ ...source, scenes: [opening] }),
    evaluateClaimPolicy({
      ...source,
      scenes: [{ ...opening, captionCues: [] }],
    }),
  );
});

test("unsupported guarantees block approval across audience-facing scene fields", () => {
  const guarantee = "Guaranteed results";
  for (const extra of [
    { onScreenText: guarantee },
    { cta: guarantee },
    { caption: guarantee },
    { captionCues: [{ start: 0, end: 1, text: guarantee }] },
  ]) {
    const draft = contentInput.parse({
      ...source,
      scenes: [{ ...opening, ...extra }],
    });
    assert.equal(checkContent(draft).passed, false, JSON.stringify(extra));
  }
  assert.equal(
    checkContent(
      contentInput.parse({ ...source, title: guarantee, scenes: [opening] }),
    ).passed,
    false,
  );
  assert.equal(
    checkContent(
      contentInput.parse({
        ...source,
        scenes: [{ ...opening, visual: guarantee }],
      }),
    ).passed,
    true,
  );
});

test("a fifty-first signal cannot reuse evidence covering just the first fifty", () => {
  const draft = {
    ...source,
    body: "35% growth. ".repeat(50),
    scenes: [opening],
  };
  const full = claimPolicyForContent(draft);
  const overflow = claimPolicyForContent({
    ...draft,
    scenes: [{ ...opening, captionCues: [cues[0]] }],
  });
  const review = {
    organizationId: "workspace",
    policyVersion: full.policyVersion,
    claimSetFingerprint: full.claimSetFingerprint,
    resolutions: full.claims.map(({ id }) => ({
      claimId: id,
      disposition: "OWNER_OVERRIDE",
      overrideReason: "Owner reviewed the original statement.",
      acknowledged: true,
    })),
  };
  assert.equal(full.claims.length, 50);
  assert.equal(
    isCurrentClaimEvidence(full, "workspace", review, new Date()),
    true,
  );
  assert.equal(overflow.claims.length, 50);
  assert.equal(
    isCurrentClaimEvidence(overflow, "workspace", review, new Date()),
    false,
  );
});
