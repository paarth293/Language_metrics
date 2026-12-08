import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LoggerNames, getLogger } from "livekit-client";
import { isRoomTeardownNoise, quietRoomTeardownLogs } from "./quiet-livekit-logs";

describe("room teardown log noise", () => {
  it.each([
    "DataChannel error on lossy: User-Initiated Abort, reason=",
    "DataChannel error on reliable: User-Initiated Abort, reason=",
    "publisher data channel 'LOSSY' closed unexpectedly",
    "publisher data channel 'RELIABLE' closed unexpectedly",
    "publisher data channel 'DATA_TRACK_LOSSY' closed unexpectedly",
    "[room=class-1] DataChannel error on lossy: User-Initiated Abort",
  ])("recognises %s", (message) => {
    expect(isRoomTeardownNoise(message)).toBe(true);
  });

  it.each([
    "could not establish pc connection",
    "DataChannel error on reliable: Transport channel closed",
    "WS closed unexpectedly with code 1006",
    undefined,
    42,
  ])("does not swallow %s", (message) => {
    expect(isRoomTeardownNoise(message)).toBe(false);
  });
});

describe("quietRoomTeardownLogs", () => {
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

  beforeAll(() => {
    // loglevel binds console methods when the level is set, so the spies must
    // exist before the filter is installed.
    quietRoomTeardownLogs();
  });
  afterAll(() => {
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("downgrades the teardown messages to warnings", () => {
    const log = getLogger(LoggerNames.Engine);
    log.error("publisher data channel 'RELIABLE' closed unexpectedly");
    expect(warnSpy).toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("still reports every other engine error as an error", () => {
    const log = getLogger(LoggerNames.Engine);
    log.error("could not establish pc connection");
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});
