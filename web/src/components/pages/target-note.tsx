import { loadVideoWorth, whenHistoryLoaded } from "@/lib/api";
import { integer, vietnamToday } from "@/lib/format";
import { videosNeeded } from "@/lib/target-draft";
import { useApi } from "@/lib/use-api";

/**
 * The note under the daily need of a month forecast to miss its target: the orders a day, and the miss as more videos
 * that get orders (videos that never sold are not in the export, so "videos" alone would promise too much).
 */
export function TargetNote({ orders, gap, accounts, days }: { orders: string | null; gap: number; accounts: string[]; days: number }) {
  const worth = useApi(
    `video-worth:${JSON.stringify([accounts, days, vietnamToday()])}`,
    async () => {
      await whenHistoryLoaded();
      return loadVideoWorth(accounts, days);
    },
    "Không tính được số video cần thêm.",
  );
  const videos = videosNeeded(gap, worth.data?.median);
  const text = [orders, videos === null ? null : `thêm khoảng ${integer.format(videos)} video có đơn so với nhịp này`].filter(Boolean).join(" · ");
  return text ? <small>{text}</small> : null;
}
