export const WHITEBOARD_WIDTH = 1600;
export const WHITEBOARD_HEIGHT = 900;
export const WHITEBOARD_TOPIC = "lm-whiteboard";

export type WhiteboardTool =
  | "pen"
  | "highlighter"
  | "text"
  | "line"
  | "arrow"
  | "rect"
  | "ellipse"
  | "eraser"
  | "laser";

export type WhiteboardBackground = "dots" | "lined" | "plain" | "dark";

export interface Point {
  x: number;
  y: number;
}

interface StrokeBase {
  id: string;
  color: string;
  width: number;
  points: Point[];
}

export type StrokeElement =
  | (StrokeBase & { kind: "pen" })
  | (StrokeBase & { kind: "highlighter" });

interface ShapeBase {
  id: string;
  color: string;
  width: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type ShapeElement =
  | (ShapeBase & { kind: "line" })
  | (ShapeBase & { kind: "arrow" })
  | (ShapeBase & { kind: "rect" })
  | (ShapeBase & { kind: "ellipse" });

export interface TextElement {
  id: string;
  kind: "text";
  color: string;
  fontSize: number;
  x: number;
  y: number;
  text: string;
}

export type WhiteboardElement = StrokeElement | ShapeElement | TextElement;

export interface WhiteboardPage {
  id: string;
  elements: WhiteboardElement[];
}

export interface WhiteboardSnapshotPayload {
  pages: WhiteboardPage[];
  activePageIndex: number;
  background: WhiteboardBackground;
  active: boolean;
}

export type WhiteboardWireMessage =
  | ({ v: 1; type: "snapshot" } & WhiteboardSnapshotPayload)
  | { v: 1; type: "snapshot-chunk"; syncId: string; index: number; total: number; data: string }
  | { v: 1; type: "element-upsert"; pageId: string; element: WhiteboardElement }
  | { v: 1; type: "element-live"; pageId: string; element: WhiteboardElement }
  // The points a stroke in progress gained since the last message. Sending the
  // whole stroke on every pointer move grew to megabits per second on a long
  // stroke and starved the class audio of uplink.
  | { v: 1; type: "element-live-append"; pageId: string; elementId: string; start: number; points: Point[] }
  | { v: 1; type: "element-live-clear"; elementId: string }
  | { v: 1; type: "element-delete"; pageId: string; elementId: string }
  | { v: 1; type: "board-status"; active: boolean }
  | { v: 1; type: "laser"; point: Point | null }
  | { v: 1; type: "sync-request" };
