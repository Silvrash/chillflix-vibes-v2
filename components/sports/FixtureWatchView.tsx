"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, MonitorPlay, Radio } from "lucide-react";
import { StartWatchParty } from "@/components/party/StartWatchParty";
import { WatchPartyPanel } from "@/components/party/WatchPartyPanel";
import { ScheduleRefresh } from "./ScheduleRefresh";
import { useWatchParty } from "@/lib/party/useWatchParty";
import { usePlayerLink } from "@/lib/party/player-link";
import { isPartyConfigured } from "@/lib/party/client";
import { isHosting } from "@/lib/party/hosting";
import type { PartyFixture } from "@/lib/party/types";
import { sportsEmbedUrl } from "@/lib/sports/embed";
import { fixtureClock, fixturePhase, teamLabel } from "@/lib/sports/fixtures";
import type { Fixture } from "@/lib/sports/types";
import { cn } from "@/lib/utils";

/**
 * Watching one match.
 *
 * Deliberately not WatchView. That component is nine hundred lines of season
 * and episode state, server lineups, stored provider preferences and the
 * next-episode machinery, none of which a match has: there is one stream, it
 * cannot be seeked, there is nothing after it and no provider to choose
 * between. Reusing it would have meant threading a third media kind through
 * every one of those branches to switch them all off.
 *
 * The player slot is the part that is intentionally missing. See
 * lib/sports/embed.ts — the deployment's owner supplies the URL template, and
 * until they do this page says so plainly rather than mounting a frame that
 * loads nothing.
 */

/** The id handed to `usePlayerLink`. In neither capability set, which is the truth. */
const SPORTS_PLAYER_ID = "sports-embed";

export interface FixtureWatchViewProps {
  fixture: Fixture;
}

export function FixtureWatchView({ fixture }: FixtureWatchViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);

  const embedUrl = useMemo(() => sportsEmbedUrl(fixture), [fixture]);
  const phase = fixturePhase(fixture.status);

  /* ---- the party -------------------------------------------------------- */

  const partyFromUrl = searchParams.get("party");
  const [partyId, setPartyId] = useState<string | null>(partyFromUrl);
  // Whoever opened the room is the host, remembered in storage rather than
  // inferred from the URL — both of them arrive at the same address. Read in an
  // effect because that store is localStorage, which the server does not have:
  // reading it during render gives markup the client then disagrees with.
  const [isHost, setIsHost] = useState(false);
  useEffect(() => {
    setIsHost(partyId ? isHosting(partyId) : false);
  }, [partyId]);

  const subject: PartyFixture = useMemo(
    () => ({
      kind: "match",
      fixtureId: fixture.id,
      competitionCode: fixture.competition.code,
      title: `${teamLabel(fixture.homeTeam)} v ${teamLabel(fixture.awayTeam)}`,
      posterPath: null,
    }),
    [fixture],
  );

  // No reload-at-a-position callback is passed: there is no position to reload
  // at, and handing one over would make `canJump` true for a stream that cannot
  // be moved to a second that does not exist in it.
  const playerLink = usePlayerLink(frame, SPORTS_PLAYER_ID);

  const party = useWatchParty({
    roomId: partyId,
    isHost,
    media: subject,
    player: playerLink,
    live: true,
  });

  const path = `/sports/${encodeURIComponent(fixture.competition.code || "football")}/${fixture.id}`;

  // The id has to reach the URL: the panel's invite copies the address, and a
  // reload reads the room back out of it.
  const joinParty = useCallback(
    (roomId: string) => {
      setPartyId(roomId);
      router.replace(`${path}?party=${encodeURIComponent(roomId)}`, { scroll: false });
    },
    [router, path],
  );

  const leaveParty = useCallback(() => {
    setPartyId(null);
    // The id lives in the URL, so leaving has to take it out — otherwise a
    // reload walks straight back into the room that was just left.
    router.replace(path);
  }, [router, path]);

  /* ---- render ----------------------------------------------------------- */

  const partyPanel =
    partyId && isPartyConfigured() ? (
      <WatchPartyPanel
        roomId={partyId}
        party={party}
        isHost={isHost}
        // All three are false or null by nature on a live feed. Passed
        // explicitly rather than left to a default so that the panel's live
        // branch is reading facts about this player, not an absence.
        canSteer={false}
        canJump={false}
        syncableServer={null}
        onSwitchToSyncable={() => {}}
        onLeave={leaveParty}
        live
      />
    ) : null;

  return (
    <div className="mx-auto max-w-[1600px] px-4 pb-16 pt-20 sm:px-6 lg:px-10">
      {/* The clock and the live badge come from the server render. Nothing about
          a match that is over changes any more. */}
      {(phase === "live" || phase === "upcoming") && <ScheduleRefresh />}

      <Link
        href="/sports"
        className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition-colors hover:text-white"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Football
      </Link>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <div className="overflow-hidden rounded-2xl bg-black ring-1 ring-white/10">
            {embedUrl ? (
              <iframe
                ref={setFrame}
                src={embedUrl}
                title={subject.title}
                allowFullScreen
                // Matches the player used for films and series: the embed needs
                // fullscreen and its own autoplay policy, and nothing more.
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                className="aspect-video w-full border-0"
              />
            ) : (
              <EmptyPlayerSlot />
            )}
          </div>

          <header className="mt-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="text-lg font-extrabold tracking-tight sm:text-xl">{subject.title}</h1>
              {phase === "live" && (
                <span className="flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-px text-[11px] font-bold uppercase tracking-wide text-emerald-300">
                  <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                  {fixtureClock(fixture)}
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] text-muted">
              {fixture.competition.name}
              {fixture.matchday !== null && ` · Matchday ${fixture.matchday}`}
            </p>
          </header>

          {!partyId && isPartyConfigured() && (
            <div className="mt-2">
              <StartWatchParty media={subject} onStarted={joinParty} live />
            </div>
          )}
        </div>

        <aside className="min-w-0">{partyPanel}</aside>
      </div>
    </div>
  );
}

/**
 * What stands where the video would be when no template is configured.
 *
 * Says what is missing and what to do about it, and names the variable, because
 * the person who sees this is the person who deploys the site — a viewer never
 * reaches it, since the navbar and the schedule are gated on the API token and a
 * deployment that has one is a deployment someone has configured.
 *
 * It does not suggest a provider, and that is not an omission. This repo wires
 * in the embeds it uses for films and series; for live football it takes the URL
 * from whoever runs the deployment and goes no further.
 */
function EmptyPlayerSlot() {
  return (
    <div className={cn("flex aspect-video w-full flex-col items-center justify-center gap-2 px-6 text-center", "bg-surface")}>
      <MonitorPlay className="h-7 w-7 text-muted" />
      <p className="text-sm font-semibold">No player configured</p>
      <p className="max-w-md text-[13px] leading-relaxed text-muted">
        The schedule, scores and the watch party all work — this deployment just has no video source for football yet. Set{" "}
        <code className="rounded bg-white/10 px-1 py-0.5 text-[11px] text-white/80">NEXT_PUBLIC_SPORTS_EMBED_TEMPLATE</code> to an
        embed URL containing <code className="rounded bg-white/10 px-1 py-0.5 text-[11px] text-white/80">{"{fixture}"}</code> and
        this frame will use it.
      </p>
      <p className="flex items-center gap-1.5 text-[11px] text-muted">
        <Radio className="h-3 w-3" />
        Fixture {`{fixture}`} resolves to this match&rsquo;s id.
      </p>
    </div>
  );
}
