import { LoggerNames, getLogger } from "livekit-client";

/**
 * When a teacher ends a class the server deletes the room. The student's data
 * channels close before the client has marked itself closed, so livekit-client
 * logs these as errors even though nothing is wrong:
 *
 *   DataChannel error on lossy: User-Initiated Abort
 *   publisher data channel 'RELIABLE' closed unexpectedly
 *
 * The library already suppresses them on a graceful local disconnect but not
 * on a server-side room delete. As `console.error` they show up as "N Issues"
 * in the Next.js dev overlay and look like a failed class. They are kept as
 * warnings so the diagnostic is still there; every other engine error is
 * left exactly as it was.
 */
const ROOM_TEARDOWN_NOISE = [
  /DataChannel error on (lossy|reliable): User-Initiated Abort/,
  /publisher data channel '\w+' closed unexpectedly/,
];

export function isRoomTeardownNoise(message: unknown): boolean {
  return typeof message === "string" && ROOM_TEARDOWN_NOISE.some((re) => re.test(message));
}

let installed = false;

export function quietRoomTeardownLogs(): void {
  if (installed) return;
  installed = true;

  const logger = getLogger(LoggerNames.Engine);
  const originalFactory = logger.methodFactory;
  logger.methodFactory = (methodName, level, loggerName) => {
    const raw = originalFactory(methodName, level, loggerName);
    if (methodName !== "error") return raw;
    return (...args: unknown[]) => {
      if (isRoomTeardownNoise(args[0])) {
        console.warn(...args);
        return;
      }
      raw(...args);
    };
  };
  // loglevel only rebuilds its methods when the level is set.
  logger.setLevel(logger.getLevel());
}
