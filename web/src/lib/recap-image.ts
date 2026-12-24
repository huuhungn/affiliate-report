import { recapFigure, type MonthRecap } from "@/lib/month-recap";
import { COLOR, CONTENT, fit, footer, header, LEFT, measure, paragraph, renderCard, rule, text, warningBox, type Pen } from "@/lib/summary-image";

/** Logical height; with the shared width and scale the PNG is 1080 x 1920, a full phone screen. */
const HEIGHT = 960;
const MAX_GAP = 44;

export function renderRecapCard(recap: MonthRecap) {
  return renderCard((pen, paint) => {
    if (paint) draw(pen, recap);
    return HEIGHT;
  });
}

/** The first panel large, the others as rows; the space left over is shared between them. */
function draw(pen: Pen, recap: MonthRecap) {
  const [hero, ...rows] = recap.panels;
  let y = header(pen, recap.title, true);
  y = paragraph(pen, recap.scope, y, 600, 15, COLOR.ink, true, CONTENT, LEFT, 2) + 14;
  const footerTop = HEIGHT - footer(pen, recap.asOf, 0, false);
  const boxTop = recap.warnings.length ? footerTop - 18 - warningBox(pen, recap.warnings, 0, false, 2) : footerTop;

  const heroBlock = (top: number, paint: boolean) => {
    const figure = recapFigure(hero);
    if (paint) {
      text(pen, hero.label, LEFT, top + 17, 600, 16, COLOR.inkSoft);
      text(pen, figure, LEFT, top + 82, 800, fit(pen, figure, CONTENT, 800, 64, 30), COLOR.accent);
    }
    return paragraph(pen, hero.sentence, top + 102, 500, 16, COLOR.ink, paint, CONTENT, LEFT, 2);
  };
  const rowBlock = (panel: (typeof rows)[number], top: number, paint: boolean) => {
    const figure = recapFigure(panel);
    if (paint) {
      const room = CONTENT - measure(pen, panel.label, 600, 15) - 16;
      text(pen, panel.label, LEFT, top + 21, 600, 15, COLOR.ink);
      text(pen, figure, LEFT + CONTENT, top + 21, 700, fit(pen, figure, room, 700, 24, 14), COLOR.ink, "right");
    }
    return paragraph(pen, panel.subject ?? panel.sentence, top + 32, 400, 14, COLOR.inkSoft, paint, CONTENT, LEFT, 2);
  };

  const used = heroBlock(0, false) + rows.reduce((total, panel) => total + rowBlock(panel, 0, false), 0);
  // Each row has a gap above and below its rule.
  const spare = boxTop - y - used;
  const gap = Math.max(4, Math.min(MAX_GAP / 2, spare / (2 * rows.length + 2)));
  rule(pen.ctx, y);
  y = heroBlock(y + Math.max(gap, (spare - 2 * rows.length * gap) / 2), true);
  for (const panel of rows) {
    rule(pen.ctx, Math.round(y + gap));
    y = rowBlock(panel, y + 2 * gap, true);
  }
  if (recap.warnings.length) warningBox(pen, recap.warnings, boxTop, true, 2);
  footer(pen, recap.asOf, footerTop, true);
}
