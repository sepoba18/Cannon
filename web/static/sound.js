/**
 * CannonSound — Tactile Web Audio API sound engine (100% offline, zero external files).
 * Respects user preference in localStorage ('cannon-sound', enabled by default).
 */
(function () {
  "use strict";

  const STORAGE_KEY = "cannon-sound";
  let ctx = null;
  let enabled = true;

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    enabled = saved === null ? true : saved !== "false";
  } catch {
    enabled = true;
  }

  function ensureContext() {
    if (!enabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      if (!ctx) {
        ctx = new AudioCtx();
      }
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      return ctx;
    } catch {
      return null;
    }
  }

  function tone(audioCtx, startOffset, freqStart, freqEnd, durationSec, peakGain, type = "sine") {
    const now = audioCtx.currentTime + startOffset;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.min(0.08, peakGain), now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.015);
  }

  function play(kind) {
    const audioCtx = ensureContext();
    if (!audioCtx) return;
    try {
      switch (kind) {
        case "tap":
          tone(audioCtx, 0, 520, 440, 0.035, 0.035, "triangle");
          break;
        case "open":
          tone(audioCtx, 0, 440, 587, 0.075, 0.04, "sine");
          break;
        case "pack":
          tone(audioCtx, 0, 523.25, 523.25, 0.055, 0.045, "sine");
          tone(audioCtx, 0.05, 659.25, 659.25, 0.085, 0.05, "sine");
          break;
        case "add":
          tone(audioCtx, 0, 523.25, 523.25, 0.06, 0.045, "sine");
          tone(audioCtx, 0.05, 659.25, 659.25, 0.06, 0.045, "sine");
          tone(audioCtx, 0.1, 783.99, 783.99, 0.11, 0.055, "sine");
          break;
        case "scan":
          tone(audioCtx, 0, 1046.5, 1318.5, 0.095, 0.05, "sine");
          break;
        case "remove":
          tone(audioCtx, 0, 340, 230, 0.065, 0.04, "triangle");
          break;
        case "save":
          tone(audioCtx, 0, 659.25, 659.25, 0.065, 0.05, "sine");
          tone(audioCtx, 0.065, 880, 880, 0.1, 0.055, "sine");
          break;
        default:
          tone(audioCtx, 0, 480, 440, 0.03, 0.03, "sine");
      }
    } catch {
      // Ignore audio errors cleanly on restricted environments
    }
  }

  window.CannonSound = {
    isEnabled: () => enabled,
    setEnabled: (val) => {
      enabled = Boolean(val);
      try {
        localStorage.setItem(STORAGE_KEY, enabled ? "true" : "false");
      } catch {}
      if (enabled) play("tap");
    },
    play,
  };
})();
