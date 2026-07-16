export const getCooldownSnapshot = ({ durationMs, nowMs, startedAtMs }) => {
  if (startedAtMs === null) {
    return {
      elapsedMs: 0,
      progress: 0,
      remainingMs: durationMs,
      eligible: false,
    };
  }

  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  const remainingMs = Math.max(0, durationMs - elapsedMs);
  return {
    elapsedMs,
    progress: Math.min(1, elapsedMs / durationMs),
    remainingMs,
    eligible: remainingMs === 0,
  };
};
export const formatDuration = (durationMs) => {
  const totalSeconds = Math.max(0, Math.ceil(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
};
