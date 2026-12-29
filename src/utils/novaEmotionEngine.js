/**
 * Centralized emotion, cursor-awareness, and click-to-cry state machine for
 * MinusOne's NOVA 2.0 companion (14 distinct emotions).
 */

export const NOVA_EMOTIONS = {
  idle: { label: "Ready", dot: "bg-[#2EA09E]", accent: "#2EA09E" },
  happy: { label: "Happy", dot: "bg-[#84B59A]", accent: "#84B59A" },
  curious: { label: "Curious", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
  excited: { label: "Excited", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
  sad: { label: "Sad", dot: "bg-[#6EA8C7]", accent: "#6EA8C7" },
  crying: { label: "Crying", dot: "bg-[#6EA8C7]", accent: "#6EA8C7" },
  surprised: { label: "Surprised", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
  thinking: { label: "Thinking", dot: "bg-[#6EA8C7]", accent: "#6EA8C7" },
  sleeping: { label: "Sleepy", dot: "bg-[#6E7681]", accent: "#6E7681" },
  loving: { label: "Loving", dot: "bg-[#E08A9B]", accent: "#E08A9B" },
  shy: { label: "Shy", dot: "bg-[#E08A9B]", accent: "#E08A9B" },
  mischievous: { label: "Playful", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
  listening: { label: "Listening", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
  concerned: { label: "Concerned", dot: "bg-[#E09B6B]", accent: "#E09B6B" },
};

export const NOVA_BUBBLES = {
  greet: "Hey! Need help exploring your code?",
  thinking: "Hmm... let me think.",
  found: "I found something interesting!",
  connection: "That connection is important!",
  wake: "Welcome back!",
  excited: "We got this! 🚀",
  sleepy: "Don't leave me hanging! 🥺",
  pokeCry: "Oh nooo! Why did you poke me? 🥺",
  pokeForgive: "Okay... I forgive you! ❤️",
  pokePlayful: "Hehe, that tickles! Let's inspect some code instead.",
  pokeShy: "Stooop, you're making me blush!",
};

export function normalizeEmotion(emotion) {
  const aliases = {
    typing: "listening",
    responding: "excited",
    success: "happy",
    error: "concerned",
  };
  const mapped = aliases[emotion] || emotion;
  return NOVA_EMOTIONS[mapped] ? mapped : "idle";
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Compute clamped pupil offset, head tilt, and proximity from a pointer event
 * relative to NOVA's bounding rect.
 */
export function computeCursorLook(rect, clientX, clientY) {
  if (!rect || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
    return { eyeX: 0, eyeY: 0, tiltDeg: 0, isNear: false, distance: Infinity };
  }
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = clientX - cx;
  const dy = clientY - cy;
  const distance = Math.hypot(dx, dy);

  const normX = clamp(dx / 240, -1, 1);
  const normY = clamp(dy / 200, -1, 1);

  return {
    eyeX: Number((normX * 2.0).toFixed(2)),
    eyeY: Number((normY * 1.35).toFixed(2)),
    tiltDeg: Number((normX * 6.0).toFixed(2)),
    isNear: distance < 150,
    distance,
  };
}

/**
 * Detect rapid cursor flicks that briefly surprise NOVA.
 */
export function isRapidMovement(dx, dy, dtMs) {
  if (!Number.isFinite(dtMs) || dtMs <= 0) return false;
  const speed = Math.hypot(dx, dy) / dtMs; // px per ms
  return speed > 2.6;
}

/**
 * Compute the next reaction when the user pokes/clicks NOVA:
 * - First click: surprised -> sad -> crying ("Oh nooo! Why did you poke me? 🥺")
 * - Second click while crying/sad: loving -> happy ("Okay... I forgive you! ❤️")
 * - Repeated clicks: escalating playful/shy reactions
 */
export function nextPokeReaction(currentEmotion, pokeCount = 0) {
  const norm = normalizeEmotion(currentEmotion);
  if (norm === "crying" || norm === "sad") {
    return {
      immediateEmotion: "loving",
      followUpEmotion: "happy",
      followUpDelayMs: 1400,
      steps: [
        { emotion: "loving", delayMs: 0 },
        { emotion: "happy", delayMs: 1400 },
      ],
      recoverDelayMs: 3600,
      bubble: NOVA_BUBBLES.pokeForgive,
      nextPokeCount: pokeCount + 1,
    };
  }

  if (pokeCount >= 3) {
    const isShy = pokeCount % 2 === 1;
    const emo = isShy ? "shy" : "mischievous";
    return {
      immediateEmotion: emo,
      followUpEmotion: null,
      followUpDelayMs: 0,
      steps: [{ emotion: emo, delayMs: 0 }],
      recoverDelayMs: 3200,
      bubble: isShy ? NOVA_BUBBLES.pokeShy : NOVA_BUBBLES.pokePlayful,
      nextPokeCount: pokeCount + 1,
    };
  }

  return {
    immediateEmotion: "surprised",
    followUpEmotion: "crying",
    followUpDelayMs: 460,
    steps: [
      { emotion: "surprised", delayMs: 0 },
      { emotion: "sad", delayMs: 220 },
      { emotion: "crying", delayMs: 460 },
    ],
    recoverDelayMs: 4800,
    bubble: NOVA_BUBBLES.pokeCry,
    nextPokeCount: pokeCount + 1,
  };
}
