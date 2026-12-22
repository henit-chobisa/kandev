import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeLocalStorageMock } from "../../local-storage-mock.test-helpers";
import { useSwimlaneCollapse } from "./use-swimlane-collapse";
import { useSwimlaneOrder } from "./use-swimlane-order";

const localStorageMock = makeLocalStorageMock();
vi.stubGlobal("localStorage", localStorageMock);
Object.defineProperty(window, "localStorage", { value: localStorageMock, configurable: true });

const lanes = (...ids: string[]) => ids.map((id) => ({ id, name: id }));
const ids = (workflows: { id: string }[]) => workflows.map((workflow) => workflow.id);

describe("Home board lane state survives leaving and coming back", () => {
  beforeEach(() => {
    localStorageMock.clear();
    sessionStorage.clear();
  });

  it("keeps a collapsed lane collapsed after a remount, per workspace", () => {
    const first = renderHook(() => useSwimlaneCollapse("ws-1"));
    act(() => first.result.current.toggleCollapse("dev-loop"));
    first.unmount();
    sessionStorage.clear(); // an app restart or a new tab drops session storage
    expect(
      renderHook(() => useSwimlaneCollapse("ws-1")).result.current.isCollapsed("dev-loop"),
    ).toBe(true);
    expect(
      renderHook(() => useSwimlaneCollapse("ws-2")).result.current.isCollapsed("dev-loop"),
    ).toBe(false);
  });

  it("keeps a moved lane in place after a remount and puts a new workflow at the end", () => {
    const first = renderHook(() => useSwimlaneOrder("ws-1", lanes("a", "b", "c")));
    act(() => first.result.current.saveOrder(["c", "a", "b"]));
    first.unmount();
    const again = renderHook(() => useSwimlaneOrder("ws-1", lanes("a", "b", "c")));
    expect(ids(again.result.current.orderedWorkflows)).toEqual(["c", "a", "b"]);
    const added = renderHook(() => useSwimlaneOrder("ws-1", lanes("new", "a", "b", "c")));
    expect(ids(added.result.current.orderedWorkflows)).toEqual(["c", "a", "b", "new"]);
    const removed = renderHook(() => useSwimlaneOrder("ws-1", lanes("a", "c")));
    expect(ids(removed.result.current.orderedWorkflows)).toEqual(["c", "a"]);
  });
});
