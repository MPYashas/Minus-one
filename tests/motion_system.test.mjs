import test from "node:test";
import assert from "node:assert/strict";
import {
  MOTION_TOKENS,
  getMotionTierForCount,
  computeDurationScale,
  getScaledMs,
} from "../src/utils/motionSystem.js";

test("MOTION_TOKENS defines expected baseline durations", () => {
  assert.equal(MOTION_TOKENS.iconCrossfade, 150);
  assert.equal(MOTION_TOKENS.buttonFeedback, 120);
  assert.equal(MOTION_TOKENS.toggleTransition, 200);
  assert.equal(MOTION_TOKENS.hoverMagnify, 220);
  assert.equal(MOTION_TOKENS.cardExpansion, 300);
  assert.equal(MOTION_TOKENS.panelTransition, 350);
  assert.equal(MOTION_TOKENS.maskReveal, 450);
  assert.equal(MOTION_TOKENS.successPulse, 500);
});

test("getMotionTierForCount transitions from first-time to regular to frequent", () => {
  assert.equal(getMotionTierForCount(0), "first-time");
  assert.equal(getMotionTierForCount(2), "first-time");
  assert.equal(getMotionTierForCount(3), "regular");
  assert.equal(getMotionTierForCount(9), "regular");
  assert.equal(getMotionTierForCount(10), "frequent");
  assert.equal(getMotionTierForCount(50), "frequent");
});

test("computeDurationScale respects reduced motion, manual intensity, and familiarity tiers", () => {
  assert.equal(
    computeDurationScale({ tier: "first-time", intensity: "auto", prefersReducedMotion: true }),
    0.15
  );
  assert.equal(
    computeDurationScale({ tier: "first-time", intensity: "minimal", prefersReducedMotion: false }),
    0.15
  );
  assert.equal(
    computeDurationScale({ tier: "frequent", intensity: "full", prefersReducedMotion: false }),
    1
  );
  assert.equal(
    computeDurationScale({ tier: "first-time", intensity: "auto", prefersReducedMotion: false }),
    1
  );
  assert.equal(
    computeDurationScale({ tier: "regular", intensity: "auto", prefersReducedMotion: false }),
    0.72
  );
  assert.equal(
    computeDurationScale({ tier: "frequent", intensity: "auto", prefersReducedMotion: false }),
    0.4
  );
});

test("getScaledMs scales durations accurately", () => {
  assert.equal(getScaledMs(300, 1), 300);
  assert.equal(getScaledMs(300, 0.4), 120);
  assert.equal(getScaledMs(150, 0.72), 108);
});
