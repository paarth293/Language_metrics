"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";

type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function currentFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as FullscreenDoc;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

/**
 * Manages classroom fullscreen across both full-window CSS layout (`fixed inset-0`)
 * and the browser Fullscreen API (`requestFullscreen`). Always enables the
 * full-window layout so expanding works seamlessly on iOS Safari, embedded
 * contexts, or when `requestFullscreen` is declined.
 */
export function useFullscreen(targetRef: RefObject<HTMLElement | null>) {
  const [isFullWindow, setIsFullWindow] = useState(false);

  const exitFullscreen = useCallback(() => {
    setIsFullWindow(false);
    if (typeof document === "undefined") return;
    const doc = document as FullscreenDoc;
    try {
      if (doc.fullscreenElement && doc.exitFullscreen) {
        void Promise.resolve(doc.exitFullscreen()).catch(() => {});
      } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
        void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
      }
    } catch {
      // Best-effort native fullscreen exit
    }
  }, []);

  const enterFullscreen = useCallback(() => {
    setIsFullWindow(true);
    const el = targetRef.current as FullscreenEl | null;
    if (!el) return;
    try {
      if (el.requestFullscreen) {
        void Promise.resolve(el.requestFullscreen()).catch(() => {});
      } else if (el.webkitRequestFullscreen) {
        void Promise.resolve(el.webkitRequestFullscreen()).catch(() => {});
      }
    } catch {
      // Fullscreen API unavailable or blocked; full-window CSS layout remains active.
    }
  }, [targetRef]);

  const toggleFullscreen = useCallback(() => {
    if (isFullWindow || currentFullscreenElement()) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  }, [isFullWindow, enterFullscreen, exitFullscreen]);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!currentFullscreenElement()) {
        setIsFullWindow(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isFullWindow && !currentFullscreenElement()) {
        setIsFullWindow(false);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isFullWindow]);

  return {
    isFullscreen: isFullWindow,
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  };
}
