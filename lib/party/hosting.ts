"use client";

/**
 * Which rooms this browser is hosting.
 *
 * There are no accounts, so "am I the host?" cannot be answered by asking the
 * server — the row's `host_name` is a display name anyone could be using. It is
 * answered locally instead: the tab that created the room remembers it, and a
 * reload or a shared link that lands anyone else in the same room puts them in
 * as a guest, which is the correct default for the one question we cannot
 * verify.
 *
 * The consequence worth knowing: clear your storage mid-party and you come back
 * as a guest of your own room. The alternative is an auth system, and for a
 * feature whose whole premise is "send a friend a link" that is the wrong
 * trade.
 */
const KEY = "cfv:party:hosting";

function read(): string[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function rememberHosting(roomId: string): void {
  try {
    // Capped: this is a hobby browser's whole history of hosted rooms, and the
    // ids are only useful while the room is live.
    window.localStorage.setItem(KEY, JSON.stringify([roomId, ...read().filter((id) => id !== roomId)].slice(0, 20)));
  } catch {
    /* storage disabled — the host simply becomes a guest on reload */
  }
}

export function isHosting(roomId: string): boolean {
  return read().includes(roomId);
}
