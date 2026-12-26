# Commerce Intelligence Design System

## Locked direction

Version 2 uses **Momentum Canvas** as the production App Shell and dashboard direction. It is a commerce-growth workspace, not a generic admin template.

- Use Signal Grid patterns inside operational queues, alerts, imports and order triage.
- Use Ledger Studio patterns inside finance, settlement and reconciliation views.
- Do not mix the three prototype shells. Momentum Canvas owns navigation, page framing and responsive behavior.
- Prototype routes, fixtures and picker code are development-only and must be removed before the installer build.

## Visual language

Use semantic tokens only:

- Graphite: page and high-contrast surfaces.
- Ivory: light surfaces and calm reading areas.
- Signal cyan: navigation, links, focus and primary actions.
- Performance lime: healthy growth and on-pace performance.
- Coral: loss, rejection and urgent risk.
- Amber: warning, pending and attention required.

No decorative gradients, glassmorphism or nested-card stacks. Be Vietnam Pro remains the product font; numeric output uses tabular numerals. Borders and spacing create hierarchy before shadows.

## App Shell

### Desktop

- Sidebar is 248 px expanded and 72 px collapsed.
- Sticky contextual header contains page title, freshness/status and role-allowed actions.
- The global scope bar owns account, date and status filters and keeps them in the URL.
- `Ctrl/Cmd + K` opens a role-aware command palette.

### Mobile

Mobile is a first-class composition, not the desktop grid stacked into one column.

- Full-width bottom navigation: Tổng quan, Đơn hàng, Nhập dữ liệu and Thêm.
- Thêm opens an accessible bottom action sheet for Phân tích, Mục tiêu, Account and Settings according to role.
- Global filters open in a bottom sheet with applied-filter count, clear and apply actions.
- Tables become scan-friendly cards or expandable rows; they never require the viewport itself to scroll horizontally.
- Primary actions stay reachable near the bottom thumb zone. Page content reserves bottom safe-area space so the final item is never obscured.
- Dense KPI areas use a deliberate 2-column compact grid where 390 px permits it and a single column at narrow widths when readability requires it.

## Theme preferences

- Theme values are `system`, `light` and `dark`.
- Theme is configured only in **Cài đặt > Giao diện**.
- Do not place a theme toggle in the header, sidebar, user menu or mobile navigation.
- A small local cache may prevent first-paint flash; the server preference is the source of truth after authentication.

## Page hierarchy

- Dashboard: Today Pulse, target/forecast/pace, action alerts, trend, account contribution, settlement and freshness.
- Analytics: tabs for Tài chính, Account, Sản phẩm & Nội dung, Đối soát, Chất lượng dữ liệu and Giờ đặt (hour x weekday grid).
- Race (Đường đua): the seller against their own past, never against another account. One loud surface, the month's cumulative commission against a dashed ghost of the best month (or last month), with one large sentence; then what a video is worth, money made overnight, one dream fund filling a jar and the lifetime commission ladder (next step only). Information, not instructions; no threat of loss; thin data gets a sentence, not a figure; hidden amounts hide every number on the page.
- Orders: sticky filter/action toolbar, saved views, column choice, desktop table and mobile cards.
- Imports: Account -> Files -> Queue review -> Upload, with progress and per-file outcomes.
- Targets: account/ALL planner, prior-month comparison, copy previous target and safe inline edit.
- Samples (Hàng mẫu): one list ordered by posting deadline, grouped overdue then per day; urgency chips double as filters; red within 3 calendar days, amber within 5, always with a text label and a live countdown. A priority panel on top is the only loud surface: its tone follows the worst open sample (overdue, red, amber, calm green), names the sample to do first and ranks accounts by overdue, then red, then amber counts. Posted samples carry the time the video went up and a blue 3-day keep-up bar, then turn green. Dates are picked on a Monday-first month calendar that tints the red and amber windows and badges how many open samples each day already has; the time is two 24-hour selects. Overdue rows also count down the 28-day window TikTok allows for posting late. An account with 5 or more open samples, none posted and one overdue gets a quiet danger note and chip, since TikTok may block its sample requests. Outside the page, the "Hàng mẫu" navigation entry carries a red count of samples overdue or due within 3 days (still inside the late window), in the sidebar, the collapsed rail, the phone bar and its "more" sheet, and the dashboard action list puts the same samples first for the scoped accounts.
- Accounts: active/archive grouping and explicit permission-aware actions.
- Settings: Giao diện, Dữ liệu, Cập nhật and Người dùng.

## Dashboard reference translation

The production dashboard remains Momentum Canvas. External references are used as bounded pattern libraries, not as a second visual system:

- Linear informs the compact, quiet information density: neutral surfaces, clear grouping and controls that stay visually subordinate to the work.
- Stripe informs financial hierarchy: tabular numerals, one clearly prioritized result, restrained status signals and hairline separation instead of stacked cards.
- Brand assets, proprietary typography and page compositions from either reference are not copied.
- On the Dashboard, the first viewport should answer three questions in order: what happened, whether the month is on pace and what needs attention next.

## Analytics reference translation

- PostHog is the primary bounded reference for Analytics: analysis modes stay easy to switch, chart context is explicit and dense evidence is grouped for scanning rather than decorated.
- Stripe remains a secondary reference for financial figures, comparison language and quiet tabular hierarchy.
- Binance was reviewed but deliberately not adopted: trading-terminal contrast and market-status conventions would overstate urgency in an affiliate performance report.
- The first Analytics viewport should answer what changed, whether the data is trustworthy and which analysis mode the user is viewing. Tabs behave like navigation, not a second card toolbar.

## Accessibility and motion

- Target WCAG 2.2 AA.
- Every interactive control has a visible focus state and meaningful accessible name.
- Dialogs, sheets, menus, tabs and command palette support full keyboard navigation and focus restoration.
- Status is expressed with text/icon as well as color.
- Charts provide title, description and an equivalent data table.
- Motion lasts 120-220 ms, uses opacity/transform only and respects `prefers-reduced-motion`. One exception: the race line draws itself once in about 900 ms (stroke-dashoffset), not at all with reduced motion.

## Responsive acceptance

- 320 x 720: no viewport overflow; primary flows and bottom navigation remain usable.
- 390 x 844: polished phone composition with compact KPI layout and safe-area handling.
- 768 x 1024: tablet layout makes intentional use of width and does not simply stretch mobile cards.
- 1440 x 900: full Momentum Canvas shell, stable hierarchy and efficient operations density.
