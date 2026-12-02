import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act, type ReactNode } from "react";
import LiveClassroom from "./LiveClassroom";

type MockReceive = (message: {
  payload: Uint8Array;
  from: { identity: string; name: string; metadata?: string };
}) => void;

const mocks = vi.hoisted(() => ({
  stop: vi.fn(),
  disconnect: vi.fn(),
  fetch: vi.fn(),
  send: vi.fn(),
  tracks: [] as unknown[],
  receivers: new Map<string, MockReceive>(),
}));

vi.mock("./hooks/usePrejoinDevices", () => ({
  usePrejoinDevices: () => ({
    ready: true, cameraEnabled: false, micEnabled: true, micLevel: 0,
    attachVideo: vi.fn(), toggleMic: vi.fn(), toggleCamera: vi.fn(), stop: mocks.stop,
  }),
}));

vi.mock("@livekit/components-react", () => ({
  LiveKitRoom: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  RoomAudioRenderer: () => null,
  VideoTrack: ({ className }: { className?: string }) => <video className={className} />,
  useConnectionState: () => "connected",
  useRoomContext: () => ({ disconnect: mocks.disconnect }),
  useTracks: () => mocks.tracks,
  useParticipants: () => [],
  useLocalParticipant: () => ({ localParticipant: { identity: "self" }, isMicrophoneEnabled: true, isCameraEnabled: false }),
  useDataChannel: (topic: string, receive: MockReceive) => {
    mocks.receivers.set(topic, receive);
    return {
      send: (payload: Uint8Array, options?: unknown) => mocks.send(topic, payload, options),
    };
  },
}));

beforeEach(() => {
  Element.prototype.scrollTo = vi.fn();
  mocks.tracks = [];
  mocks.receivers.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const grant = {
  token: "test-token", serverUrl: "wss://example.invalid", profile: "low",
  participantName: "Learner", otherPartyName: "Tutor", coinsPerMinute: 1,
  scheduledEnd: "2099-01-01T00:00:00Z", hardEndsAt: "2099-01-01T00:05:00Z",
  recordingEnabled: true,
};

function decodeWhiteboardMessages() {
  return mocks.send.mock.calls
    .filter((call) => call[0] === "lm-whiteboard")
    .map((call) => JSON.parse(new TextDecoder().decode(call[1] as Uint8Array)) as Record<string, unknown>);
}

describe("shared classroom integration", () => {
  it.each(["STUDENT", "TEACHER"])("preserves prejoin and role-specific controls for %s", async (role) => {
    mocks.fetch.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => url === "/api/live/token" ? { ...grant, role } : { billableMinutes: 0, coinsSoFar: 0 },
    }));
    vi.stubGlobal("fetch", mocks.fetch);
    render(<LiveClassroom classSessionId="session-1" exitHref="/classes" />);
    expect(mocks.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));
    await screen.findByRole("button", { name: "Mute microphone" });
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledWith("/api/live/token", expect.objectContaining({
      method: "POST", credentials: "include", body: JSON.stringify({ classSessionId: "session-1", profile: "low" }),
    }));
    expect(screen.getByRole("button", { name: "Open whiteboard" })).toBeTruthy();
    if (role === "TEACHER") {
      expect(screen.getByRole("button", { name: "End class" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Share your screen" })).toBeTruthy();
    } else {
      expect(screen.getByRole("button", { name: "Leave class" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "End class" })).toBeNull();
    }
  });

  it("shows the server rejection and retains the caller's return URL", async () => {
    mocks.fetch.mockResolvedValue({ ok: false, json: async () => ({ code: "SESSION_CANCELLED", message: "Booking cancelled" }) });
    vi.stubGlobal("fetch", mocks.fetch);
    render(<LiveClassroom classSessionId="cancelled" exitHref="/teacher/sessions" />);
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));
    await waitFor(() => expect(screen.getByText("Booking cancelled")).toBeTruthy());
    expect(screen.getByRole("link", { name: "Back to classes" }).getAttribute("href")).toBe("/teacher/sessions");
    expect(screen.queryByRole("button", { name: "Mute microphone" })).toBeNull();
  });

  it("joins the room when retrying after an initial rejection", async () => {
    mocks.fetch.mockResolvedValueOnce({ ok: false, json: async () => ({ code: "NETWORK", message: "Try later" }) });
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ...grant, role: "TEACHER" }) });
    vi.stubGlobal("fetch", mocks.fetch);
    render(<LiveClassroom classSessionId="retry" exitHref="/classes" />);
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "End class" })).toBeTruthy();
  });

  it("receives chat while closed and retains it when reopened", async () => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ...grant, role: "TEACHER" }) });
    vi.stubGlobal("fetch", mocks.fetch);
    render(<LiveClassroom classSessionId="chat" exitHref="/classes" />);
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));
    const toggle = await screen.findByRole("button", { name: "Toggle chat" });
    const chatReceive = mocks.receivers.get("lm-chat");
    act(() => chatReceive?.({ payload: new TextEncoder().encode(JSON.stringify({ text: "Hello", sender: "Spoofed" })), from: { identity: "student", name: "Student" } }));
    expect(toggle.textContent).toContain("1");
    fireEvent.click(toggle);
    expect(screen.getByText("Hello")).toBeTruthy();
    expect(screen.queryByText(/Spoofed/)).toBeNull();
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(screen.getByText("Hello")).toBeTruthy();
  });

  it("keeps the teacher in the classroom when ending the class fails", async () => {
    mocks.fetch.mockImplementation(async (url: string) => ({ ok: !url.endsWith("/end"), json: async () => ({ ...grant, role: "TEACHER" }) }));
    vi.stubGlobal("fetch", mocks.fetch);
    render(<LiveClassroom classSessionId="end" exitHref="/classes" />);
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));
    fireEvent.click(await screen.findByRole("button", { name: "End class" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it("toggles full-window and browser fullscreen mode cleanly (with fallback when unavailable)", async () => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ...grant, role: "STUDENT" }) });
    vi.stubGlobal("fetch", mocks.fetch);

    render(<LiveClassroom classSessionId="fs-1" exitHref="/classes" />);
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));

    const enterBtn = await screen.findByRole("button", { name: "Enter fullscreen" });
    const container = screen.getByTestId("live-classroom-container");
    expect(container.className).toContain("h-[calc(100dvh-72px)]");
    expect(container.className).not.toContain("fixed inset-0");

    const reqFs = vi.fn().mockRejectedValueOnce(new Error("blocked")).mockResolvedValue(undefined);
    container.requestFullscreen = reqFs;

    // Even when requestFullscreen rejects, full-window CSS layout still expands
    fireEvent.click(enterBtn);
    await waitFor(() => {
      expect(container.className).toContain("fixed inset-0 z-[100]");
      expect(container.className).toContain("w-screen h-dvh");
    });
    expect(reqFs).toHaveBeenCalledTimes(1);

    // TopBar close button also restores normal window size
    fireEvent.click(screen.getByRole("button", { name: "Close fullscreen window" }));
    expect(container.className).not.toContain("fixed inset-0");

    // TopBar open button expands again, and Escape exits
    fireEvent.click(screen.getByRole("button", { name: "Open fullscreen window" }));
    expect(container.className).toContain("fixed inset-0 z-[100]");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(container.className).not.toContain("fixed inset-0");
  });

  it("uses full viewport height when not embedded and toggles Fit/Fill video framing", async () => {
    mocks.tracks = [
      {
        source: "camera",
        participant: { identity: "tutor-1", name: "Tutor", isLocal: false },
        publication: { track: { sid: "track-1" } },
      },
    ];
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ...grant, role: "STUDENT" }) });
    vi.stubGlobal("fetch", mocks.fetch);

    render(<LiveClassroom classSessionId="fs-2" exitHref="/classes" embedded={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));

    const fillBtn = await screen.findByRole("button", { name: "Fill screen with video" });
    const container = screen.getByTestId("live-classroom-container");
    expect(container.className).toContain("h-dvh");
    expect(container.className).not.toContain("h-[calc(100dvh-72px)]");

    const video = document.querySelector("video");
    expect(video?.className).toContain("object-contain");

    fireEvent.click(fillBtn);
    expect(video?.className).toContain("object-cover");
    expect(screen.getByRole("button", { name: "Fit video to frame" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Fit video to frame" }));
    expect(video?.className).toContain("object-contain");
  });

  it("lets teachers open, draw, type, undo, close, and reopen the whiteboard while syncing state", async () => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ...grant, role: "TEACHER" }) });
    vi.stubGlobal("fetch", mocks.fetch);

    render(<LiveClassroom classSessionId="wb-teacher" exitHref="/classes" />);
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));

    const openWbBtn = await screen.findByRole("button", { name: "Open whiteboard" });
    fireEvent.click(openWbBtn);

    expect(screen.getByRole("toolbar", { name: "Whiteboard drawing tools" })).toBeTruthy();
    const canvas = screen.getByTestId("whiteboard-canvas");
    expect(canvas.getAttribute("data-readonly")).toBe("false");

    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width: 1600, height: 900, right: 1600, bottom: 900, x: 0, y: 0, toJSON: () => ({}),
    });

    // Draw a stroke
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 120, button: 0, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 250, clientY: 220, buttons: 1, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 250, clientY: 220, pointerId: 1 });

    // Place text
    fireEvent.click(screen.getByRole("button", { name: "Text" }));
    fireEvent.pointerDown(canvas, { clientX: 300, clientY: 320, button: 0, pointerId: 2 });
    const textInput = await screen.findByLabelText("Whiteboard text input");
    fireEvent.change(textInput, { target: { value: "Hola clase" } });
    fireEvent.keyDown(textInput, { key: "Enter" });

    expect(screen.getByText("Hola clase")).toBeTruthy();
    const sent = decodeWhiteboardMessages();
    expect(sent.some((m) => m.type === "board-status" && m.active === true)).toBe(true);
    expect(sent.some((m) => m.type === "element-upsert")).toBe(true);

    // Undo text and verify redo brings it back
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.queryByText("Hola clase")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(screen.getByText("Hola clase")).toBeTruthy();

    // Respond to student sync-request
    mocks.send.mockClear();
    const wbReceive = mocks.receivers.get("lm-whiteboard");
    act(() => wbReceive?.({
      payload: new TextEncoder().encode(JSON.stringify({ v: 1, type: "sync-request" })),
      from: { identity: "student-1", name: "Student", metadata: JSON.stringify({ role: "STUDENT" }) },
    }));
    expect(decodeWhiteboardMessages().some((m) => m.type === "snapshot" && m.active === true)).toBe(true);

    // Teacher closes and reopens at will without losing notes
    fireEvent.click(screen.getByRole("button", { name: "Close whiteboard panel" }));
    expect(screen.queryByTestId("whiteboard-canvas")).toBeNull();
    expect(decodeWhiteboardMessages().some((m) => m.type === "board-status" && m.active === false)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Open whiteboard" }));
    expect(screen.getByText("Hola clase")).toBeTruthy();
  });

  it("lets students open/close whiteboard at will while staying strictly read-only", async () => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ...grant, role: "STUDENT" }) });
    vi.stubGlobal("fetch", mocks.fetch);

    render(<LiveClassroom classSessionId="wb-student" exitHref="/classes" />);
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));

    await screen.findByRole("button", { name: "Open whiteboard" });
    // Student requests initial sync on connect
    expect(decodeWhiteboardMessages().some((m) => m.type === "sync-request")).toBe(true);

    const wbReceive = mocks.receivers.get("lm-whiteboard");

    // Non-teacher sender attempting to write onto whiteboard is rejected
    act(() => wbReceive?.({
      payload: new TextEncoder().encode(JSON.stringify({
        v: 1,
        type: "element-upsert",
        pageId: "page-1",
        element: { id: "bad-1", kind: "text", color: "#111827", fontSize: 32, x: 100, y: 100, text: "Forged" },
      })),
      from: { identity: "other-student", name: "Intruder", metadata: JSON.stringify({ role: "STUDENT" }) },
    }));

    // Teacher opens board & writes a note
    act(() => wbReceive?.({
      payload: new TextEncoder().encode(JSON.stringify({ v: 1, type: "board-status", active: true })),
      from: { identity: "teacher-1", name: "Tutor", metadata: JSON.stringify({ role: "TEACHER" }) },
    }));

    const canvas = await screen.findByTestId("whiteboard-canvas");
    expect(canvas.getAttribute("data-readonly")).toBe("true");
    expect(screen.queryByRole("toolbar", { name: "Whiteboard drawing tools" })).toBeNull();
    expect(screen.getByText("View only")).toBeTruthy();
    expect(screen.queryByText("Forged")).toBeNull();

    act(() => wbReceive?.({
      payload: new TextEncoder().encode(JSON.stringify({
        v: 1,
        type: "element-upsert",
        pageId: "page-1",
        element: { id: "t-1", kind: "text", color: "#111827", fontSize: 34, x: 200, y: 240, text: "Grammar rule" },
      })),
      from: { identity: "teacher-1", name: "Tutor", metadata: JSON.stringify({ role: "TEACHER" }) },
    }));
    expect(screen.getByText("Grammar rule")).toBeTruthy();

    // Pointer gestures by student do not draw or send mutations
    mocks.send.mockClear();
    fireEvent.pointerDown(canvas, { clientX: 50, clientY: 50, button: 0, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 200, clientY: 200, buttons: 1, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 200, clientY: 200, pointerId: 1 });
    expect(decodeWhiteboardMessages()).toEqual([]);

    // Student can close the whiteboard at will even while teacher is sharing
    fireEvent.click(screen.getByRole("button", { name: "Close whiteboard panel" }));
    expect(screen.queryByTestId("whiteboard-canvas")).toBeNull();

    // Incoming strokes while student closed it stay queued without forcing reopen
    act(() => wbReceive?.({
      payload: new TextEncoder().encode(JSON.stringify({
        v: 1,
        type: "element-upsert",
        pageId: "page-1",
        element: { id: "t-2", kind: "text", color: "#2563eb", fontSize: 34, x: 200, y: 320, text: "Second line" },
      })),
      from: { identity: "teacher-1", name: "Tutor", metadata: JSON.stringify({ role: "TEACHER" }) },
    }));
    expect(screen.queryByTestId("whiteboard-canvas")).toBeNull();

    // Student can reopen whiteboard at will and see all synced notes
    fireEvent.click(screen.getByRole("button", { name: "Open whiteboard" }));
    expect(screen.getByText("Grammar rule")).toBeTruthy();
    expect(screen.getByText("Second line")).toBeTruthy();
  });
});
