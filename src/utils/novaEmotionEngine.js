/**
 * Centralized emotion, cursor-awareness, and click-to-cry state machine for
 * MinusOne's NOVA 2.0 companion.
 */

export const NOVA_EMOTIONS = {
  idle: { label: "Ready", dot: "bg-[#2EA09E]", accent: "#2EA09E" },
  happy: { label: "Happy", dot: "bg-[#84B59A]", accent: "#84B59A" },
  curious: { label: "Curious", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
  excited: { label: "Excited", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
  sad: { label: "Concerned", dot: "bg-[#E09B6B]", accent: "#E09B6B" },
  crying: { label: "Crying", dot: "bg-[#6EA8C7]", accent: "#6EA8C7" },
  surprised: { label: "Surprised", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
  thinking: { label: "Thinking", dot: "bg-[#6EA8C7]", accent: "#6EA8C7" },
  sleeping: { label: "Sleepy", dot: "bg-[#6E7681]", accent: "#6E7681" },
  loving: { label: "Forgiven", dot: "bg-[#E08A9B]", accent: "#E08A9B" },
  shy: { label: "Shy", dot: "bg-[#E08A9B]", accent: "#E08A9B" },
  mischievous: { label: "Playful", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
  listening: { label: "Listening", dot: "bg-[#38B5B3]", accent: "#38B5B3" },
};

export const NOVA_BUBBLES = {
  greet: "Psst... I'm listening!",
  typing: "Ooh, interesting!",
  thinking: "Let me think...",
  excited: "We got this!",
  wake: "Hey! You're back!",
  idea: "I have an idea!",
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
    error: "sad",
  };
  const mapped = aliases[emotion] || emotion;
  return NOVA_EMOTIONS[mapped] ? mapped : "idle";
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Compute smooth pupil offset, head tilt, and proximity from a pointer event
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
    eyeX: Number((normX * 2.1).toFixed(2)),
    eyeY: Number((normY * 1.4).toFixed(2)),
    tiltDeg: Number((normX * 6.5).toFixed(2)),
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
 * Compute the next reaction when the user pokes/clicks NOVA.
 * Supports:
 * - First click -> surprised -> crying ("Oh nooo! Why did you poke me? 🥺")
 * - Click while crying -> loving ("Okay... I forgive you! ❤️")
 * - Repeated clicks -> escalating playful/shy reactions
 */
export function nextPokeReaction(currentEmotion, pokeCount = 0) {
  const norm = normalizeEmotion(currentEmotion);
  if (norm === "crying" || norm === "sad") {
    return {
      immediateEmotion: "loving",
      followUpEmotion: "happy",
      followUpDelayMs: 1800,
      recoverDelayMs: 3600,
      bubble: NOVA_BUBBLES.pokeForgive,
      nextPokeCount: pokeCount + 1,
    };
  }

  if (pokeCount >= 3) {
    const isShy = pokeCount % 2 === 1;
    return {
      immediateEmotion: isShy ? "shy" : "mischievous",
      followUpEmotion: null,
      followUpDelayMs: 0,
      recoverDelayMs: 3200,
      bubble: isShy ? NOVA_BUBBLES.pokeShy : NOVA_BUBBLES.pokePlayful,
      nextPokeCount: pokeCount + 1,
    };
  }

  return {
    immediateEmotion: "surprised",
    followUpEmotion: "crying",
    followUpDelayMs: 380,
    recoverDelayMs: 4600,
    bubble: NOVA_BUBBLES.pokeCry,
    nextPokeCount: pokeCount + 1,
  };
}
