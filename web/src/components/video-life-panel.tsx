import { ExternalLink } from "lucide-react";
import { loadVideoLife, type PostingSlot, type VideoLife, type VideoLifeRow } from "@/lib/api";
import type { AccountDirectory } from "@/lib/account-directory";
import type { UrlFilters } from "@/components/filters";
import { LoadError, Skeleton } from "@/components/ui";
import { formatDay, formatMoney, integer, percent } from "@/lib/format";
import { WEEKDAYS } from "@/lib/order-hours";
import { DAYPARTS } from "@/lib/posting-time";
import { COVERAGE_ESTIMATE } from "@/lib/trend";
import { tiktokVideoUrl } from "@/lib/samples";
import { useApi } from "@/lib/use-api";
import styles from "./video-life-panel.module.css";

const WINDOWS = ["7 ngày đầu", "Ngày 8–30"];

export function postedText(postedAt: string | null) {
  return postedAt ? `Đăng ${formatDay(postedAt.slice(0, 10))}` : "Chưa rõ ngày đăng";
}

/** One bar split by the age of the video, with every share written out under it. */
function LifeBar({ shares, last }: { shares: (number | null)[]; last: string }) {
  return (
    <div className={styles.life}>
      <div className={styles.bar} aria-hidden="true">{shares.map((share, index) => share ? <span key={index} data-window={index} style={{ flexGrow: share }} /> : null)}</div>
      <ul className={styles.values}>
        {shares.map((share, index) => <li key={index}><i data-window={index} aria-hidden="true" />{WINDOWS[index] ?? last} <b>{share === null ? "chưa có dữ liệu" : percent(share)}</b></li>)}
      </ul>
    </div>
  );
}

/** The id alone does not tell a seller which video it is: this opens it on TikTok. */
export function VideoLink({ contentId }: { contentId: string }) {
  const href = tiktokVideoUrl(contentId);
  if (!href) return null;
  return <a className={styles.videoLink} href={href} target="_blank" rel="noreferrer" aria-label={`Mở video ${contentId}`}>Mở video<ExternalLink size={14} aria-hidden="true" /></a>;
}

function VideoRow({ row, account }: { row: VideoLifeRow; account: string | null }) {
  return (
    <li>
      <div className={styles.head}><strong>{postedText(row.posted_at)}</strong><b>{formatMoney(row.actual_commission)}</b></div>
      <small>{row.posted_at ? `Lúc ${row.posted_at.slice(11, 16)} · ${row.age_days ? `${integer.format(row.age_days)} ngày tuổi` : "hôm nay"} · ` : ""}{integer.format(row.orders)} đơn trong kỳ{account ? ` · ${account}` : ""}</small>
      <small className={styles.code}>Mã {row.content_id}</small>
      <VideoLink contentId={row.content_id} />
      {row.shares ? <LifeBar shares={row.shares} last="Sau 30 ngày" /> : (
        <p className={styles.unknown}>{row.gap ? "Tệp đã nhập chưa phủ hết 30 ngày đầu nên chưa biết hoa hồng đến lúc nào." : "Không đọc được ngày đăng từ mã này nên chưa chia được theo tuổi."}</p>
      )}
    </li>
  );
}

function leftOutText({ young, gap, undated }: VideoLife["left_out"]) {
  return [
    young ? `${integer.format(young)} video chưa đủ 60 ngày` : "",
    gap ? `${integer.format(gap)} video chưa có đủ tệp của 60 ngày đầu (${COVERAGE_ESTIMATE})` : "",
    undated ? `${integer.format(undated)} video không rõ ngày đăng` : "",
  ].filter(Boolean).join(", ");
}

function SlotList({ title, labels, slots }: { title: string; labels: readonly string[]; slots: PostingSlot[] }) {
  const best = Math.max(0, ...slots.map((slot) => slot.actual_commission ?? 0));
  return (
    <div>
      <h4>{title}</h4>
      <ul className={styles.slots} aria-label={title}>
        {slots.map((slot, index) => (
          <li key={labels[index]}>
            <span>{labels[index]}</span>
            {slot.actual_commission ? <div className={styles.track} aria-hidden="true"><span style={{ width: `${Math.max((slot.actual_commission / best) * 100, 1)}%` }} /></div> : null}
            <div className={styles.slotValue}>
              {slot.actual_commission === null ? <span>{slot.videos ? "Quá ít video" : "Không có video"}</span> : <b>{formatMoney(slot.actual_commission)}</b>}
              {slot.videos ? <small>{integer.format(slot.videos)} video</small> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Which videos still earn, how long one keeps earning, and which posting times earned more. */
export function VideoLifePanel({ filters, directory }: { filters: UrlFilters; directory: AccountDirectory }) {
  const scope = { accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end };
  const { data, error, loading, retry } = useApi<VideoLife>(`video-life:${JSON.stringify(scope)}`, () => loadVideoLife(scope), "Không thể tải vòng đời video.");
  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading || !data) return <Skeleton rows={4} label="Đang tải vòng đời video" />;
  const { top, period, life, left_out, weekdays, dayparts } = data;
  const leftOut = leftOutText(left_out);
  const median = life.median_order_age_days;
  if (!top.length && !life.videos && !leftOut) return <p className={styles.note}>Chưa có đơn nào đến từ video của tài khoản đang chọn.</p>;
  return (
    <>
      {error ? <LoadError inline message={error} onRetry={retry} /> : null}
      <div className={styles.block}>
        <h3>Video nào còn ra hoa hồng?</h3>
        {top.length ? <>
          <p className={styles.note}>{integer.format(period.videos)} video ra hoa hồng trong kỳ đang xem.{period.late_share === null ? "" : ` ${percent(period.late_share)} hoa hồng đến khi video đã qua 30 ngày.`} Số tiền là của kỳ này; thanh màu chia hoa hồng của video trong mọi tệp đã nhập.</p>
          <ol className={styles.videos} aria-label="Video ra hoa hồng nhiều nhất trong kỳ">
            {top.map((row) => <VideoRow key={`${row.account}|${row.content_id}`} row={row} account={filters.accounts.length === 1 ? null : directory.label(row.account)} />)}
          </ol>
        </> : <p className={styles.note}>Không có video nào ra hoa hồng trong phạm vi này.</p>}
      </div>

      <div className={styles.block}>
        <h3>Một video ra hoa hồng trong bao lâu?</h3>
        {life.videos ? <>
          <p className={styles.note}>{median === null ? "" : median < 1 ? "Trong 60 ngày đầu, một nửa số đơn đến ngay ngày đăng. " : `Trong 60 ngày đầu, một nửa số đơn đến trong vòng ${integer.format(median)} ngày sau ngày đăng. `}Tính trên {integer.format(life.videos)} video đã đủ 60 ngày, trong mọi dữ liệu đã nhập của tài khoản đang chọn, không theo kỳ hay trạng thái đang lọc.</p>
          {life.shares ? <LifeBar shares={life.shares} last="Ngày 31–60" /> : <p className={styles.note}>Các video này chưa có hoa hồng.</p>}
        </> : <p className={styles.note}>Chưa có video nào đủ 60 ngày và có đủ tệp của 60 ngày đó.</p>}
        {leftOut ? <p className={styles.note}>Chưa tính: {leftOut}.</p> : null}
      </div>

      {weekdays.some((slot) => slot.videos) ? (
        <div className={styles.block}>
          <h3>Đăng lúc nào ra nhiều hoa hồng?</h3>
          {[...weekdays, ...dayparts].some((slot) => slot.actual_commission !== null) ? <>
            <p className={styles.note}>Hoa hồng mức giữa của một video trong 30 ngày đầu: nửa số video ra nhiều hơn, nửa ra ít hơn. Theo giờ Việt Nam.{filters.accounts.length === 1 ? "" : " Nhiều tài khoản gộp chung; chọn một tài khoản để so sát hơn."}</p>
            <div className={styles.columns}>
              <SlotList title="Theo thứ" labels={WEEKDAYS} slots={weekdays} />
              <SlotList title="Theo buổi" labels={DAYPARTS} slots={dayparts} />
            </div>
          </> : <p className={styles.note}>Chưa có thứ hay buổi nào đủ video để so sánh.</p>}
        </div>
      ) : null}
      <p className={styles.note}>Ngày đăng được đọc từ mã video; video hẹn giờ có thể mang giờ tải lên. Video chưa có đơn nào không có trong tệp xuất nên không được tính.</p>
    </>
  );
}
