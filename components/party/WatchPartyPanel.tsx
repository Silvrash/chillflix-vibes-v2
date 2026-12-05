"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Clock, Copy, Link2, LogOut, RefreshCw, Send, Users } from "lucide-react";
import type { SyncState, WatchParty } from "@/lib/party/useWatchParty";
import { cn } from "@/lib/utils";

export interface WatchPartyPanelProps {
  roomId: string;
  party: WatchParty;
  isHost: boolean;
  /** Whether the current provider can be steered — decides whether sync is promised. */
  canSteer: boolean;
  /** Whether it can at least be reloaded at the host's position, which the button does. */
  canJump: boolean;
  /**
   * The name of the player in *this* title's lineup that can be kept in step,
   * or null when none of them can. Passed in rather than assumed: the anime
   * lineup's Main Player answers seek and the film one's does not, so a warning
   * that names "the Main Player" is right half the time and actively
   * misleading the other half.
   */
  syncableServer: string | null;
  /** Move to `syncableServer`, landing at this second if it can be asked to. */
  onSwitchToSyncable: (at: number | null) => void;
  onLeave: () => void;
}

/**
 * What a sync state means, said to the viewer rather than to the developer.
 *
 * "waiting-for-play" is the one that earns its place. No provider lets this
 * page start playback in a cross-origin frame, so there is a real moment where
 * everything is connected and nothing is happening, and the only cure is to
 * tell the person to press play. Left unexplained it reads as the feature being
 * broken.
 */
const STATE_COPY: Record<SyncState, { label: string; tone: "good" | "wait" | "warn" }> = {
  connecting: { label: "Connecting…", tone: "wait" },
  "waiting-for-play": { label: "Press play to join in", tone: "wait" },
  synced: { label: "In sync", tone: "good" },
  "catching-up": { label: "Catching up…", tone: "wait" },
  unsteerable: { label: "This player can't auto-sync", tone: "warn" },
  "host-silent": { label: "Host's player isn't sharing a position", tone: "warn" },
  host: { label: "You're hosting", tone: "good" },
};

/** Seconds to the clock a player's own scrubber shows, so the two can be compared. */
function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const sec = whole % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/**
 * Seconds are the right unit for a drift of a few, and the wrong one the moment
 * a viewer is minutes out: "364s behind" has to be divided before it means
 * anything, and it is sitting next to a timestamp written the other way.
 */
function formatDrift(drift: number): string {
  const abs = Math.abs(drift);
  const where = drift > 0 ? "ahead" : "behind";
  if (abs < 1) return `${abs.toFixed(1)}s ${where}`;
  if (abs < 60) return `${Math.round(abs)}s ${where}`;
  return `${formatClock(abs)} ${where}`;
}

export function WatchPartyPanel({
  roomId,
  party,
  isHost,
  canSteer,
  canJump,
  syncableServer,
  onSwitchToSyncable,
  onLeave,
}: WatchPartyPanelProps) {
  // Neither kind of move: not a message, not a reload. All this viewer can do
  // on this source is scrub by eye — or leave it, which is the offer below.
  const stuck = !canSteer && !canJump;
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState("");
  const [editingName, setEditingName] = useState(false);
  const log = useRef<HTMLDivElement>(null);

  const status = STATE_COPY[party.state];
  const watching = party.members.filter((m) => m.playing).length;

  // Pinned to the newest line, the way a chat is expected to behave.
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [party.messages]);

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* Clipboard refused (no permission, or an insecure origin). The code is
         on screen beside the button, so there is still a way to share it. */
    }
  };

  return (
    <aside className="flex flex-col gap-4 rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur-xl">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Users className="h-4 w-4 shrink-0" />
            Watch Together
          </h2>
          <p className="mt-1 font-mono text-xs tracking-widest text-muted">{roomId}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={copyInvite}
            aria-label="Copy the invite link"
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/10 px-2.5 py-1.5 text-xs font-semibold transition-colors hover:bg-white/20"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Invite"}
          </button>
          <button
            type="button"
            onClick={onLeave}
            aria-label="Leave the watch party"
            className="rounded-xl border border-white/10 bg-white/10 p-1.5 text-muted transition-colors hover:bg-white/20 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      <div
        className={cn(
          "flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-semibold",
          status.tone === "good" && "bg-emerald-500/15 text-emerald-300",
          status.tone === "wait" && "bg-white/10 text-muted",
          status.tone === "warn" && "bg-amber-500/15 text-amber-300",
        )}
      >
        <span>{status.label}</span>
        {party.drift !== null && Math.abs(party.drift) >= 1 && <span className="tabular-nums">{formatDrift(party.drift)}</span>}
      </div>

      {/* A shortcut for what the sync loop does anyway — but only where the
          loop can do it. On a player that ignores seek this button used to be
          offered, enabled, and silently do nothing; the viewer's only clue was
          that nothing happened. There the honest control is the host's own
          timestamp, which is what they need to scrub to by hand. */}
      {/* The way out of a dead end, in one press. Offered to the host too:
          a host on a source nobody can follow is the reason a room sits at
          nothing, and "switch player" is as much their fix as a guest's. */}
      {stuck && syncableServer && (
        <button
          type="button"
          onClick={() => onSwitchToSyncable(isHost ? null : party.hostPosition)}
          className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-semibold transition-colors hover:bg-white/20"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {isHost ? `Switch to ${syncableServer}` : `Switch to ${syncableServer} and catch up`}
        </button>
      )}

      {!isHost && (canSteer || canJump) && (
        <button
          type="button"
          onClick={party.resync}
          disabled={party.drift === null}
          className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-semibold transition-colors hover:bg-white/20 disabled:opacity-40"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {canSteer ? "Sync me to the host" : "Reload me at the host's time"}
        </button>
      )}

      {/* One block, not three. The badge above already says this player cannot
          be stepped and how far out this viewer is; repeating it in a paragraph
          of its own left the same sentence on screen twice over a number that
          is the only part anyone acts on. What is left is the timestamp and the
          one line saying what to do with it. */}
      {!isHost && !canSteer && party.hostPosition !== null && (
        <div className="rounded-xl border border-white/10 bg-white/10 px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-semibold">
              <Clock className="h-3.5 w-3.5" />
              Host is at
            </span>
            <span className="text-xs font-semibold tabular-nums">{formatClock(party.hostPosition)}</span>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-muted">
            {canJump
              ? "The button above reloads the player here. It can't be nudged while running, so it won't hold the line on its own."
              : syncableServer
                ? "This source can't be moved at all. Switch above to be put at the host's time, or scrub here by eye."
                : "Scrub to match — no player for this title can be moved from this page."}
          </p>
        </div>
      )}

      {/* The host's own problem, and the only one they can fix: nobody can
          follow a player that has never said where it is. Shown to them alone,
          because there is nothing a guest could do about it. */}
      {isHost && !party.reporting && (
        <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200/90">
          This player hasn&rsquo;t reported a position yet, so there is nothing for the room to follow. Press play — and if the
          badge stays like this, switch source: not every provider tells the page where it is.
        </p>
      )}

      {party.state === "host-silent" && (
        <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200/90">
          The host&rsquo;s player isn&rsquo;t telling the room where it is, so there is no position to follow. Only they can fix
          it, by switching source — worth saying so in the chat.
        </p>
      )}

      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
          Watching · {watching}/{party.members.length}
        </h3>
        <ul className="flex flex-wrap gap-1.5">
          {party.members.map((member) => (
            <li
              key={member.id}
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs",
                member.id === party.me.id ? "bg-white text-black" : "bg-white/10 text-white",
              )}
            >
              {/* Playing or not is the thing worth seeing at a glance here: in a
                  room where nobody's playback can be started for them, it is the
                  difference between "they are with us" and "their tab is open". */}
              <span
                aria-hidden="true"
                className={cn("h-1.5 w-1.5 rounded-full", member.playing ? "bg-emerald-400" : "bg-white/30")}
              />
              <span className="max-w-[9rem] truncate">{member.name}</span>
              {member.isHost && <span className="opacity-60">host</span>}
            </li>
          ))}
          {!party.members.length && <li className="text-xs text-muted">Nobody here yet.</li>}
        </ul>
      </section>

      <section className="flex min-h-0 flex-1 flex-col">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Chat</h3>
          {editingName ? (
            <input
              autoFocus
              defaultValue={party.me.name}
              maxLength={24}
              onBlur={(event) => {
                party.rename(event.target.value);
                setEditingName(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") setEditingName(false);
              }}
              className="w-28 rounded-lg border border-white/20 bg-black/40 px-2 py-0.5 text-xs outline-none"
              aria-label="Your name in this party"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingName(true)}
              className="text-xs text-muted underline-offset-2 hover:underline"
            >
              {party.me.name}
            </button>
          )}
        </div>

        <div ref={log} className="h-44 space-y-1.5 overflow-y-auto rounded-xl bg-black/30 p-2.5 text-xs lg:h-56">
          {party.messages.map((message) => (
            <p key={message.id} className="leading-snug">
              <span className="font-semibold text-white/90">{message.name}</span>{" "}
              <span className="text-white/70">{message.body}</span>
            </p>
          ))}
          {!party.messages.length && <p className="text-muted">Say something…</p>}
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            party.say(draft);
            setDraft("");
          }}
          className="mt-2 flex items-center gap-1.5"
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={300}
            placeholder="Message the room"
            aria-label="Message the room"
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs outline-none placeholder:text-muted focus:border-white/30"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send"
            className="rounded-xl border border-white/10 bg-white/10 p-2 transition-colors hover:bg-white/20 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
      </section>

      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted">
        <Link2 className="mt-0.5 h-3 w-3 shrink-0" />
        Anyone with this link can join. Everyone presses play themselves — the room keeps you at the same moment, it cannot start
        your player for you.
      </p>
    </aside>
  );
}
