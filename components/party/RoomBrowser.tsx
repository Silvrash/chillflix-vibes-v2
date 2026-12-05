"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Clock, Loader2, Users } from "lucide-react";
import { partyErrorMessage } from "@/lib/party/client";
import { listLiveRooms, roomWatchHref } from "@/lib/party/rooms";
import type { PartyRoom } from "@/lib/party/types";
import { getTMDBImageUrl } from "@/lib/tmdb/images";

/** Rooms come and go, so the listing refreshes itself rather than aging on screen. */
const POLL_MS = 15000;

function episodeLabel(room: PartyRoom): string | null {
  if (room.season == null || room.episode == null) return null;
  return `S${String(room.season).padStart(2, "0")} · E${String(room.episode).padStart(2, "0")}`;
}

function startedAgo(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.round(minutes / 60)}h ago`;
}

/**
 * The rooms that are open right now.
 *
 * Polled rather than subscribed: a listing is read far more often than it
 * changes, and a realtime subscription per visitor to the index page would
 * spend the free plan's connection budget on people who are only browsing. The
 * connections belong to the rooms themselves.
 */
export function RoomBrowser() {
  const [rooms, setRooms] = useState<PartyRoom[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRooms(await listLiveRooms());
      setError(null);
    } catch (cause) {
      // Almost always the table not existing yet — the one setup step this
      // feature needs — but the exact text is what tells that apart from a bad
      // key, so it is shown rather than replaced with a guess.
      setError(partyErrorMessage(cause));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  if (error) {
    return (
      <div className="rounded-2xl border border-amber-500/20 bg-amber-500/10 p-6 text-sm text-amber-200">
        <p className="font-semibold">Watch Together isn&rsquo;t ready yet.</p>
        <p className="mt-2 leading-relaxed text-amber-200/80">
          Run <code className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-xs">supabase/watch-party.sql</code> in your
          Supabase project, then reload this page.
        </p>
        <p className="mt-2 font-mono text-xs text-amber-200/60">{error}</p>
      </div>
    );
  }

  if (rooms === null) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-muted" />
      </div>
    );
  }

  if (!rooms.length) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/5 p-10 text-center">
        <Users className="mx-auto h-8 w-8 text-muted" />
        <h2 className="mt-4 text-lg font-bold">No parties right now</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted">
          Open any film or episode and press <strong className="font-semibold text-white">Watch together</strong> — it will show
          up here for anyone to join.
        </p>
      </div>
    );
  }

  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {rooms.map((room) => {
        const poster = getTMDBImageUrl(room.posterPath, "w342");
        const episode = episodeLabel(room);
        return (
          <li key={room.id}>
            <Link
              href={roomWatchHref(room)}
              className="group block overflow-hidden rounded-xl border border-white/10 bg-white/5 transition-colors hover:border-white/25 hover:bg-white/10"
            >
              <div className="relative aspect-[2/3] bg-black/40">
                {poster ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={poster} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full items-center justify-center p-3 text-center text-xs text-muted">{room.title}</span>
                )}
                <span className="absolute left-2 top-2 flex items-center gap-1 rounded-lg bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-sm">
                  <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                  LIVE
                </span>
              </div>
              <div className="p-2.5">
                <p className="truncate text-sm font-semibold">{room.title}</p>
                <p className="mt-0.5 truncate text-xs text-muted">{episode ?? "Film"}</p>
                <p className="mt-1.5 flex items-center gap-1 text-[11px] text-muted">
                  <Clock className="h-3 w-3 shrink-0" />
                  <span className="truncate">
                    {room.hostName} · {startedAgo(room.createdAt)}
                  </span>
                </p>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
