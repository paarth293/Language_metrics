"use client";

import { memo } from "react";
import { VideoTrack, useTracks, type TrackReferenceOrPlaceholder } from "@livekit/components-react";
import { Track } from "livekit-client";
import { Eye, EyeOff, Loader2, Minimize2, Scan } from "lucide-react";

// Memoised: the shell re-renders on every whiteboard pointer move.
export const Stage = memo(function Stage({
  otherPartyName,
  videoFit = "contain",
  compact = false,
  collapsed = false,
  onToggleCollapsed,
  onToggleVideoFit,
  onToggleFullscreen,
}: {
  otherPartyName: string;
  videoFit?: "contain" | "cover";
  compact?: boolean;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onToggleVideoFit?: () => void;
  onToggleFullscreen?: () => void;
}) {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false }
  );

  const screenShare = tracks.find((t) => t.source === Track.Source.ScreenShare);
  const remoteCameras = tracks.filter(
    (t) => t.source === Track.Source.Camera && !t.participant.isLocal
  );
  const localCamera = tracks.find(
    (t) => t.source === Track.Source.Camera && t.participant.isLocal
  );

  // Screen share takes the stage when present — in a language class it is
  // almost always the material being taught from.
  const main = screenShare ?? remoteCameras[0];
  const hasMainVideo = Boolean(main?.publication?.track);

  if (compact && collapsed) {
    return (
      <div className="flex items-center justify-center p-1.5 bg-[#0f0c29] border-t lg:border-t-0 lg:border-l border-white/10 shrink-0">
        {onToggleCollapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="Show class video"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors"
          >
            <Eye className="w-3.5 h-3.5" />
            <span className="lg:hidden">Show video</span>
          </button>
        )}
      </div>
    );
  }

  // One element tree for both layouts. Opening the whiteboard only changes
  // class names here; if it swapped trees, React would unmount the remote
  // <video>, adaptive stream would pause the subscription, and the picture
  // would freeze until a new keyframe arrived, out of step with the audio.
  return (
    <div
      aria-label={compact ? "Class participants video" : undefined}
      role={compact ? "complementary" : undefined}
      className={
        compact
          ? "relative flex lg:flex-col gap-2 p-2 h-28 sm:h-32 lg:h-auto lg:w-64 xl:w-72 border-t lg:border-t-0 lg:border-l border-white/10 bg-[#0f0c29] shrink-0"
          : "flex-1 relative bg-[#0f0c29] min-w-0 min-h-0"
      }
      onDoubleClick={compact ? undefined : onToggleFullscreen}
    >
      <div
        className={
          compact
            ? "flex-1 min-w-0 min-h-0 rounded-xl overflow-hidden border border-white/10 bg-black/40"
            : "absolute inset-0"
        }
      >
        {main ? (
          <Tile key={main.participant.identity + main.source} trackRef={main} className="w-full h-full" fit={compact ? "contain" : videoFit} />
        ) : compact ? (
          <div className="w-full h-full grid place-items-center px-3 text-center">
            <p className="text-[11px] text-white/55">Waiting for {otherPartyName}…</p>
          </div>
        ) : (
          <div className="w-full h-full grid place-items-center">
            <div className="text-center text-white/50 px-6">
              <Loader2 className="w-8 h-8 mx-auto mb-3 animate-spin opacity-70" />
              <p className="text-sm">Waiting for {otherPartyName} to join…</p>
              <p className="text-xs mt-1 text-white/30">
                You are not being charged until they arrive.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Self view. Mirrored, because an unmirrored self view is disorienting. */}
      <div
        className={
          compact
            ? "w-28 sm:w-36 lg:w-full lg:h-36 rounded-xl overflow-hidden border border-white/10 bg-surface-inset relative shrink-0"
            : "absolute bottom-4 right-4 z-10 w-32 h-24 sm:w-48 sm:h-36 rounded-xl overflow-hidden border border-white/10 bg-surface-inset shadow-lg"
        }
      >
        {localCamera && localCamera.publication ? (
          <VideoTrack trackRef={localCamera} className="absolute inset-0 w-full h-full object-contain -scale-x-100" />
        ) : (
          <div className="w-full h-full grid place-items-center">
            <span className="text-[11px] text-white/50">Camera off</span>
          </div>
        )}
        {compact && (
          <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/50 text-[10px] text-white/90">
            You
          </span>
        )}
      </div>

      {compact && onToggleCollapsed && (
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label="Hide class video"
          title="Minimize video strip"
          className="absolute top-3 right-3 z-20 p-1 rounded-md bg-black/60 hover:bg-black/80 text-white/85 transition-colors"
        >
          <EyeOff className="w-3.5 h-3.5" />
        </button>
      )}

      {!compact && hasMainVideo && onToggleVideoFit && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleVideoFit();
          }}
          aria-label={videoFit === "cover" ? "Fit video to frame" : "Fill screen with video"}
          aria-pressed={videoFit === "cover"}
          className="absolute top-4 left-4 z-10 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/50 hover:bg-black/70 text-xs font-medium text-white/90 transition-colors"
        >
          {videoFit === "cover" ? <Minimize2 className="w-3.5 h-3.5" /> : <Scan className="w-3.5 h-3.5" />}
          <span>{videoFit === "cover" ? "Fit frame" : "Fill frame"}</span>
        </button>
      )}

      {/* Remaining remote cameras, when a screen share is on stage. */}
      {!compact && screenShare && remoteCameras.length > 0 && (
        <div className="absolute top-4 right-4 z-10 flex flex-col gap-2">
          {remoteCameras.map((t) => (
            <Tile
              key={t.participant.identity + t.source}
              trackRef={t}
              className="w-40 h-28 rounded-xl overflow-hidden border border-white/10 shadow-lg"
            />
          ))}
        </div>
      )}
    </div>
  );
});

// Preserve the entire camera/share frame by default, or fill the stage when toggled.
function Tile({
  trackRef,
  className,
  fit = "contain",
}: {
  trackRef: TrackReferenceOrPlaceholder;
  className?: string;
  fit?: "contain" | "cover";
}) {
  const hasVideo = Boolean(trackRef.publication?.track);
  return (
    <div className={`relative bg-black/40 ${className ?? ""}`}>
      {hasVideo ? (
        <VideoTrack
          trackRef={trackRef as import("@livekit/components-react").TrackReference}
          className={`absolute inset-0 w-full h-full ${fit === "cover" ? "object-cover" : "object-contain"}`}
        />
      ) : (
        <div className="w-full h-full grid place-items-center">
          <span className="text-sm text-white/50">
            {trackRef.participant.name || trackRef.participant.identity}
          </span>
        </div>
      )}
      <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/50 text-[11px] text-white/90">
        {trackRef.participant.name || trackRef.participant.identity}
      </span>
    </div>
  );
}
