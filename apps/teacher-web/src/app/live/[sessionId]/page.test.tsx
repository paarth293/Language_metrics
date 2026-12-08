import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ viewer: vi.fn() }));

vi.mock("@/components/live/LiveClassroom", () => ({ default: () => null }));
vi.mock("@/lib/server-viewer", () => ({ getServerViewer: mocks.viewer }));

import LivePage from "./page";

const exitHrefFor = async () => {
  const element = await LivePage({ params: Promise.resolve({ sessionId: "s-1" }) });
  return (element.props as { exitHref: string }).exitHref;
};

beforeEach(() => vi.clearAllMocks());

describe("shared /live/[sessionId] page", () => {
  it("returns a student to their classes when they leave", async () => {
    mocks.viewer.mockResolvedValue({ userId: "u", role: "STUDENT" });
    expect(await exitHrefFor()).toBe("/student/classes");
  });

  it("returns a teacher to their sessions when they leave", async () => {
    mocks.viewer.mockResolvedValue({ userId: "u", role: "TEACHER" });
    expect(await exitHrefFor()).toBe("/teacher/sessions");
  });

  it("keeps the teacher destination when no viewer can be read, as before", async () => {
    mocks.viewer.mockResolvedValue(null);
    expect(await exitHrefFor()).toBe("/teacher/sessions");
  });
});
