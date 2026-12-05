"use client";

import { useState } from "react";
import { Loader2, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { isPartyConfigured, partyErrorMessage } from "@/lib/party/client";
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
 * Public by default, because an empty listing is what kills a feature like this:
 * a room nobody can find is a room nobody joins. Both choices are on screen at
 * once rather than behind a checkbox, so the one that is about to happen is read
 * rather than inferred from a tick — this is the difference between a private
 * evening and a stranger walking in.
 */
const VISIBILITY = [
  { value: true, label: "Public", hint: "Shows up on the Watch Together page" },
  { value: false, label: "Invite only", hint: "Reachable only by the link you share" },
];

/**
 * Opens a room on whatever is currently playing.
 *
 * Sits under the player among the transport controls, so it is drawn as one of
 * them: the same glass panel, the same segmented track, and the site's solid
 * white for the single action. A bare button there reads as something left over
 * — this is a short pitch for a feature most people have not met yet, and it
 * stops being shown the moment a room is open.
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
      setError(partyErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10">
          <Users className="h-3.5 w-3.5" />
        </span>

        {/* One line each, and the pitch is the first thing to go when the row
            runs out of width: by then the heading and the button beside it have
            already said what this does. */}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight">Watch together</p>
          <p className="hidden truncate text-[11px] leading-tight text-muted sm:block">
            Everyone stays in sync, with chat beside the player.
          </p>
        </div>

        <div className="flex w-full items-center gap-1.5 sm:w-auto">
          <div
            role="group"
            aria-label="Who can find this room"
            className="flex items-center gap-0.5 rounded-xl border border-white/10 bg-white/[0.04] p-0.5"
          >
            {VISIBILITY.map((option) => (
              <button
                key={option.label}
                type="button"
                title={option.hint}
                aria-pressed={isPublic === option.value}
                onClick={() => setIsPublic(option.value)}
                className={cn(
                  "whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors",
                  isPublic === option.value ? "bg-white text-black" : "text-muted hover:bg-white/10 hover:text-white",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void start()}
            disabled={busy}
            className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-white px-3 py-1.5 text-[13px] font-semibold text-black transition-colors hover:bg-white/85 disabled:opacity-60 sm:flex-none"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {busy ? "Opening…" : "Start a room"}
          </button>
        </div>
      </div>

      {error && <p className="mt-2 text-[11px] text-amber-300">{error}</p>}
    </div>
  );
}
