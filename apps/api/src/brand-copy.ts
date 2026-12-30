import {
  audienceCopyFields,
  type ClaimPolicyContent,
} from "../../../packages/core/claim-policy";

function normalize(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ");
}

function describeField(path: string) {
  const labels: Record<string, string> = {
    cta: "call to action",
    onScreenText: "on-screen text",
  };
  const scene = /^scenes\[(\d+)\]\.(\w+)(?:\[(\d+)\]\.text)?$/u.exec(path);
  if (!scene) return "the " + (labels[path] ?? path);
  const [, index, key, cue] = scene;
  const name =
    cue === undefined
      ? (labels[key] ?? key)
      : "timed caption " + (Number(cue) + 1);
  return "scene " + (Number(index) + 1) + ", " + name;
}

// A literal match is a review hint. Keep both the list and matched copy out
// of the response and never combine text across separate fields.
export function brandCopyWarning(content: ClaimPolicyContent, dna: unknown) {
  if (!dna || typeof dna !== "object" || !("avoid" in dna)) return null;
  const { avoid } = dna;
  if (typeof avoid !== "string" || avoid.length > 4000) return null;
  const terms = new Set(
    avoid
      .split(/[\n\r,;]+/u)
      .map(normalize)
      .filter(Boolean),
  );
  if (!terms.size) return null;
  const literals = Array.from(terms, (term) =>
    term.replace(/[.*+?^$()|[\]{}\\]/gu, "\\$&"),
  );
  const word = "[\\p{L}\\p{M}\\p{N}_]";
  const pattern = new RegExp(
    "(?<!" + word + ")(?:" + literals.join("|") + ")(?!" + word + ")",
    "iu",
  );
  for (const [path, text] of audienceCopyFields(content)) {
    if (text && pattern.test(normalize(text))) {
      return {
        severity: "warning" as const,
        label:
          "Review " +
          describeField(path) +
          ". It matches your brand’s “Words and claims to avoid” list.",
      };
    }
  }
  return null;
}
