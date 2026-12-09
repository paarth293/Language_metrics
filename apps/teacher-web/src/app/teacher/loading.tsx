import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";

// Shown while a teacher route streams in. Same footprint as a typical page
// (title block, stat row, two-thirds / one-third panels) with the app's 12px
// panel radius, so the hand-off to real content does not shift.
export default function TeacherLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <div>
        <Skeleton className="h-8 w-56" />
        <Skeleton className="mt-3 h-5 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <SkeletonCard key={i} className="h-[112px] sm:h-[132px]" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <SkeletonCard className="h-[320px] lg:col-span-2" />
        <SkeletonCard className="h-[320px]" />
      </div>
    </div>
  );
}
