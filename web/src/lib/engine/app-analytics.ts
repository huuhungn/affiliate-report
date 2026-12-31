// The analytics report as the app shows it: the Python-checked figures plus what the app adds to them. The pages and
// the command line tool (web/cli) both read it here, so they cannot tell a seller two different numbers.
import { analytics, bangkokToday } from "./analytics.ts";
import { unfinishedCommission, withTodayLeft } from "./days-left.ts";
import { withPreviousDays } from "./previous-days.ts";
import { rateCut, rateRise } from "./rate-cut.ts";
import { refusedProduct } from "./refused-product.ts";
import type { ReportModel } from "./report-model.ts";
import type { Request } from "./reports.ts";

export function appAnalytics(model: ReportModel, asked: Request, now: number) {
  const report = analytics(model, { ...asked, like_for_like: true }, now);
  const today = bangkokToday(now);
  const target = withTodayLeft(report.target, report.filters.start, today, unfinishedCommission(model.lines, report.filters.accounts, today, report.filters.start, report.filters.end ?? today));
  return { ...report, ...withPreviousDays(model, asked, report), target, refused_product: refusedProduct(model, asked), rate_cut: rateCut(model, asked), rate_rise: rateRise(model, asked) };
}
