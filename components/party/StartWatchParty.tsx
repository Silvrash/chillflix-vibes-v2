"use client";

import { useState } from "react";
import { Loader2, Users } from "lucide-react";
import { isPartyConfigured } from "@/lib/party/client";
import { rememberHosting } from "@/lib/party/hosting";
import { newRoomId, openRoom } from "@/lib/party/rooms";
import type { PartyMedia } from "@/lib/party/types";
import { usePartyIdentity } from "@/lib/party/identity";

export interface StartWatchPartyProps {
  media: PartyMedia;
  /** Called with the new room's id once it exists, to put `?party=` on the URL. */
  onStarted: (roomId: string) => void;
}

/**
 * Opens a room on whatever is currently playing.
 *
 * Public by default, because an empty listing is the thing that kills a feature
 * like this: a room nobody can find is a room nobody joins. The toggle is right
 * there for anyone who only wants to send a link to one person.
 */
export function StartWatchParty({ media, onStarted }: StartWatchPartyProps) {
  const { name } = usePartyIdentity();
  const [busy, setBusy] = useState(false);
  const [isPublic, setIsPublic] = useState(true);
  const [error, setError] = useState<string | null>(null);

  if (!isPartyConfigured()) return null;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = newRoomId();
      await openRoom({ id, hostName: name || "Someone", isPublic, media });
      // Remembered before the URL changes: the page re-reads this to decide
      // that this tab is the host, and losing the race would seat the host in
      // their own room as a guest.
      rememberHosting(id);
      onStarted(id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the room.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/10 px-4 py-2.5 text-sm font-semibold backdrop-blur-xl transition-colors hover:bg-white/20 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
        Watch together
      </button>

      <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
        <input
          type="checkbox"
          checked={isPublic}
          onChange={(event) => setIsPublic(event.target.checked)}
          className="h-3.5 w-3.5 accent-white"
        />
        List it on Watch Together
      </label>

      {error && <p className="w-full text-xs text-amber-300">{error}</p>}
    </div>
  );
}
