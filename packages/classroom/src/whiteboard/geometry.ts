import {
  WHITEBOARD_HEIGHT,
  WHITEBOARD_WIDTH,
  type Point,
  type ShapeElement,
  type TextElement,
  type WhiteboardBackground,
  type WhiteboardElement,
  type WhiteboardPage,
} from "./types";

const MAX_STROKE_POINTS = 2_000;
const MAX_ELEMENTS_PER_PAGE = 600;
const MAX_PAGES = 20;
const VALID_COLOR = /^(#[0-9a-fA-F]{3,8}|var\(--[a-z0-9-]+\))$/;

export function clampPoint(x: number, y: number): Point {
  return {
    x: Math.round(Math.max(0, Math.min(WHITEBOARD_WIDTH, x)) * 10) / 10,
    y: Math.round(Math.max(0, Math.min(WHITEBOARD_HEIGHT, y)) * 10) / 10,
  };
}

/**
 * Drop points closer than `minDist` logical px so strokes remain responsive
 * over LiveKit DataChannel without bloating snapshot sizes.
 */
export function appendDecimatedPoint(points: Point[], next: Point, minDist = 2.2): Point[] {
  if (points.length >= MAX_STROKE_POINTS) return points;
  const last = points[points.length - 1];
  if (!last) return [next];
  const dx = next.x - last.x;
  const dy = next.y - last.y;
  if (dx * dx + dy * dy < minDist * minDist) return points;
  return [...points, next];
}

/**
 * Convert raw pointer samples into a smooth quadratic midpoint SVG path.
 */
export function pointsToSvgPath(points: Point[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    const p = points[0];
    return `M ${p.x} ${p.y} L ${p.x + 0.1} ${p.y + 0.1}`;
  }
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    d += ` Q ${curr.x} ${curr.y} ${midX} ${midY}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

export function arrowHeadPath(x1: number, y1: number, x2: number, y2: number, strokeWidth: number): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 2) return "";
  const angle = Math.atan2(dy, dx);
  const headLen = Math.max(14, Math.min(34, strokeWidth * 3.2 + 8));
  const spread = Math.PI / 6;
  const ax = x2 - headLen * Math.cos(angle - spread);
  const ay = y2 - headLen * Math.sin(angle - spread);
  const bx = x2 - headLen * Math.cos(angle + spread);
  const by = y2 - headLen * Math.sin(angle + spread);
  return `M ${ax.toFixed(1)} ${ay.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)} L ${bx.toFixed(1)} ${by.toFixed(1)}`;
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function isPointNearElement(pt: Point, element: WhiteboardElement, tolerance = 18): boolean {
  if (element.kind === "pen" || element.kind === "highlighter") {
    const reach = tolerance + element.width / 2;
    if (element.points.length === 1) {
      return Math.hypot(pt.x - element.points[0].x, pt.y - element.points[0].y) <= reach;
    }
    for (let i = 1; i < element.points.length; i++) {
      const a = element.points[i - 1];
      const b = element.points[i];
      if (distToSegment(pt.x, pt.y, a.x, a.y, b.x, b.y) <= reach) return true;
    }
    return false;
  }

  if (element.kind === "text") {
    const lines = element.text.split("\n");
    const maxChars = Math.max(1, ...lines.map((l) => l.length));
    const width = maxChars * element.fontSize * 0.62;
    const height = lines.length * element.fontSize * 1.3;
    return (
      pt.x >= element.x - tolerance &&
      pt.x <= element.x + width + tolerance &&
      pt.y >= element.y - element.fontSize - tolerance &&
      pt.y <= element.y + height + tolerance
    );
  }

  return isPointNearShape(pt, element, tolerance + element.width / 2);
}

function isPointNearShape(pt: Point, shape: ShapeElement, reach: number): boolean {
  if (shape.kind === "line" || shape.kind === "arrow") {
    return distToSegment(pt.x, pt.y, shape.x1, shape.y1, shape.x2, shape.y2) <= reach;
  }
  const left = Math.min(shape.x1, shape.x2);
  const right = Math.max(shape.x1, shape.x2);
  const top = Math.min(shape.y1, shape.y2);
  const bottom = Math.max(shape.y1, shape.y2);
  if (shape.kind === "rect") {
    const onHorizontal =
      pt.x >= left - reach &&
      pt.x <= right + reach &&
      (Math.abs(pt.y - top) <= reach || Math.abs(pt.y - bottom) <= reach);
    const onVertical =
      pt.y >= top - reach &&
      pt.y <= bottom + reach &&
      (Math.abs(pt.x - left) <= reach || Math.abs(pt.x - right) <= reach);
    return onHorizontal || onVertical;
  }
  // Ellipse boundary proximity check
  const rx = Math.max(1, (right - left) / 2);
  const ry = Math.max(1, (bottom - top) / 2);
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const normOuter = ((pt.x - cx) / (rx + reach)) ** 2 + ((pt.y - cy) / (ry + reach)) ** 2;
  const innerRx = Math.max(1, rx - reach);
  const innerRy = Math.max(1, ry - reach);
  const normInner = rx > reach && ry > reach ? ((pt.x - cx) / innerRx) ** 2 + ((pt.y - cy) / innerRy) ** 2 : 0;
  return normOuter <= 1 && normInner >= 1;
}

function isFiniteInBounds(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

export function isValidPoint(raw: unknown): raw is Point {
  if (!raw || typeof raw !== "object") return false;
  const p = raw as { x?: unknown; y?: unknown };
  return isFiniteInBounds(p.x, -20, WHITEBOARD_WIDTH + 20) && isFiniteInBounds(p.y, -20, WHITEBOARD_HEIGHT + 20);
}

export function isValidElement(raw: unknown): raw is WhiteboardElement {
  if (!raw || typeof raw !== "object") return false;
  const el = raw as Record<string, unknown>;
  if (typeof el.id !== "string" || el.id.length === 0 || el.id.length > 100) return false;
  if (typeof el.color !== "string" || !VALID_COLOR.test(el.color)) return false;

  if (el.kind === "pen" || el.kind === "highlighter") {
    return (
      isFiniteInBounds(el.width, 1, 60) &&
      Array.isArray(el.points) &&
      el.points.length > 0 &&
      el.points.length <= MAX_STROKE_POINTS &&
      el.points.every(isValidPoint)
    );
  }

  if (el.kind === "line" || el.kind === "arrow" || el.kind === "rect" || el.kind === "ellipse") {
    return (
      isFiniteInBounds(el.width, 1, 60) &&
      isFiniteInBounds(el.x1, -20, WHITEBOARD_WIDTH + 20) &&
      isFiniteInBounds(el.y1, -20, WHITEBOARD_HEIGHT + 20) &&
      isFiniteInBounds(el.x2, -20, WHITEBOARD_WIDTH + 20) &&
      isFiniteInBounds(el.y2, -20, WHITEBOARD_HEIGHT + 20)
    );
  }

  if (el.kind === "text") {
    return (
      isFiniteInBounds(el.fontSize, 10, 120) &&
      isFiniteInBounds(el.x, 0, WHITEBOARD_WIDTH) &&
      isFiniteInBounds(el.y, 0, WHITEBOARD_HEIGHT) &&
      typeof el.text === "string" &&
      el.text.length > 0 &&
      el.text.length <= 1000
    );
  }

  return false;
}

export function isValidPage(raw: unknown): raw is WhiteboardPage {
  if (!raw || typeof raw !== "object") return false;
  const page = raw as { id?: unknown; elements?: unknown };
  return (
    typeof page.id === "string" &&
    page.id.length > 0 &&
    page.id.length <= 100 &&
    Array.isArray(page.elements) &&
    page.elements.length <= MAX_ELEMENTS_PER_PAGE &&
    page.elements.every(isValidElement)
  );
}

export function isValidPages(raw: unknown): raw is WhiteboardPage[] {
  return Array.isArray(raw) && raw.length > 0 && raw.length <= MAX_PAGES && raw.every(isValidPage);
}

export function isValidBackground(raw: unknown): raw is WhiteboardBackground {
  return raw === "dots" || raw === "lined" || raw === "plain" || raw === "dark";
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function renderTextSvgLines(el: TextElement): string {
  const lines = el.text.split("\n");
  return lines
    .map(
      (line, idx) =>
        `<text x="${el.x}" y="${el.y + idx * el.fontSize * 1.3}" fill="${escapeXml(el.color)}" font-size="${el.fontSize}" font-family="system-ui, -apple-system, sans-serif">${escapeXml(line)}</text>`
    )
    .join("");
}

export function exportPageToSvg(page: WhiteboardPage, background: WhiteboardBackground): string {
  const bgFill = background === "dark" ? "#172033" : "#ffffff";
  const body = page.elements
    .map((el) => {
      if (el.kind === "pen" || el.kind === "highlighter") {
        const d = pointsToSvgPath(el.points);
        const opacity = el.kind === "highlighter" ? ' opacity="0.38"' : "";
        return `<path d="${d}" fill="none" stroke="${escapeXml(el.color)}" stroke-width="${el.width}" stroke-linecap="round" stroke-linejoin="round"${opacity} />`;
      }
      if (el.kind === "line") {
        return `<line x1="${el.x1}" y1="${el.y1}" x2="${el.x2}" y2="${el.y2}" stroke="${escapeXml(el.color)}" stroke-width="${el.width}" stroke-linecap="round" />`;
      }
      if (el.kind === "arrow") {
        const head = arrowHeadPath(el.x1, el.y1, el.x2, el.y2, el.width);
        return `<g stroke="${escapeXml(el.color)}" stroke-width="${el.width}" stroke-linecap="round" stroke-linejoin="round" fill="none"><line x1="${el.x1}" y1="${el.y1}" x2="${el.x2}" y2="${el.y2}" />${head ? `<path d="${head}" />` : ""}</g>`;
      }
      if (el.kind === "rect") {
        const x = Math.min(el.x1, el.x2);
        const y = Math.min(el.y1, el.y2);
        const w = Math.abs(el.x2 - el.x1);
        const h = Math.abs(el.y2 - el.y1);
        return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="none" stroke="${escapeXml(el.color)}" stroke-width="${el.width}" />`;
      }
      if (el.kind === "ellipse") {
        const cx = (el.x1 + el.x2) / 2;
        const cy = (el.y1 + el.y2) / 2;
        const rx = Math.abs(el.x2 - el.x1) / 2;
        const ry = Math.abs(el.y2 - el.y1) / 2;
        return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${escapeXml(el.color)}" stroke-width="${el.width}" />`;
      }
      return renderTextSvgLines(el);
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WHITEBOARD_WIDTH} ${WHITEBOARD_HEIGHT}" width="${WHITEBOARD_WIDTH}" height="${WHITEBOARD_HEIGHT}"><rect width="100%" height="100%" fill="${bgFill}" />${body}</svg>`;
}
