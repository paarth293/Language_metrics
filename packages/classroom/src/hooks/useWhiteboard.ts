"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { isValidBackground, isValidElement, isValidPages } from "../whiteboard/geometry";

const MAX_HISTORY = 40;
const MAX_SNAPSHOT_CHARS = 12_000;
const LIVE_THROTTLE_MS = 35;
const LASER_TTL_MS = 1_800;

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
      const json = JSON.stringify(message);
      if (message.type === "snapshot" && json.length > MAX_SNAPSHOT_CHARS) {
        const syncId = createId("sync");
        const total = Math.ceil(json.length / MAX_SNAPSHOT_CHARS);
        const encoder = new TextEncoder();
        for (let index = 0; index < total; index++) {
          const data = json.slice(index * MAX_SNAPSHOT_CHARS, (index + 1) * MAX_SNAPSHOT_CHARS);
          const chunkMsg: WhiteboardWireMessage = { v: 1, type: "snapshot-chunk", syncId, index, total, data };
          sendRawRef.current(encoder.encode(JSON.stringify(chunkMsg)), true);
        }
        return;
      }
      sendRawRef.current(new TextEncoder().encode(json), reliable);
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

  const { send } = useDataChannel(WHITEBOARD_TOPIC, (msg) => {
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

      switch (decoded.type) {
        case "snapshot": {
          applyRemoteSnapshot(decoded);
          break;
        }
        case "snapshot-chunk": {
          const { syncId, index, total, data } = decoded;
          if (
            typeof syncId !== "string" ||
            typeof index !== "number" ||
            typeof total !== "number" ||
            typeof data !== "string" ||
            total < 1 ||
            total > 100 ||
            index < 0 ||
            index >= total
          ) {
            return;
          }
          const buf = chunkBufferRef.current;
          const entry = buf.get(syncId) ?? { total, parts: new Array<string | undefined>(total) };
          entry.parts[index] = data;
          buf.set(syncId, entry);
          if (entry.parts.every((part) => typeof part === "string")) {
            buf.delete(syncId);
            const full = JSON.parse(entry.parts.join("")) as Record<string, unknown>;
            if (full && full.v === 1 && full.type === "snapshot") {
              applyRemoteSnapshot(full);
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
    } catch {
      // Ignore malformed payloads on the whiteboard topic.
    }
  });

  useEffect(() => {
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
      transmit({ v: 1, type: "element-upsert", pageId: page.id, element }, true);
    },
    [isTeacher, pushHistory, transmit]
  );

  const broadcastLiveElement = useCallback(
    (element: WhiteboardElement | null) => {
      if (!isTeacher) return;
      const page = boardRef.current.pages[boardRef.current.activePageIndex];
      if (!page) return;
      if (!element) {
        setLiveElement(null);
        return;
      }
      setLiveElement({ pageId: page.id, element });
      const now = Date.now();
      if (now - lastLiveSentAtRef.current >= LIVE_THROTTLE_MS) {
        lastLiveSentAtRef.current = now;
        transmit({ v: 1, type: "element-live", pageId: page.id, element }, false);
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
