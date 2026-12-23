import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FixtureWatchView } from "@/components/sports/FixtureWatchView";
import { getFixture, isSportsConfigured } from "@/lib/sports/client";
import { teamLabel } from "@/lib/sports/fixtures";
import type { Fixture } from "@/lib/sports/types";
import { pageMetadata } from "@/lib/seo";

/**
 * One match.
 *
 * `[competition]` is in the path for readability and is not used to find the
 * fixture — football-data ids are globally unique, so the code is decoration
 * that makes the URL say what it is. It is deliberately not validated against
 * the fixture's own competition: a cup tie that gets re-filed under a different
 * stage would 404 a link somebody shared, which is a worse outcome than a URL
 * whose middle segment is a little out of date.
 */
export const dynamic = "force-dynamic";

function parseFixtureId(raw: string): number | null {
  const id = Number.parseInt(raw, 10);
  return Number.isNaN(id) || id <= 0 ? null : id;
}

export async function generateMetadata({ params }: { params: { competition: string; fixture: string } }): Promise<Metadata> {
  if (!isSportsConfigured()) return {};

  const id = parseFixtureId(params.fixture);
  if (id === null) notFound();

  let fixture: Fixture | null;
  try {
    fixture = await getFixture(id);
  } catch {
    // A rate limit or an outage upstream is not an answer about this match, so
    // nothing is claimed: no canonical, no card. The body below throws on the
    // same failure and the request ends as a 5xx, which a crawler reads as "ask
    // again later" rather than as a page. Shaped after the same rule in
    // /watch and /media — see `tmdbErrorStatus` in lib/seo.ts.
    return {};
  }
  // Outside the try: `notFound()` works by throwing, and the catch would eat it.
  if (!fixture) notFound();

  const title = `${teamLabel(fixture.homeTeam)} v ${teamLabel(fixture.awayTeam)}`;
  return pageMetadata({
    title,
    description: `${title} — ${fixture.competition.name}. Live score and kick-off time.`,
    path: `/sports/${encodeURIComponent(params.competition)}/${id}`,
  });
}

export default async function FixturePage({ params }: { params: { competition: string; fixture: string } }) {
  if (!isSportsConfigured()) notFound();

  const id = parseFixtureId(params.fixture);
  if (id === null) notFound();

  const fixture = await getFixture(id);
  if (!fixture) notFound();

  return <FixtureWatchView fixture={fixture} />;
}
