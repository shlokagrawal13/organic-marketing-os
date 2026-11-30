import { test } from "node:test";
import assert from "node:assert/strict";
import { moveSceneRelative } from "../packages/core/scene-order";

const scenes = [
  { id: "scene-a", title: "Opening" },
  { id: "scene-b", title: "Middle" },
  { id: "scene-c", title: "Ending" },
];

test("moves a scene before a target without changing scene data", () => {
  const reordered = moveSceneRelative(scenes, "scene-c", "scene-a", "before");
  assert.deepEqual(
    reordered.map((scene) => scene.id),
    ["scene-c", "scene-a", "scene-b"],
  );
  assert.equal(reordered[0], scenes[2]);
  assert.equal(reordered[1], scenes[0]);
  assert.equal(reordered[2], scenes[1]);
  assert.deepEqual(
    scenes.map((scene) => scene.id),
    ["scene-a", "scene-b", "scene-c"],
  );
});

test("moves a scene after a target and appends after the last scene", () => {
  const afterFirst = moveSceneRelative(scenes, "scene-a", "scene-b", "after");
  assert.deepEqual(
    afterFirst.map((scene) => scene.id),
    ["scene-b", "scene-a", "scene-c"],
  );
  const afterLast = moveSceneRelative(scenes, "scene-a", "scene-c", "after");
  assert.deepEqual(
    afterLast.map((scene) => scene.id),
    ["scene-b", "scene-c", "scene-a"],
  );
});

test("leaves same, missing, and already-correct scene positions unchanged", () => {
  assert.equal(
    moveSceneRelative(scenes, "scene-a", "scene-a", "after"),
    scenes,
  );
  assert.equal(
    moveSceneRelative(scenes, "missing", "scene-a", "before"),
    scenes,
  );
  assert.equal(
    moveSceneRelative(scenes, "scene-a", "scene-b", "before"),
    scenes,
  );
});
