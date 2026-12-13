import { NextRequest, NextResponse } from "next/server";
import { RUN_FORMATS, getAnimeChain, getMainEntry } from "@/lib/streaming/anime-chain";

/**
 * Resolve a TMDB id to its AniList / MyAnimeList id via ani.zip.
 *
 * vidnest's anime player is keyed by AniList id (not TMDB), so anime needs this
 * mapping. The data is effectively static, so it is cached hard.
 *
 * TMDB numbers movies and series in separate namespaces that overlap heavily
 * below ~250k — movie 1429 is "25th Hour", series 1429 is "Attack on Titan" —
 * and ani.zip's lookup takes only `themoviedb_id`, so it answers both with the
 * one mapping it holds. `?type=movie|tv` tells us which namespace the caller
 * meant, so the answer can be checked against ani.zip's own type and withheld
 * when it belongs to the other one. It also splits the CDN entry, which is keyed
 * by the full URL, query string included.
 *
 * The parameter is optional on purpose: sideloaded Android TV and macOS builds
 * request the bare `/api/anime-id/<id>` and cannot be updated remotely, so that
 * form keeps its existing unvalidated behaviour.
 *
 * `chain` is additive, for the same reason: it lists the AniList entries that
 * make up the run, in order, so a caller can map a TMDB episode onto the entry
 * that holds it. Builds that predate it ignore a field they do not read, and
 * `anilistId` and `malId` still mean exactly what they meant.
 */
const WEEK = 60 * 60 * 24 * 7;

const NO_MAPPING = { anilistId: null, malId: null, chain: [] };

/**
 * ani.zip reports the AniList format, of which only "MOVIE" is reached through
 * a TMDB *movie* id; every episodic format (TV, TV_SHORT, ONA, OVA, SPECIAL)
 * is reached through a TMDB *tv* id — a Netflix ONA is still a series there.
 * A missing or unrecognised format is accepted rather than rejected: a hole in
 * ani.zip's data should cost nobody their anime player, and the fallback for a
 * rejected mapping (the TMDB-keyed lineup) is also what a wrong one would
 * replace, so guessing wrong here is only ever a downgrade, never a mismatch.
 */
function belongsToMediaType(mappingType: unknown, mediaType: "movie" | "tv") {
  if (typeof mappingType !== "string" || mappingType === "") return true;
  return (mappingType.toUpperCase() === "MOVIE") === (mediaType === "movie");
}

export async function GET(request: NextRequest, { params }: { params: { tmdbId: string } }) {
  const tmdbId = parseInt(params.tmdbId, 10);
  if (Number.isNaN(tmdbId)) {
    return NextResponse.json(NO_MAPPING, { status: 400 });
  }

  const requestedType = request.nextUrl.searchParams.get("type");
  const mediaType = requestedType === "movie" || requestedType === "tv" ? requestedType : null;

  try {
    // Keyed on the id alone, which is all ani.zip accepts — one upstream
    // resource, safe to share between callers now that each response is
    // validated against the media type the caller asked about.
    const res = await fetch(`https://api.ani.zip/mappings?themoviedb_id=${tmdbId}`, {
      next: { revalidate: WEEK },
    });
    if (!res.ok) return NextResponse.json(NO_MAPPING);

    const data = await res.json();
    const mappings = data?.mappings ?? {};
    const matched = !mediaType || belongsToMediaType(mappings.type, mediaType);
    if (!matched) return NextResponse.json(NO_MAPPING);

    // What ani.zip says, which is usually the run and occasionally a short
    // filed beside it. A format that is not a numbered run cannot be the thing
    // a numbered episode lives in, so it is treated as suspect and `getMainEntry`
    // is asked for the run it belongs to; MOVIE is suspect only when the caller
    // said they were asking about a series, because an anime film maps to MOVIE
    // quite correctly. When nothing unambiguous comes back, ani.zip's answer
    // stands — no worse than before, and never silently swapped for a guess.
    const mappedType = String(mappings.type ?? "").toUpperCase();
    const suspect = mappedType !== "" && !RUN_FORMATS.has(mappedType) && (mappedType !== "MOVIE" || mediaType === "tv");
    const mapped = mappings.anilist_id ?? null;
    const anilistId = mapped && suspect ? ((await getMainEntry(mapped)) ?? mapped) : mapped;

    // The whole run, so the caller can turn a TMDB episode into the AniList
    // entry that actually holds it. Sent with the ids rather than resolved here
    // because it is per-show and the position is per-episode: one request then
    // covers every episode of the show instead of one per Next click.
    const chain = anilistId ? await getAnimeChain(anilistId) : [];

    return NextResponse.json(
      // The root entry's own MAL id in preference to ani.zip's, because the two
      // part company exactly when the rescue above fires: `mal_id` would still
      // name the short. Where nothing was rescued they agree, so this is the
      // same number by a more reliable route.
      { anilistId, malId: chain[0]?.malId ?? mappings.mal_id ?? null, chain },
      { headers: { "Cache-Control": `public, s-maxage=${WEEK}, stale-while-revalidate=86400` } },
    );
  } catch {
    return NextResponse.json(NO_MAPPING);
  }
}
