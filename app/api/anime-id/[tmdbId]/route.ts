import { NextRequest, NextResponse } from "next/server";
import { RUN_FORMATS, findByNativeTitle, getAnimeChain, getMainEntry } from "@/lib/streaming/anime-chain";
import { ANIMATION_GENRE, isAnimeLanguage } from "@/lib/tmdb/anime";
import { MediaType } from "@/lib/tmdb/queries";
import { getDetails } from "@/lib/tmdb/server";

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

const NOT_KEPT = { "Cache-Control": "no-store" };

/** Only the fields this route reads; `getDetails` is generic over its result. */
interface DetailsForTitle {
  original_name?: string;
  original_title?: string;
  original_language?: string;
  genres?: { id: number }[];
}

/**
 * The AniList ids for a show ani.zip has never heard of, found by its own native
 * title — see `findByNativeTitle` for why that field and no other.
 *
 * The anime test is repeated here rather than trusted from the caller because
 * this route is public and a search per unrecognised id would be somebody else's
 * bandwidth. It is the same test the anime section uses, read from the same
 * module, so a show that reaches the search is one this app already calls anime.
 *
 * `mediaType` is required, which is why the bare `/api/anime-id/<id>` form never
 * gets here: TMDB numbers movies and series separately, so without it there is no
 * way to know which namespace to ask for the title — and asking the wrong one
 * returns a different show's title, which an exact match would then resolve
 * confidently to the wrong anime. That is the one failure this is built to avoid,
 * so the absent case declines instead of guessing.
 */
async function resolveByTitle(tmdbId: number, mediaType: "movie" | "tv") {
  const details = await getDetails<DetailsForTitle>(mediaType === "tv" ? MediaType.tv : MediaType.movie, tmdbId);
  const isAnime =
    isAnimeLanguage(details.original_language) && Boolean(details.genres?.some((genre) => genre.id === ANIMATION_GENRE));
  if (!isAnime) return null;

  const native = (mediaType === "tv" ? details.original_name : details.original_title) ?? "";
  return native ? await findByNativeTitle(native) : null;
}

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

  // Each lookup may fail on its own and the rest still answer, but an answer put
  // together around a failure must not be kept: this response is cached for a
  // week, and one rate-limited minute would cost a show its players for all of it.
  let settled = true;
  const attempt = async <T>(work: Promise<T>): Promise<T | null> => {
    try {
      return await work;
    } catch {
      settled = false;
      return null;
    }
  };

  try {
    // Keyed on the id alone, which is all ani.zip accepts — one upstream
    // resource, safe to share between callers now that each response is
    // validated against the media type the caller asked about.
    const res = await fetch(`https://api.ani.zip/mappings?themoviedb_id=${tmdbId}`, {
      next: { revalidate: WEEK },
    });

    // A 404 is no longer the end of the road — it is the ordinary answer for a
    // donghua, and `resolveByTitle` below is the whole point of reading on.
    if (!res.ok && res.status !== 404) settled = false;
    const data = res.ok ? await res.json() : null;
    const mappings = data?.mappings ?? {};
    const matched = !mediaType || belongsToMediaType(mappings.type, mediaType);

    // What ani.zip says, which is usually the run and occasionally a short
    // filed beside it. A format that is not a numbered run cannot be the thing
    // a numbered episode lives in, so it is treated as suspect and `getMainEntry`
    // is asked for the run it belongs to; MOVIE is suspect only when the caller
    // said they were asking about a series, because an anime film maps to MOVIE
    // quite correctly. When nothing unambiguous comes back, ani.zip's answer
    // stands — no worse than before, and never silently swapped for a guess.
    const mappedType = String(mappings.type ?? "").toUpperCase();
    const suspect = mappedType !== "" && !RUN_FORMATS.has(mappedType) && (mappedType !== "MOVIE" || mediaType === "tv");
    // A mapping for the other namespace counts as no mapping rather than as a
    // refusal, so the title search still gets its turn. It can only answer with
    // an exact match, so it is a better last word here than silence.
    const mapped = matched ? (mappings.anilist_id ?? null) : null;
    const rescued = mapped && suspect ? ((await attempt(getMainEntry(mapped))) ?? mapped) : mapped;

    // Only when ani.zip gave nothing usable: one AniList search, for the shows
    // its index does not cover.
    const found = rescued || !mediaType ? null : await attempt(resolveByTitle(tmdbId, mediaType));
    const anilistId = rescued ?? found?.anilistId ?? null;
    if (!anilistId) return NextResponse.json(NO_MAPPING, settled ? undefined : { headers: NOT_KEPT });

    // The whole run, so the caller can turn a TMDB episode into the AniList
    // entry that actually holds it. Sent with the ids rather than resolved here
    // because it is per-show and the position is per-episode: one request then
    // covers every episode of the show instead of one per Next click.
    const { chain, complete } = await getAnimeChain(anilistId);

    return NextResponse.json(
      {
        anilistId,
        // The root entry's own MAL id in preference to ani.zip's, because the two
        // part company exactly when the rescue above fires: `mal_id` would still
        // name the short. Where nothing was rescued they agree, so this is the
        // same number by a more reliable route. The search's own `idMal` sits
        // between them for the shows ani.zip holds no row for at all.
        malId: chain[0]?.malId ?? found?.malId ?? (matched ? (mappings.mal_id ?? null) : null),
        chain,
        // Where the id came from, because it changes which player to lead with:
        // see `getAnimeServers`. Additive, like `chain` — a build that predates
        // it reads the same two ids it always did.
        source: found ? "anilist-title" : "anizip",
      },
      {
        headers: settled && complete ? { "Cache-Control": `public, s-maxage=${WEEK}, stale-while-revalidate=86400` } : NOT_KEPT,
      },
    );
  } catch {
    return NextResponse.json(NO_MAPPING, { headers: NOT_KEPT });
  }
}
