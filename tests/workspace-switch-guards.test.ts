import test from "node:test";
import assert from "node:assert/strict";
import {
  createSessionRefreshGuard,
  createWriteTracker,
} from "../apps/web/app/workspace-switch-guards";

test("createSessionRefreshGuard invalidates older overlapping refreshes", () => {
  const guard = createSessionRefreshGuard();
  const isFirstCurrent = guard.begin();
  assert.equal(isFirstCurrent(), true);

  const isSecondCurrent = guard.begin();
  assert.equal(isFirstCurrent(), false);
  assert.equal(isSecondCurrent(), true);

  guard.invalidate();
  assert.equal(isFirstCurrent(), false);
  assert.equal(isSecondCurrent(), false);
});

test("createWriteTracker keeps pending true across overlapping writes, double releases, failures, and clears cleanly", () => {
  const transitions: boolean[] = [];
  const tracker = createWriteTracker((pending) => transitions.push(pending));

  assert.equal(tracker.isPending(), false);
  const releaseA = tracker.begin();
  assert.equal(tracker.isPending(), true);
  const releaseB = tracker.begin();
  assert.equal(tracker.isPending(), true);

  // Releasing A (even twice) must not unlock B.
  releaseA();
  releaseA();
  assert.equal(tracker.isPending(), true);

  releaseB();
  assert.equal(tracker.isPending(), false);
  assert.deepEqual(transitions, [true, false]);

  // Scope reset/unmount clears all active tokens once.
  const releaseC = tracker.begin();
  const releaseD = tracker.begin();
  assert.equal(tracker.isPending(), true);
  tracker.clear();
  assert.equal(tracker.isPending(), false);
  // Late releases from a cleared scope are harmless no-ops.
  releaseC();
  releaseD();
  assert.equal(tracker.isPending(), false);
  assert.deepEqual(transitions, [true, false, true, false]);
});
