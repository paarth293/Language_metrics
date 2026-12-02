"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Circle,
  Crosshair,
  Download,
  Eraser,
  Highlighter,
  Lock,
  Minus,
  MoveRight,
  Pencil,
  Plus,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import {
  WHITEBOARD_HEIGHT,
  WHITEBOARD_WIDTH,
  type Point,
  type ShapeElement,
  type StrokeElement,
  type TextElement,
  type WhiteboardBackground,
  type WhiteboardElement,
  type WhiteboardPage,
  type WhiteboardTool,
} from "../whiteboard/types";
import {
  appendDecimatedPoint,
  arrowHeadPath,
  clampPoint,
  exportPageToSvg,
  isPointNearElement,
  pointsToSvgPath,
} from "../whiteboard/geometry";

const LIGHT_SWATCHES = ["#111827", "#2563eb", "#dc2626", "#059669", "#d97706", "#7c3aed"];
const DARK_SWATCHES = ["#f8fafc", "#60a5fa", "#f87171", "#34d399", "#fbbf24", "#a78bfa"];
const STROKE_WIDTHS = [
  { label: "Fine", value: 3 },
  { label: "Medium", value: 6 },
  { label: "Bold", value: 12 },
];
const BG_OPTIONS: Array<{ id: WhiteboardBackground; label: string }> = [
  { id: "dots", label: "Dots" },
  { id: "lined", label: "Lines" },
  { id: "plain", label: "Plain" },
  { id: "dark", label: "Board" },
];

export interface WhiteboardController {
  isTeacher: boolean;
  boardOpen: boolean;
  teacherBoardActive: boolean;
  pageCount: number;
  activePageIndex: number;
  teacherPageIndex: number;
  currentPage: WhiteboardPage;
  background: WhiteboardBackground;
  liveElement: WhiteboardElement | null;
  laserPoint: Point | null;
  canUndo: boolean;
  canRedo: boolean;
  closeBoard: () => void;
  commitElement: (element: WhiteboardElement) => void;
  broadcastLiveElement: (element: WhiteboardElement | null) => void;
  deleteElement: (elementId: string) => void;
  clearPage: () => void;
  setBackground: (background: WhiteboardBackground) => void;
  addPage: () => void;
  selectPage: (index: number) => void;
  undo: () => void;
  redo: () => void;
  broadcastLaser: (point: Point | null) => void;
}

function makeElementId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function WhiteboardPanel({ controller }: { controller: WhiteboardController }) {
  const {
    isTeacher,
    teacherBoardActive,
    pageCount,
    activePageIndex,
    teacherPageIndex,
    currentPage,
    background,
    liveElement,
    laserPoint,
    canUndo,
    canRedo,
    closeBoard,
    commitElement,
    broadcastLiveElement,
    deleteElement,
    clearPage,
    setBackground,
    addPage,
    selectPage,
    undo,
    redo,
    broadcastLaser,
  } = controller;

  const patternId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [tool, setTool] = useState<WhiteboardTool>("pen");
  const [color, setColor] = useState<string>("#111827");
  const [strokeWidth, setStrokeWidth] = useState<number>(6);
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null);

  const activeDraftRef = useRef<StrokeElement | ShapeElement | null>(null);
  const erasedDuringDragRef = useRef(new Set<string>());
  const laserActiveRef = useRef(false);

  const isDarkBg = background === "dark";
  const swatches = isDarkBg ? DARK_SWATCHES : LIGHT_SWATCHES;
  const effectiveColor =
    isDarkBg && color === "#111827"
      ? "#f8fafc"
      : !isDarkBg && color === "#f8fafc"
        ? "#111827"
        : color;

  useEffect(() => {
    if (textDraft) {
      textInputRef.current?.focus();
    }
  }, [textDraft]);

  useEffect(() => {
    if (!isTeacher) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((mod && e.key.toLowerCase() === "y") || (mod && e.shiftKey && e.key.toLowerCase() === "z")) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isTeacher, undo, redo]);

  const toBoardPoint = useCallback((clientX: number, clientY: number): Point => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const width = rect.width || WHITEBOARD_WIDTH;
    const height = rect.height || WHITEBOARD_HEIGHT;
    return clampPoint(((clientX - rect.left) / width) * WHITEBOARD_WIDTH, ((clientY - rect.top) / height) * WHITEBOARD_HEIGHT);
  }, []);

  const commitTextDraft = useCallback(
    (draft: { x: number; y: number; value: string } | null) => {
      if (!isTeacher || !draft) {
        setTextDraft(null);
        return;
      }
      const cleaned = draft.value.trim();
      setTextDraft(null);
      if (!cleaned) return;
      const fontSize = strokeWidth === 3 ? 26 : strokeWidth === 12 ? 44 : 34;
      const textEl: TextElement = {
        id: makeElementId("txt"),
        kind: "text",
        color: effectiveColor,
        fontSize,
        x: Math.min(WHITEBOARD_WIDTH - 40, draft.x),
        y: Math.max(fontSize, Math.min(WHITEBOARD_HEIGHT - 20, draft.y)),
        text: cleaned,
      };
      commitElement(textEl);
    },
    [isTeacher, strokeWidth, effectiveColor, commitElement]
  );

  const eraseAt = useCallback(
    (pt: Point) => {
      for (let i = currentPage.elements.length - 1; i >= 0; i--) {
        const el = currentPage.elements[i];
        if (!erasedDuringDragRef.current.has(el.id) && isPointNearElement(pt, el)) {
          erasedDuringDragRef.current.add(el.id);
          deleteElement(el.id);
        }
      }
    },
    [currentPage.elements, deleteElement]
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!isTeacher) return;
      if (e.button !== 0 && e.pointerType === "mouse") return;

      if (textDraft) {
        commitTextDraft(textDraft);
        return;
      }

      const pt = toBoardPoint(e.clientX, e.clientY);

      if (tool === "text") {
        e.preventDefault();
        setTextDraft({ x: pt.x, y: pt.y, value: "" });
        return;
      }

      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore capture failure on synthetic test events.
      }

      if (tool === "laser") {
        laserActiveRef.current = true;
        broadcastLaser(pt);
        return;
      }

      if (tool === "eraser") {
        erasedDuringDragRef.current.clear();
        eraseAt(pt);
        return;
      }

      if (tool === "pen" || tool === "highlighter") {
        const stroke: StrokeElement = {
          id: makeElementId("str"),
          kind: tool,
          color: effectiveColor,
          width: tool === "highlighter" ? Math.max(18, strokeWidth * 3.5) : strokeWidth,
          points: [pt],
        };
        activeDraftRef.current = stroke;
        broadcastLiveElement(stroke);
        return;
      }

      const shape: ShapeElement = {
        id: makeElementId("shp"),
        kind: tool,
        color: effectiveColor,
        width: strokeWidth,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
      };
      activeDraftRef.current = shape;
      broadcastLiveElement(shape);
    },
    [
      isTeacher,
      textDraft,
      commitTextDraft,
      toBoardPoint,
      tool,
      broadcastLaser,
      eraseAt,
      effectiveColor,
      strokeWidth,
      broadcastLiveElement,
    ]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!isTeacher) return;
      const pt = toBoardPoint(e.clientX, e.clientY);

      if (tool === "laser" && laserActiveRef.current) {
        broadcastLaser(pt);
        return;
      }

      if (tool === "eraser" && e.buttons !== 0) {
        eraseAt(pt);
        return;
      }

      const draft = activeDraftRef.current;
      if (!draft) return;

      if (draft.kind === "pen" || draft.kind === "highlighter") {
        const nextPoints = appendDecimatedPoint(draft.points, pt);
        if (nextPoints === draft.points) return;
        const updated: StrokeElement = { ...draft, points: nextPoints };
        activeDraftRef.current = updated;
        broadcastLiveElement(updated);
      } else {
        const updated: ShapeElement = { ...draft, x2: pt.x, y2: pt.y };
        activeDraftRef.current = updated;
        broadcastLiveElement(updated);
      }
    },
    [isTeacher, toBoardPoint, tool, broadcastLaser, eraseAt, broadcastLiveElement]
  );

  const finishPointer = useCallback(
    (e?: React.PointerEvent<SVGSVGElement>) => {
      if (!isTeacher) return;
      if (e) {
        try {
          if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore release failure.
        }
      }
      if (laserActiveRef.current) {
        laserActiveRef.current = false;
        broadcastLaser(null);
      }
      erasedDuringDragRef.current.clear();

      const draft = activeDraftRef.current;
      if (!draft) return;
      activeDraftRef.current = null;

      if (draft.kind === "pen" || draft.kind === "highlighter") {
        commitElement(draft);
        return;
      }

      const dist = Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1);
      if (dist >= 4) {
        commitElement(draft);
      } else {
        broadcastLiveElement(null);
      }
    },
    [isTeacher, broadcastLaser, commitElement, broadcastLiveElement]
  );

  const downloadNotes = useCallback(() => {
    const svgText = exportPageToSvg(currentPage, background);
    const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `whiteboard-page-${activePageIndex + 1}.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, [currentPage, background, activePageIndex]);

  const tools: Array<{ id: WhiteboardTool; label: string; icon: React.ReactNode }> = [
    { id: "pen", label: "Pen", icon: <Pencil className="w-4 h-4" /> },
    { id: "highlighter", label: "Highlighter", icon: <Highlighter className="w-4 h-4" /> },
    { id: "text", label: "Text", icon: <Type className="w-4 h-4" /> },
    { id: "line", label: "Line", icon: <Minus className="w-4 h-4" /> },
    { id: "arrow", label: "Arrow", icon: <MoveRight className="w-4 h-4" /> },
    { id: "rect", label: "Rectangle", icon: <Square className="w-4 h-4" /> },
    { id: "ellipse", label: "Circle", icon: <Circle className="w-4 h-4" /> },
    { id: "eraser", label: "Eraser", icon: <Eraser className="w-4 h-4" /> },
    { id: "laser", label: "Laser pointer", icon: <Crosshair className="w-4 h-4" /> },
  ];

  const renderElements = liveElement ? [...currentPage.elements, liveElement] : currentPage.elements;
  const cursorClass = !isTeacher
    ? "cursor-default"
    : tool === "text"
      ? "cursor-text"
      : tool === "eraser"
        ? "cursor-cell"
        : "cursor-crosshair";

  return (
    <section
      aria-label="Classroom whiteboard"
      className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#141829] select-none"
    >
      {/* Whiteboard header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-surface border-b border-border text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-text">Whiteboard</span>
          {isTeacher ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Interactive
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-inset text-text-muted font-medium">
              <Lock className="w-3 h-3" />
              View only
            </span>
          )}
          {!isTeacher && !teacherBoardActive && (
            <span className="hidden sm:inline text-[11px] text-text-subtle">
              Teacher is not currently sharing the board
            </span>
          )}
        </div>

        {/* Page switcher */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => selectPage(activePageIndex - 1)}
            disabled={activePageIndex === 0}
            aria-label="Previous whiteboard page"
            className="p-1.5 rounded-lg text-text-muted hover:bg-surface-inset disabled:opacity-35 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="px-2 tabular-nums font-medium text-text">
            Page {activePageIndex + 1} / {pageCount}
          </span>
          <button
            type="button"
            onClick={() => selectPage(activePageIndex + 1)}
            disabled={activePageIndex >= pageCount - 1}
            aria-label="Next whiteboard page"
            className="p-1.5 rounded-lg text-text-muted hover:bg-surface-inset disabled:opacity-35 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {isTeacher && (
            <button
              type="button"
              onClick={addPage}
              disabled={pageCount >= 20}
              aria-label="Add whiteboard page"
              title="Add new page"
              className="ml-1 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-inset hover:bg-border text-text font-medium disabled:opacity-40 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Page</span>
            </button>
          )}
          {!isTeacher && activePageIndex !== teacherPageIndex && (
            <button
              type="button"
              onClick={() => selectPage(teacherPageIndex)}
              className="ml-1 px-2 py-1 rounded-lg bg-brand/10 text-brand font-medium hover:bg-brand/20 transition-colors"
            >
              Follow teacher (P.{teacherPageIndex + 1})
            </button>
          )}
        </div>

        {/* Background, Export, Close */}
        <div className="flex items-center gap-1.5">
          {isTeacher && (
            <div className="hidden md:flex items-center rounded-lg bg-surface-inset p-0.5">
              {BG_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBackground(opt.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    background === opt.id
                      ? "bg-surface text-text shadow-xs"
                      : "text-text-muted hover:text-text"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={downloadNotes}
            aria-label="Save whiteboard page"
            title="Download whiteboard notes (SVG)"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-surface-inset hover:bg-border text-text font-medium transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Save</span>
          </button>

          <button
            type="button"
            onClick={closeBoard}
            aria-label="Close whiteboard panel"
            title="Close whiteboard"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-surface-inset hover:bg-red-500/15 hover:text-red-500 text-text font-medium transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Close</span>
          </button>
        </div>
      </div>

      {/* Main body: teacher tool dock + aspect-locked vector board */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
        {isTeacher && (
          <div
            role="toolbar"
            aria-label="Whiteboard drawing tools"
            className="flex md:flex-col items-center gap-1.5 p-2 bg-surface border-b md:border-b-0 md:border-r border-border overflow-x-auto md:overflow-y-auto shrink-0"
          >
            <div className="flex md:flex-col items-center gap-1">
              {tools.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTool(item.id)}
                  aria-label={item.label}
                  aria-pressed={tool === item.id}
                  title={item.label}
                  className={`p-2 rounded-lg transition-colors ${
                    tool === item.id
                      ? "bg-brand text-white"
                      : "text-text-muted hover:bg-surface-inset hover:text-text"
                  }`}
                >
                  {item.icon}
                </button>
              ))}
            </div>

            <div className="w-px h-5 md:w-6 md:h-px bg-border shrink-0" />

            {/* Colors */}
            <div className="flex md:flex-col items-center gap-1.5">
              {swatches.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => setColor(swatch)}
                  aria-label={`Color ${swatch}`}
                  aria-pressed={effectiveColor.toLowerCase() === swatch.toLowerCase()}
                  className={`w-5 h-5 rounded-full border transition-transform ${
                    effectiveColor.toLowerCase() === swatch.toLowerCase()
                      ? "scale-115 ring-2 ring-brand ring-offset-1 ring-offset-surface border-transparent"
                      : "border-border-strong hover:scale-105"
                  }`}
                  style={{ backgroundColor: swatch }}
                />
              ))}
            </div>

            <div className="w-px h-5 md:w-6 md:h-px bg-border shrink-0" />

            {/* Stroke thickness */}
            <div className="flex md:flex-col items-center gap-1">
              {STROKE_WIDTHS.map((w) => (
                <button
                  key={w.value}
                  type="button"
                  onClick={() => setStrokeWidth(w.value)}
                  aria-label={`${w.label} stroke`}
                  aria-pressed={strokeWidth === w.value}
                  title={`${w.label} stroke`}
                  className={`w-7 h-7 grid place-items-center rounded-lg transition-colors ${
                    strokeWidth === w.value ? "bg-surface-inset ring-1 ring-brand" : "hover:bg-surface-inset"
                  }`}
                >
                  <span
                    className="rounded-full bg-text"
                    style={{ width: w.value + 4, height: w.value + 4 }}
                  />
                </button>
              ))}
            </div>

            <div className="w-px h-5 md:w-6 md:h-px bg-border shrink-0" />

            {/* History & Clear */}
            <div className="flex md:flex-col items-center gap-1">
              <button
                type="button"
                onClick={undo}
                disabled={!canUndo}
                aria-label="Undo"
                title="Undo (Ctrl+Z)"
                className="p-2 rounded-lg text-text-muted hover:bg-surface-inset disabled:opacity-35 transition-colors"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={redo}
                disabled={!canRedo}
                aria-label="Redo"
                title="Redo (Ctrl+Y)"
                className="p-2 rounded-lg text-text-muted hover:bg-surface-inset disabled:opacity-35 transition-colors"
              >
                <Redo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={clearPage}
                disabled={currentPage.elements.length === 0}
                aria-label="Clear whiteboard page"
                title="Clear current page"
                className="p-2 rounded-lg text-red-500 hover:bg-red-500/10 disabled:opacity-35 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Centered aspect-locked 16:9 canvas stage */}
        <div className="flex-1 min-w-0 min-h-0 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
          <div className="relative w-full h-full flex items-center justify-center">
            <div
              className={`relative aspect-video max-w-full max-h-full w-full rounded-xl overflow-hidden shadow-2xl border ${
                isDarkBg ? "bg-[#172033] border-white/15" : "bg-white border-black/15"
              }`}
            >
              <svg
                ref={svgRef}
                data-testid="whiteboard-canvas"
                data-readonly={isTeacher ? "false" : "true"}
                viewBox={`0 0 ${WHITEBOARD_WIDTH} ${WHITEBOARD_HEIGHT}`}
                preserveAspectRatio="xMidYMid meet"
                className={`w-full h-full touch-none block ${cursorClass} ${
                  !isTeacher ? "pointer-events-none" : ""
                }`}
                onPointerDown={isTeacher ? onPointerDown : undefined}
                onPointerMove={isTeacher ? onPointerMove : undefined}
                onPointerUp={isTeacher ? finishPointer : undefined}
                onPointerCancel={isTeacher ? finishPointer : undefined}
              >
                <defs>
                  {background === "dots" && (
                    <pattern id={`${patternId}-dots`} width="40" height="40" patternUnits="userSpaceOnUse">
                      <circle cx="20" cy="20" r="1.6" fill="#cbd5e1" />
                    </pattern>
                  )}
                  {background === "lined" && (
                    <pattern id={`${patternId}-lined`} width="1600" height="60" patternUnits="userSpaceOnUse">
                      <line x1="0" y1="59" x2="1600" y2="59" stroke="#e2e8f0" strokeWidth="1.5" />
                    </pattern>
                  )}
                  {background === "dark" && (
                    <pattern id={`${patternId}-dark`} width="48" height="48" patternUnits="userSpaceOnUse">
                      <circle cx="24" cy="24" r="1.2" fill="rgba(255,255,255,0.12)" />
                    </pattern>
                  )}
                </defs>

                <rect width={WHITEBOARD_WIDTH} height={WHITEBOARD_HEIGHT} fill={isDarkBg ? "#172033" : "#ffffff"} />
                {background === "dots" && (
                  <rect width={WHITEBOARD_WIDTH} height={WHITEBOARD_HEIGHT} fill={`url(#${patternId}-dots)`} />
                )}
                {background === "lined" && (
                  <rect width={WHITEBOARD_WIDTH} height={WHITEBOARD_HEIGHT} fill={`url(#${patternId}-lined)`} />
                )}
                {background === "dark" && (
                  <rect width={WHITEBOARD_WIDTH} height={WHITEBOARD_HEIGHT} fill={`url(#${patternId}-dark)`} />
                )}

                {renderElements.map((el) => (
                  <BoardElementView key={el.id} element={el} />
                ))}

                {laserPoint && (
                  <g pointerEvents="none" data-testid="whiteboard-laser">
                    <circle cx={laserPoint.x} cy={laserPoint.y} r="16" fill="rgba(239, 68, 68, 0.28)" />
                    <circle cx={laserPoint.x} cy={laserPoint.y} r="6" fill="#ef4444" stroke="#ffffff" strokeWidth="2" />
                  </g>
                )}
              </svg>

              {/* Inline text editor overlay (Teacher only) */}
              {isTeacher && textDraft && (
                <div
                  className="absolute z-20"
                  style={{
                    left: `${Math.min(82, (textDraft.x / WHITEBOARD_WIDTH) * 100)}%`,
                    top: `${Math.min(82, (textDraft.y / WHITEBOARD_HEIGHT) * 100)}%`,
                  }}
                >
                  <textarea
                    ref={textInputRef}
                    rows={2}
                    value={textDraft.value}
                    onChange={(e) => setTextDraft((prev) => (prev ? { ...prev, value: e.target.value } : null))}
                    onBlur={() => commitTextDraft(textDraft)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        commitTextDraft(textDraft);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setTextDraft(null);
                      }
                    }}
                    placeholder="Type here… (Enter to place)"
                    aria-label="Whiteboard text input"
                    className={`min-w-44 px-2.5 py-1.5 rounded-lg border border-brand shadow-lg text-sm outline-none resize-none ${
                      isDarkBg ? "bg-[#0f172a] text-white placeholder:text-white/40" : "bg-white text-neutral-900"
                    }`}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function BoardElementView({ element }: { element: WhiteboardElement }) {
  if (element.kind === "pen" || element.kind === "highlighter") {
    return (
      <path
        d={pointsToSvgPath(element.points)}
        fill="none"
        stroke={element.color}
        strokeWidth={element.width}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={element.kind === "highlighter" ? 0.38 : 1}
      />
    );
  }

  if (element.kind === "line") {
    return (
      <line
        x1={element.x1}
        y1={element.y1}
        x2={element.x2}
        y2={element.y2}
        stroke={element.color}
        strokeWidth={element.width}
        strokeLinecap="round"
      />
    );
  }

  if (element.kind === "arrow") {
    const head = arrowHeadPath(element.x1, element.y1, element.x2, element.y2, element.width);
    return (
      <g
        stroke={element.color}
        strokeWidth={element.width}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      >
        <line x1={element.x1} y1={element.y1} x2={element.x2} y2={element.y2} />
        {head && <path d={head} />}
      </g>
    );
  }

  if (element.kind === "rect") {
    const x = Math.min(element.x1, element.x2);
    const y = Math.min(element.y1, element.y2);
    const width = Math.abs(element.x2 - element.x1);
    const height = Math.abs(element.y2 - element.y1);
    return (
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={4}
        fill="none"
        stroke={element.color}
        strokeWidth={element.width}
      />
    );
  }

  if (element.kind === "ellipse") {
    const cx = (element.x1 + element.x2) / 2;
    const cy = (element.y1 + element.y2) / 2;
    const rx = Math.abs(element.x2 - element.x1) / 2;
    const ry = Math.abs(element.y2 - element.y1) / 2;
    return (
      <ellipse
        cx={cx}
        cy={cy}
        rx={rx}
        ry={ry}
        fill="none"
        stroke={element.color}
        strokeWidth={element.width}
      />
    );
  }

  const lines = element.text.split("\n");
  return (
    <text
      x={element.x}
      y={element.y}
      fill={element.color}
      fontSize={element.fontSize}
      fontWeight={500}
      fontFamily="system-ui, -apple-system, sans-serif"
    >
      {lines.map((line, i) => (
        <tspan key={i} x={element.x} dy={i === 0 ? 0 : element.fontSize * 1.3}>
          {line}
        </tspan>
      ))}
    </text>
  );
}
