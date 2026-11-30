export function moveSceneRelative<T extends { id: string }>(
  scenes: T[],
  sourceId: string,
  targetId: string,
  position: "before" | "after",
): T[] {
  if (sourceId === targetId) return scenes;
  const sourceIndex = scenes.findIndex((scene) => scene.id === sourceId);
  const targetIndex = scenes.findIndex((scene) => scene.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0) return scenes;

  const next = [...scenes];
  const [moving] = next.splice(sourceIndex, 1);
  const nextTargetIndex = next.findIndex((scene) => scene.id === targetId);
  next.splice(nextTargetIndex + (position === "after" ? 1 : 0), 0, moving);
  return next.every((scene, index) => scene.id === scenes[index].id)
    ? scenes
    : next;
}
