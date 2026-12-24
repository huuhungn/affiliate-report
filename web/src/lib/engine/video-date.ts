// When a TikTok video went up, read from its content id. Zero-dependency: the samples page uses it without the engine.

/** Midnight of 2016-09-01 in Vietnam, the month Douyin opened: an id that says earlier is not a posting time. */
const FIRST_MS = Date.UTC(2016, 7, 31, 17);

/**
 * Epoch ms of the posting time, or null when the id does not carry a believable one. The upper 32 bits of a 19-digit id
 * are Unix seconds. TikTok does not document this: checked on 5,510 exported order lines, always at or before the order.
 * `latestMs` is a moment the video was already up (its latest order, or now); a time after it proves the reading wrong.
 */
export function videoPostedAt(contentId: string | null, latestMs: number): number | null {
  if (contentId === null || !/^\d{19}$/.test(contentId)) return null;
  const ms = Number(BigInt(contentId) >> BigInt(32)) * 1000;
  return ms >= FIRST_MS && ms <= latestMs ? ms : null;
}
