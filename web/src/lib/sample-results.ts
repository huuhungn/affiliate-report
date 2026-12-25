// What the returned samples in view paid. Runs under `node --test`.
import { videoKey, type VideoEarnings } from "./engine/sample-earnings.ts";
import { videoContentId, type SampleTask } from "./samples.ts";

/** Under this many samples with data, an average and a top three are noise. */
const MIN_FOR_RANKING = 3;

/** The `videoKey` of a sample's video; null for LIVE, a short link or none, which no order can be matched to. */
export function videoOf(task: Pick<SampleTask, "account" | "video_url">) {
  const contentId = videoContentId(task.video_url);
  return contentId ? videoKey(task.account, contentId) : null;
}

export function sampleResults(returned: readonly SampleTask[], earnings: Readonly<Record<string, VideoEarnings>>) {
  // One video can return several samples: it is summed and ranked once.
  const videos = new Map<string, { task: SampleTask; others: number; video: VideoEarnings }>();
  let withData = 0;
  let sold = 0;
  let unlinked = 0;
  let unimported = 0;
  /** Samples whose video has orders of unknown status only: what they paid is not known, so they are in no average. */
  let unclear = 0;
  for (const task of returned) {
    const key = videoOf(task);
    if (!key) { unlinked++; continue; }
    const video = earnings[key];
    if (!video) { unimported++; continue; }
    withData++;
    if (video.orders) sold++;
    if (video.unknown_lines && !video.settled_commission && !video.pending_commission) unclear++;
    const seen = videos.get(key);
    if (seen) seen.others++;
    else videos.set(key, { task, others: 0, video });
  }
  let settled = 0;
  let pending = 0;
  let unknownLines = 0;
  for (const { video } of videos.values()) {
    settled += video.settled_commission;
    pending += video.pending_commission;
    unknownLines += video.unknown_lines;
  }
  const known = withData - unclear;
  const ranked = known >= MIN_FOR_RANKING;
  return {
    withData,
    sold,
    soldNothing: withData - sold,
    unlinked,
    unimported,
    unknownLines,
    settled,
    pending,
    average: ranked ? (settled + pending) / known : null,
    best: ranked
      ? [...videos.values()]
          .map(({ task, others, video }) => ({ task, others, commission: video.settled_commission + video.pending_commission }))
          .filter(({ commission }) => commission)
          .sort((a, b) => b.commission - a.commission)
          .slice(0, 3)
      : [],
  };
}
