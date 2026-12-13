import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RoomBrowser } from "@/components/party/RoomBrowser";
import { isPartyConfigured } from "@/lib/party/client";

export const metadata: Metadata = {
  title: "Watch Together",
  description: "Join a room and watch a film or an episode in step with other people.",
};

// The listing is live by nature, and its contents are fetched in the browser
// anyway; nothing here should be captured at build time.
export const dynamic = "force-dynamic";

export default function TogetherPage() {
  // Without a Supabase project there is no feature, and the navbar hides the
  // tab. Anyone who reaches the URL anyway gets the site's own 404 rather than
  // a page apologising for a configuration they cannot see.
  if (!isPartyConfigured()) notFound();

  return (
    <div className="mx-auto max-w-[1600px] px-4 pb-16 pt-24 sm:px-6 lg:px-10">
      <header className="mb-8">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Watch Together</h1>
        {/* Two kinds of room land in this list now, and only one of them can be
            held in step. A blanket "you will be kept at the same moment as
            everyone else" is the promise a live match cannot keep — see the
            live branch of WatchPartyPanel, which exists to say so — and this
            listing is where somebody decides whether to join. */}
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
          Rooms that are open right now. Join one and you will be kept at the same moment as everyone else — you just press play
          yourself. A room on a live match is the exception: there everyone is simply at live, with chat beside it.
        </p>
      </header>

      <RoomBrowser />
    </div>
  );
}
