"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useConnectionState, useDataChannel, useLocalParticipant, useRoomContext } from "@livekit/components-react";
import { ConnectionState, RoomEvent } from "livekit-client";
import {
  WHITEBOARD_TOPIC,
  type Point,
  type WhiteboardBackground,
  type WhiteboardElement,
  type WhiteboardPage,
  type WhiteboardWireMessage,
} from "../whiteboard/types";
import { isValidBackground, isValidElement, isValidPages, isValidPoint } from "../whiteboard/geometry";

const MAX_HISTORY = 40;
/**
 * LiveKit delivers a data packet of up to about 15 KiB; a larger one is
 * dropped. Every message is measured in bytes after encoding, because JSON
 * escaping and non-Latin text make the character count understate it.
 */
const MAX_MESSAGE_BYTES = 14_000;
const CHUNK_CHARS = 6_000;
const MAX_CHUNKS = 400;
const MAX_PENDING_CHUNK_SETS = 8;
const LIVE_THROTTLE_MS = 50;
const MAX_APPEND_POINTS = 500;
const LASER_TTL_MS = 1_800;

interface IncomingMessage {
  payload: Uint8Array;
  from?: { identity: string; metadata?: string };
}

/** Split JSON into slices whose wrapped chunk message stays under the packet limit. */
function splitForWire(json: string, encoder: TextEncoder): string[] {
  const parts: string[] = [];
  let start = 0;
  while (start < json.length) {
    let size = Math.min(CHUNK_CHARS, json.length - start);
    // 200 bytes leave room for the chunk envelope around the slice.
    while (size > 1 && encoder.encode(JSON.stringify(json.slice(start, start + size))).byteLength > MAX_MESSAGE_BYTES - 200) {
      size = Math.floor(size / 2);
    }
    parts.push(json.slice(start, start + size));
    start += size;
  }
  return parts;
}

interface BoardState {
  pages: WhiteboardPage[];
  activePageIndex: number;
  background: WhiteboardBackground;
}

const INITIAL_BOARD: BoardState = {
  pages: [{ id: "page-1", elements: [] }],
  activePageIndex: 0,
  background: "dots",
};

function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function isAuthorizedTeacherMessage(participant?: { metadata?: string } | null): boolean {
  if (!participant?.metadata) return true;
  try {
    const parsed = JSON.parse(participant.metadata) as { role?: unknown };
    if (typeof parsed.role === "string") {
      return parsed.role === "TEACHER";
    }
    return true;
  } catch {
    return false;
  }
}

export function useWhiteboard(role: "TEACHER" | "STUDENT" | "ADMIN") {
  const isTeacher = role === "TEACHER";
  const room = useRoomContext();
  const connectionState = useConnectionState();
  const { localParticipant } = useLocalParticipant();

  const [board, setBoard] = useState<BoardState>(INITIAL_BOARD);
  const [past, setPast] = useState<BoardState[]>([]);
  const [future, setFuture] = useState<BoardState[]>([]);

  const [boardOpen, setBoardOpen] = useState(false);
  const [teacherBoardActive, setTeacherBoardActive] = useState(false);
  const [studentPageIndex, setStudentPageIndex] = useState<number | null>(null);
  const [liveElement, setLiveElement] = useState<{ pageId: string; element: WhiteboardElement } | null>(null);
  const [laserPoint, setLaserPoint] = useState<Point | null>(null);

  const boardRef = useRef(board);
  const boardOpenRef = useRef(boardOpen);
  const teacherBoardActiveRef = useRef(teacherBoardActive);
  const studentDismissedRef = useRef(false);
  const studentPinnedOpenRef = useRef(false);
  const chunkBufferRef = useRef(new Map<string, { total: number; parts: Array<string | undefined> }>());
  const lastLiveSentAtRef = useRef(0);
  const lastLaserSentAtRef = useRef(0);
  const liveSentRef = useRef<{ id: string; sentPoints: number } | null>(null);
  const laserTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncSentForRoomRef = useRef(false);

  useEffect(() => {
    boardRef.current = board;
  }, [board]);

  useEffect(() => {
    boardOpenRef.current = boardOpen;
  }, [boardOpen]);

  useEffect(() => {
    teacherBoardActiveRef.current = teacherBoardActive;
  }, [teacherBoardActive]);

  const scheduleLaserClear = useCallback(() => {
    if (laserTimerRef.current) clearTimeout(laserTimerRef.current);
    laserTimerRef.current = setTimeout(() => {
      setLaserPoint(null);
    }, LASER_TTL_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (laserTimerRef.current) clearTimeout(laserTimerRef.current);
    };
  }, []);

  const sendRawRef = useRef<(payload: Uint8Array, reliable: boolean) => void>(() => {});

  const transmit = useCallback((message: WhiteboardWireMessage, reliable: boolean) => {
    try {
      const encoder = new TextEncoder();
      const json = JSON.stringify(message);
      const bytes = encoder.encode(json);
      if (bytes.byteLength <= MAX_MESSAGE_BYTES) {
        sendRawRef.current(bytes, reliable);
        return;
      }
      // Too large for one packet, so LiveKit would drop it whole. Any message
      // can be this large (a long stroke's upsert, not only a snapshot), so
      // split it. A lossy message this large is not worth sending at all.
      if (!reliable) return;
      const syncId = createId("sync");
      const parts = splitForWire(json, encoder);
      parts.forEach((data, index) => {
        const chunkMsg: WhiteboardWireMessage = { v: 1, type: "snapshot-chunk", syncId, index, total: parts.length, data };
        sendRawRef.current(encoder.encode(JSON.stringify(chunkMsg)), true);
      });
    } catch {
      // Transient channel send failures are recoverable on next sync-request or stroke.
    }
  }, []);

  const sendSnapshot = useCallback(
    (state: BoardState, active: boolean) => {
      transmit(
        {
          v: 1,
          type: "snapshot",
          pages: state.pages,
          activePageIndex: state.activePageIndex,
          background: state.background,
          active,
        },
        true
      );
    },
    [transmit]
  );

  const applyRemoteSnapshot = useCallback((decoded: Record<string, unknown>) => {
    if (!isValidPages(decoded.pages)) return;
    const rawIdx = typeof decoded.activePageIndex === "number" ? decoded.activePageIndex : 0;
    const clampedIdx = Math.max(0, Math.min(decoded.pages.length - 1, Math.floor(rawIdx)));
    const nextBg = isValidBackground(decoded.background) ? decoded.background : "dots";
    const remoteActive = Boolean(decoded.active);

    setBoard({
      pages: decoded.pages,
      activePageIndex: clampedIdx,
      background: nextBg,
    });
    setStudentPageIndex(null);
    setLiveElement(null);
    setTeacherBoardActive(remoteActive);

    if (remoteActive && !studentDismissedRef.current) {
      setBoardOpen(true);
      studentPinnedOpenRef.current = false;
    } else if (!remoteActive && !studentPinnedOpenRef.current && teacherBoardActiveRef.current) {
      setBoardOpen(false);
    }
  }, []);

  const dispatchDecoded = (decoded: Record<string, unknown>, viaChunk: boolean) => {
    switch (decoded.type) {
      case "snapshot": {
        applyRemoteSnapshot(decoded);
        break;
      }
      case "snapshot-chunk": {
        if (viaChunk) return;
        const { syncId, index, total, data } = decoded;
        if (
          typeof syncId !== "string" ||
          typeof index !== "number" ||
          typeof total !== "number" ||
          typeof data !== "string" ||
          !Number.isInteger(index) ||
          !Number.isInteger(total) ||
          total < 1 ||
          total > MAX_CHUNKS ||
          index < 0 ||
          index >= total
        ) {
          return;
        }
        const buf = chunkBufferRef.current;
        // Filled, not `new Array(total)`: `every` skips the holes of a sparse
        // array, so the first chunk alone used to count as a complete set, the
        // join failed to parse, and every chunked snapshot was thrown away.
        const entry = buf.get(syncId) ?? { total, parts: Array.from({ length: total }, (): string | undefined => undefined) };
        if (entry.total !== total) return;
        entry.parts[index] = data;
        buf.set(syncId, entry);
        // A set whose remaining chunks never arrive (sender left mid-send)
        // would otherwise sit in memory for the rest of the class.
        while (buf.size > MAX_PENDING_CHUNK_SETS) {
          const oldest = buf.keys().next().value;
          if (oldest === undefined) break;
          buf.delete(oldest);
        }
        if (entry.parts.every((part) => typeof part === "string")) {
          buf.delete(syncId);
          const full = JSON.parse(entry.parts.join("")) as Record<string, unknown>;
          if (full && full.v === 1 && typeof full.type === "string") {
            dispatchDecoded(full, true);
          }
        }
        break;
      }
      case "board-status": {
        const nextActive = Boolean(decoded.active);
        setTeacherBoardActive(nextActive);
        if (nextActive) {
          if (!studentDismissedRef.current) {
            setBoardOpen(true);
            studentPinnedOpenRef.current = false;
          }
        } else {
          studentDismissedRef.current = false;
          if (!studentPinnedOpenRef.current) {
            setBoardOpen(false);
          }
        }
        break;
      }
      case "element-live": {
        const pageId = decoded.pageId;
        if (typeof pageId !== "string" || !isValidElement(decoded.element)) return;
        setLiveElement({ pageId, element: decoded.element });
        break;
      }
      case "element-live-append": {
        const { pageId, elementId, start, points } = decoded;
        if (
          typeof pageId !== "string" ||
          typeof elementId !== "string" ||
          typeof start !== "number" ||
          !Number.isInteger(start) ||
          start < 0 ||
          !Array.isArray(points) ||
          points.length === 0 ||
          points.length > MAX_APPEND_POINTS ||
          !points.every(isValidPoint)
        ) {
          return;
        }
        setLiveElement((prev) => {
          if (!prev || prev.pageId !== pageId || prev.element.id !== elementId) return prev;
          const el = prev.element;
          if (el.kind !== "pen" && el.kind !== "highlighter") return prev;
          // A gap means a message went missing; the committed stroke that
          // ends every drag carries the full shape and repairs it.
          if (start > el.points.length) return prev;
          const next = { ...el, points: el.points.slice(0, start).concat(points) };
          return isValidElement(next) ? { pageId, element: next } : prev;
        });
        break;
      }
      case "element-live-clear": {
        const { elementId } = decoded;
        if (typeof elementId !== "string") return;
        setLiveElement((prev) => (prev && prev.element.id === elementId ? null : prev));
        break;
      }
      case "element-upsert": {
        const pageId = decoded.pageId;
        const el = decoded.element;
        if (typeof pageId !== "string" || !isValidElement(el)) return;
        setLiveElement(null);
        setBoard((prev) => {
          const exists = prev.pages.some((p) => p.id === pageId);
          if (!exists) return prev;
          return {
            ...prev,
            pages: prev.pages.map((p) => {
              if (p.id !== pageId) return p;
              const found = p.elements.some((existing) => existing.id === el.id);
              return {
                ...p,
                elements: found
                  ? p.elements.map((existing) => (existing.id === el.id ? el : existing))
                  : [...p.elements, el],
              };
            }),
          };
        });
        break;
      }
      case "element-delete": {
        const { pageId, elementId } = decoded;
        if (typeof pageId !== "string" || typeof elementId !== "string") return;
        setBoard((prev) => ({
          ...prev,
          pages: prev.pages.map((p) =>
            p.id === pageId ? { ...p, elements: p.elements.filter((el) => el.id !== elementId) } : p
          ),
        }));
        break;
      }
      case "laser": {
        const rawPt = decoded.point as { x?: unknown; y?: unknown } | null;
        if (rawPt === null) {
          setLaserPoint(null);
        } else if (
          rawPt &&
          typeof rawPt === "object" &&
          typeof rawPt.x === "number" &&
          typeof rawPt.y === "number" &&
          Number.isFinite(rawPt.x) &&
          Number.isFinite(rawPt.y)
        ) {
          setLaserPoint({ x: rawPt.x, y: rawPt.y });
          scheduleLaserClear();
        }
        break;
      }
      default:
        break;
    }
  };

  const handleIncoming = (msg: IncomingMessage) => {
    try {
      const decoded = JSON.parse(new TextDecoder().decode(msg.payload)) as Record<string, unknown>;
      if (!decoded || decoded.v !== 1 || typeof decoded.type !== "string") return;
      if (msg.from && msg.from.identity === localParticipant.identity) return;

      if (isTeacher) {
        if (decoded.type === "sync-request") {
          sendSnapshot(boardRef.current, boardOpenRef.current);
        }
        return;
      }

      if (!isAuthorizedTeacherMessage(msg.from)) return;
      dispatchDecoded(decoded, false);
    } catch {
      // Ignore malformed payloads on the whiteboard topic.
    }
  };

  // useDataChannel rebuilds its subscription whenever the callback changes.
  // This component re-renders on every pointer move while someone draws, so
  // an inline callback re-subscribed up to 60 times a second. Hand it one
  // stable function that always calls the latest handler.
  const handleIncomingRef = useRef(handleIncoming);
  useEffect(() => {
    handleIncomingRef.current = handleIncoming;
  });
  const onMessage = useCallback((msg: IncomingMessage) => handleIncomingRef.current(msg), []);
  const { send } = useDataChannel(WHITEBOARD_TOPIC, onMessage);

  // A layout effect, so the sender is connected before anyone can click. With a
  // deferred effect, a message sent right after the classroom appeared went to
  // the no-op above and was lost.
  useLayoutEffect(() => {
    sendRawRef.current = (payload: Uint8Array, reliable: boolean) => {
      void Promise.resolve(send(payload, { reliable })).catch(() => {});
    };
  }, [send]);

  // Late joiner sync: student requests the latest snapshot on connect;
  // teacher also pushes snapshot when a participant joins.
  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) {
      syncSentForRoomRef.current = false;
      return;
    }
    if (!isTeacher && !syncSentForRoomRef.current) {
      syncSentForRoomRef.current = true;
      transmit({ v: 1, type: "sync-request" }, true);
    }
  }, [connectionState, isTeacher, transmit]);

  useEffect(() => {
    if (!isTeacher || typeof room?.on !== "function" || typeof room?.off !== "function") return;
    const onParticipantConnected = () => {
      const hasNotes = boardRef.current.pages.some((p) => p.elements.length > 0) || boardRef.current.pages.length > 1;
      if (boardOpenRef.current || hasNotes) {
        setTimeout(() => {
          sendSnapshot(boardRef.current, boardOpenRef.current);
        }, 250);
      }
    };
    room.on(RoomEvent.ParticipantConnected, onParticipantConnected);
    return () => {
      room.off(RoomEvent.ParticipantConnected, onParticipantConnected);
    };
  }, [isTeacher, room, sendSnapshot]);

  const pushHistory = useCallback((snapshot: BoardState) => {
    setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snapshot]);
    setFuture([]);
  }, []);

  const openBoard = useCallback(() => {
    setBoardOpen(true);
    if (isTeacher) {
      setTeacherBoardActive(true);
      transmit({ v: 1, type: "board-status", active: true }, true);
      sendSnapshot(boardRef.current, true);
    } else {
      studentDismissedRef.current = false;
      studentPinnedOpenRef.current = !teacherBoardActiveRef.current;
      transmit({ v: 1, type: "sync-request" }, true);
    }
  }, [isTeacher, sendSnapshot, transmit]);

  const closeBoard = useCallback(() => {
    setBoardOpen(false);
    setLiveElement(null);
    setLaserPoint(null);
    liveSentRef.current = null;
    if (isTeacher) {
      setTeacherBoardActive(false);
      transmit({ v: 1, type: "board-status", active: false }, true);
    } else {
      studentPinnedOpenRef.current = false;
      if (teacherBoardActiveRef.current) {
        studentDismissedRef.current = true;
      }
    }
  }, [isTeacher, transmit]);

  const toggleBoard = useCallback(() => {
    if (boardOpenRef.current) {
      closeBoard();
    } else {
      openBoard();
    }
  }, [closeBoard, openBoard]);

  const commitElement = useCallback(
    (element: WhiteboardElement) => {
      if (!isTeacher) return;
      const prev = boardRef.current;
      const page = prev.pages[prev.activePageIndex];
      if (!page) return;
      pushHistory(prev);
      const nextPages = prev.pages.map((p, idx) => {
        if (idx !== prev.activePageIndex) return p;
        const exists = p.elements.some((el) => el.id === element.id);
        return {
          ...p,
          elements: exists
            ? p.elements.map((el) => (el.id === element.id ? element : el))
            : [...p.elements, element],
        };
      });
      const nextState = { ...prev, pages: nextPages };
      boardRef.current = nextState;
      setBoard(nextState);
      setLiveElement(null);
      liveSentRef.current = null;
      transmit({ v: 1, type: "element-upsert", pageId: page.id, element }, true);
    },
    [isTeacher, pushHistory, transmit]
  );

  const broadcastLiveElement = useCallback(
    (element: WhiteboardElement | null) => {
      if (!isTeacher) return;
      const page = boardRef.current.pages[boardRef.current.activePageIndex];
      if (!page) return;
      const sent = liveSentRef.current;
      if (!element) {
        // Without this the student kept seeing a shape the teacher discarded.
        if (sent) transmit({ v: 1, type: "element-live-clear", elementId: sent.id }, true);
        liveSentRef.current = null;
        setLiveElement(null);
        return;
      }
      setLiveElement({ pageId: page.id, element });
      const isStroke = element.kind === "pen" || element.kind === "highlighter";

      // Live updates go on the reliable channel: they are small now, and
      // reliable keeps them ordered ahead of the upsert that ends the drag.
      if (!sent || sent.id !== element.id) {
        liveSentRef.current = { id: element.id, sentPoints: isStroke ? element.points.length : 0 };
        lastLiveSentAtRef.current = Date.now();
        transmit({ v: 1, type: "element-live", pageId: page.id, element }, true);
        return;
      }
      const now = Date.now();
      if (now - lastLiveSentAtRef.current < LIVE_THROTTLE_MS) return;
      lastLiveSentAtRef.current = now;
      if (isStroke) {
        // Only the points added since the last send. Points skipped by the
        // throttle are carried by the next message, not lost.
        if (element.points.length <= sent.sentPoints) return;
        const points = element.points.slice(sent.sentPoints, sent.sentPoints + MAX_APPEND_POINTS);
        transmit(
          { v: 1, type: "element-live-append", pageId: page.id, elementId: element.id, start: sent.sentPoints, points },
          true
        );
        sent.sentPoints += points.length;
      } else {
        transmit({ v: 1, type: "element-live", pageId: page.id, element }, true);
      }
    },
    [isTeacher, transmit]
  );

  const deleteElement = useCallback(
    (elementId: string) => {
      if (!isTeacher) return;
      const prev = boardRef.current;
      const page = prev.pages[prev.activePageIndex];
      if (!page || !page.elements.some((el) => el.id === elementId)) return;
      pushHistory(prev);
      const nextState: BoardState = {
        ...prev,
        pages: prev.pages.map((p, idx) =>
          idx === prev.activePageIndex ? { ...p, elements: p.elements.filter((el) => el.id !== elementId) } : p
        ),
      };
      boardRef.current = nextState;
      setBoard(nextState);
      transmit({ v: 1, type: "element-delete", pageId: page.id, elementId }, true);
    },
    [isTeacher, pushHistory, transmit]
  );

  const clearPage = useCallback(() => {
    if (!isTeacher) return;
    const prev = boardRef.current;
    const page = prev.pages[prev.activePageIndex];
    if (!page || page.elements.length === 0) return;
    pushHistory(prev);
    const nextState: BoardState = {
      ...prev,
      pages: prev.pages.map((p, idx) => (idx === prev.activePageIndex ? { ...p, elements: [] } : p)),
    };
    boardRef.current = nextState;
    setBoard(nextState);
    sendSnapshot(nextState, boardOpenRef.current);
  }, [isTeacher, pushHistory, sendSnapshot]);

  const setBackground = useCallback(
    (background: WhiteboardBackground) => {
      if (!isTeacher) return;
      const prev = boardRef.current;
      if (prev.background === background) return;
      pushHistory(prev);
      const nextState = { ...prev, background };
      boardRef.current = nextState;
      setBoard(nextState);
      sendSnapshot(nextState, boardOpenRef.current);
    },
    [isTeacher, pushHistory, sendSnapshot]
  );

  const addPage = useCallback(() => {
    if (!isTeacher) return;
    const prev = boardRef.current;
    if (prev.pages.length >= 20) return;
    pushHistory(prev);
    const nextPages = [...prev.pages, { id: createId("page"), elements: [] }];
    const nextState: BoardState = {
      ...prev,
      pages: nextPages,
      activePageIndex: nextPages.length - 1,
    };
    boardRef.current = nextState;
    setBoard(nextState);
    sendSnapshot(nextState, boardOpenRef.current);
  }, [isTeacher, pushHistory, sendSnapshot]);

  const selectPage = useCallback(
    (index: number) => {
      const prev = boardRef.current;
      const clamped = Math.max(0, Math.min(prev.pages.length - 1, index));
      if (!isTeacher) {
        setStudentPageIndex(clamped === prev.activePageIndex ? null : clamped);
        return;
      }
      if (prev.activePageIndex === clamped) return;
      const nextState = { ...prev, activePageIndex: clamped };
      boardRef.current = nextState;
      setBoard(nextState);
      sendSnapshot(nextState, boardOpenRef.current);
    },
    [isTeacher, sendSnapshot]
  );

  const undo = useCallback(() => {
    if (!isTeacher || past.length === 0) return;
    const current = boardRef.current;
    const previous = past[past.length - 1];
    boardRef.current = previous;
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [current, ...f.slice(0, MAX_HISTORY - 1)]);
    setBoard(previous);
    sendSnapshot(previous, boardOpenRef.current);
  }, [isTeacher, past, sendSnapshot]);

  const redo = useCallback(() => {
    if (!isTeacher || future.length === 0) return;
    const current = boardRef.current;
    const next = future[0];
    boardRef.current = next;
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), current]);
    setBoard(next);
    sendSnapshot(next, boardOpenRef.current);
  }, [isTeacher, future, sendSnapshot]);

  const broadcastLaser = useCallback(
    (point: Point | null) => {
      if (!isTeacher) return;
      setLaserPoint(point);
      if (point) scheduleLaserClear();
      const now = Date.now();
      if (!point || now - lastLaserSentAtRef.current >= 30) {
        lastLaserSentAtRef.current = now;
        transmit({ v: 1, type: "laser", point }, false);
      }
    },
    [isTeacher, scheduleLaserClear, transmit]
  );

  const effectivePageIndex = isTeacher ? board.activePageIndex : (studentPageIndex ?? board.activePageIndex);
  const currentPage = useMemo(
    () => board.pages[effectivePageIndex] ?? board.pages[0],
    [board.pages, effectivePageIndex]
  );

  return {
    isTeacher,
    boardOpen,
    teacherBoardActive,
    pages: board.pages,
    pageCount: board.pages.length,
    activePageIndex: effectivePageIndex,
    teacherPageIndex: board.activePageIndex,
    currentPage,
    background: board.background,
    liveElement: liveElement && liveElement.pageId === currentPage.id ? liveElement.element : null,
    laserPoint,
    canUndo: isTeacher && past.length > 0,
    canRedo: isTeacher && future.length > 0,
    openBoard,
    closeBoard,
    toggleBoard,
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
  };
}
