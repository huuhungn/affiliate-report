import { loadVideoWorth, whenHistoryLoaded } from "@/lib/api";
import { integer, vietnamToday } from "@/lib/format";
import { videosNeeded } from "@/lib/target-draft";
import { useApi } from "@/lib/use-api";

/**
 * Under the month-end forecast: the miss as more videos that get orders (videos that never sold are not in the export,
 * so "videos" alone would promise too much). Nothing while there is no honest number to give.
 */
export function TargetNote({ gap, accounts, days }: { gap: number; accounts: string[]; days: number }) {
  const worth = useApi(
    `video-worth:${JSON.stringify([accounts, days, vietnamToday()])}`,
    async () => {
      await whenHistoryLoaded();
      return loadVideoWorth(accounts, days);
    },
    "Không tính được số video cần thêm.",
  );
  const videos = videosNeeded(gap, worth.data?.median, days);
  if (videos === null) return null;
  return <small>So với nhịp hiện tại, để đạt mục tiêu cần thêm khoảng {integer.format(videos)} video có đơn trong {integer.format(days)} ngày còn lại (nếu đăng ngay).</small>;
}
