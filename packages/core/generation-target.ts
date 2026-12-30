export const DUPLICATE_TARGET_SCENES =
  "The draft contains duplicate scene identifiers. Fix the draft before continuing.";

export function hasDuplicateSceneIds(scenes: unknown): boolean {
  if (!Array.isArray(scenes)) return false;
  const ids = new Set<string>();
  for (const scene of scenes) {
    if (typeof scene?.id !== "string") continue;
    if (ids.has(scene.id)) return true;
    ids.add(scene.id);
  }
  return false;
}
