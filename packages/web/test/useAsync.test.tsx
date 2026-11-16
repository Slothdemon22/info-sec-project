// @vitest-environment jsdom
import "./setup";
import { describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useAsync } from "../src/lib/useAsync";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe("useAsync", () => {
  it("starts loading and then provides the data", async () => {
    const d = deferred<string>();
    const { result } = renderHook(() => useAsync(() => d.promise, []));
    expect(result.current).toMatchObject({ loading: true, data: undefined, error: undefined });
    await act(async () => d.resolve("hello"));
    expect(result.current).toMatchObject({ loading: false, data: "hello", error: undefined });
  });

  it("provides the error when loading fails", async () => {
    const boom = new Error("boom");
    const { result } = renderHook(() => useAsync(() => Promise.reject(boom), []));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe(boom);
    expect(result.current.data).toBeUndefined();
  });

  it("reloads on request and keeps showing the old data meanwhile", async () => {
    let n = 0;
    const waits = [deferred<number>(), deferred<number>()];
    const { result } = renderHook(() => useAsync(() => waits[n++]!.promise, []));
    await act(async () => waits[0]!.resolve(1));
    expect(result.current.data).toBe(1);
    act(() => result.current.reload());
    expect(result.current).toMatchObject({ loading: true, data: 1 });
    await act(async () => waits[1]!.resolve(2));
    expect(result.current).toMatchObject({ loading: false, data: 2 });
  });

  it("keeps the old data when a reload fails, and reports the error", async () => {
    let n = 0;
    const { result } = renderHook(() => useAsync(() => (n++ === 0 ? Promise.resolve("old") : Promise.reject(new Error("later"))), []));
    await waitFor(() => expect(result.current.data).toBe("old"));
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.data).toBe("old");
  });

  it("ignores a slow answer that arrives after the inputs changed", async () => {
    const slow = deferred<string>();
    const fast = deferred<string>();
    const { result, rerender } = renderHook(({ id }) => useAsync(() => (id === "a" ? slow.promise : fast.promise), [id]), { initialProps: { id: "a" } });
    rerender({ id: "b" });
    await act(async () => fast.resolve("B"));
    await act(async () => slow.resolve("A (stale)"));
    expect(result.current.data).toBe("B");
  });

  it("ignores an answer that arrives after the screen closed", async () => {
    const d = deferred<string>();
    const { result, unmount } = renderHook(() => useAsync(() => d.promise, []));
    unmount();
    await act(async () => d.resolve("too late"));
    expect(result.current.data).toBeUndefined();
  });
});
