import { achievementTone } from "@/lib/format";
import type { SummaryCardModel } from "@/lib/summary";

/** Logical width in CSS px; the PNG is drawn at twice that so it stays sharp on phone screens. */
const WIDTH = 540;
const SCALE = 2;
const INSET = 16;
const PAD = 24;
const CONTENT = WIDTH - 2 * (INSET + PAD);
const LEFT = INSET + PAD;
// Light theme tokens from globals.css :root, fixed so the image looks the same whatever theme the page uses.
const COLOR = {
  page: "#f3f4f0",
  surface: "#ffffff",
  ink: "#17201f",
  inkSoft: "#5d6966",
  line: "#d4ddda",
  track: "#e9eeeb",
  accent: "#005d66",
  mark: "#052f35",
  markInk: "#91f5df",
  warningSoft: "#fff3cf",
  warningLine: "#d6a84f",
  warningText: "#6d4300",
};
const TONE = { good: "#587c19", warning: "#8a5a12", critical: "#a63b2f", neutral: "#007985" };
// Every weight the card draws, loaded for Vietnamese text before drawing.
const WEIGHTS = [400, 500, 600, 700, 800];
const SAMPLE = "Báo cáo hoa hồng thực tế đã nhận cuối cùng Ẩ ữ ₫ 0123456789";

type Pen = { ctx: CanvasRenderingContext2D; family: string };

/** Draws the card on a canvas and returns it; the caller turns it into a PNG. */
export async function renderSummaryCard(model: SummaryCardModel) {
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  // fonts.ready alone only waits for faces already in use; load the Vietnamese subset of every weight drawn.
  await Promise.all(WEIGHTS.map((weight) => document.fonts.load(`${weight} 16px ${family}`, SAMPLE).catch(() => [])));
  await document.fonts.ready;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * SCALE;
  // Measure first, then size the canvas (which resets its context) and paint.
  const height = layout({ ctx: context(canvas), family }, model, false);
  canvas.height = Math.ceil(height * SCALE);
  drawCard({ ctx: context(canvas), family }, model, height);
  return canvas;
}

export function canvasToPng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Trình duyệt không tạo được ảnh PNG."))), "image/png");
  });
}

export function downloadPng(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function context(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Trình duyệt không hỗ trợ vẽ ảnh.");
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.textBaseline = "alphabetic";
  return ctx;
}

function drawCard(pen: Pen, model: SummaryCardModel, height: number) {
  const { ctx } = pen;
  ctx.fillStyle = COLOR.page;
  ctx.fillRect(0, 0, WIDTH, height);
  roundRect(ctx, INSET + 0.5, INSET + 0.5, WIDTH - 2 * INSET - 1, height - 2 * INSET - 1, 18);
  ctx.fillStyle = COLOR.surface;
  ctx.fill();
  ctx.strokeStyle = COLOR.line;
  ctx.lineWidth = 1;
  ctx.stroke();
  layout(pen, model, true);
}

/** Walks the card top to bottom; draws only when `paint` is set, and always returns the height. */
function layout(pen: Pen, model: SummaryCardModel, paint: boolean) {
  const { ctx } = pen;
  let y = INSET + PAD;

  // Brand mark as on the app's start screen, then the title.
  if (paint) {
    roundRect(ctx, LEFT, y, 36, 36, 9);
    ctx.fillStyle = COLOR.mark;
    ctx.fill();
    text(pen, "AFF", LEFT + 18, y + 22.5, 800, 11, COLOR.markInk, "center");
    text(pen, model.title, LEFT + 48, y + 24.5, 700, 19, COLOR.ink);
  }
  y += 36 + 14;

  model.scope.forEach((line, index) => {
    y = paragraph(pen, line, y, index === 0 ? 600 : 400, index === 0 ? 15 : 14, index === 0 ? COLOR.ink : COLOR.inkSoft, paint) + 2;
  });
  y += 14;
  if (paint) rule(ctx, y);
  y += 18;

  if (model.empty) {
    y = paragraph(pen, model.empty, y, 500, 15, COLOR.ink, paint) + 18;
  } else {
    const column = (CONTENT - 16) / 2;
    for (let row = 0; row < model.kpis.length; row += 2) {
      model.kpis.slice(row, row + 2).forEach((kpi, offset) => {
        const x = LEFT + offset * (column + 16);
        if (!paint) return;
        text(pen, kpi.label, x, y + 15, 500, 13, COLOR.inkSoft);
        const size = fit(pen, kpi.value, column, 700, 26, 16);
        text(pen, kpi.value, x, y + 50, 700, size, row === 0 && offset === 0 ? COLOR.accent : COLOR.ink);
      });
      y += 64;
      if (row + 2 < model.kpis.length) {
        y += 10;
        if (paint) rule(ctx, y);
        y += 14;
      }
    }
    y += 16;
  }

  if (model.target) {
    if (paint) rule(ctx, y);
    y += 18;
    const { label, value, achievement, progress } = model.target;
    const tone = TONE[achievementTone(progress == null ? null : progress)];
    const right = achievement ? measure(pen, achievement, 700, 14) : 0;
    if (paint && achievement) text(pen, achievement, LEFT + CONTENT, y + 14 * 1.1, 700, 14, tone, "right");
    y = paragraph(pen, `${label}: ${value}`, y, 600, 14, COLOR.ink, paint, CONTENT - (right ? right + 16 : 0));
    if (progress != null) {
      y += 6;
      if (paint) {
        roundRect(ctx, LEFT, y, CONTENT, 10, 5);
        ctx.fillStyle = COLOR.track;
        ctx.fill();
        if (progress > 0) {
          roundRect(ctx, LEFT, y, Math.max(10, CONTENT * progress), 10, 5);
          ctx.fillStyle = tone;
          ctx.fill();
        }
      }
      y += 10;
    }
    y += 20;
  }

  if (model.warnings.length) {
    const inner = CONTENT - 28;
    const blockHeight = model.warnings.reduce((total, line) => total + wrap(pen, line, inner, 500, 13).length * 20, 0) + (model.warnings.length - 1) * 6 + 24;
    if (paint) {
      roundRect(ctx, LEFT + 0.5, y + 0.5, CONTENT - 1, blockHeight - 1, 10);
      ctx.fillStyle = COLOR.warningSoft;
      ctx.fill();
      ctx.strokeStyle = COLOR.warningLine;
      ctx.stroke();
    }
    let line = y + 12;
    for (const warning of model.warnings) line = paragraph(pen, warning, line, 500, 13, COLOR.warningText, paint, inner, LEFT + 14) + 6;
    y += blockHeight + 18;
  }

  if (paint) rule(ctx, y);
  y += 14;
  const brand = "Affiliate Report";
  const brandWidth = measure(pen, brand, 600, 13);
  const asOfEnd = paragraph(pen, model.asOf, y, 400, 13, COLOR.inkSoft, paint, CONTENT - brandWidth - 16);
  if (paint) text(pen, brand, LEFT + CONTENT, y + 13 * 1.1, 600, 13, COLOR.inkSoft, "right");
  return asOfEnd + PAD + INSET - 6;
}

/** Wraps and draws one paragraph from `top`; returns the y below its last line. */
function paragraph(pen: Pen, value: string, top: number, weight: number, size: number, color: string, paint: boolean, width = CONTENT, x = LEFT) {
  const lineHeight = Math.round(size * 1.5);
  const lines = wrap(pen, value, width, weight, size);
  if (paint) lines.forEach((line, index) => text(pen, line, x, top + index * lineHeight + size * 1.1, weight, size, color));
  return top + lines.length * lineHeight;
}

function wrap(pen: Pen, value: string, width: number, weight: number, size: number) {
  const lines: string[] = [];
  let current = "";
  for (const word of value.split(" ")) {
    const next = current ? `${current} ${word}` : word;
    if (measure(pen, next, weight, size) <= width) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    // A single word wider than the line (a long account code) breaks by characters.
    current = "";
    for (const char of word) {
      if (current && measure(pen, current + char, weight, size) > width) {
        lines.push(current);
        current = "";
      }
      current += char;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Largest font size from `size` down to `min` at which the value fits the width. */
function fit(pen: Pen, value: string, width: number, weight: number, size: number, min: number) {
  while (size > min && measure(pen, value, weight, size) > width) size -= 1;
  return size;
}

function measure(pen: Pen, value: string, weight: number, size: number) {
  pen.ctx.font = `${weight} ${size}px ${pen.family}`;
  return pen.ctx.measureText(value).width;
}

function text(pen: Pen, value: string, x: number, baseline: number, weight: number, size: number, color: string, align: CanvasTextAlign = "left") {
  const { ctx } = pen;
  ctx.font = `${weight} ${size}px ${pen.family}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(value, x, baseline);
}

function rule(ctx: CanvasRenderingContext2D, y: number) {
  ctx.fillStyle = COLOR.line;
  ctx.fillRect(LEFT, y, CONTENT, 1);
}

// Drawn by hand: ctx.roundRect needs Chrome 99, and the Android app allows WebView 60.
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}
