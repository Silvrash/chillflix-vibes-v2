/**
 * What this app means by "anime", in one place.
 *
 * TMDB has no anime flag. The nearest thing is the pair of conditions the anime
 * section already puts on every /discover query it makes — the animation genre
 * and an original language from the set below (see `filterStateToParams`) — so
 * that pair is the definition, and everything that has to recognise anime in a
 * list TMDB will not filter for us reads it from here.
 *
 * It lives apart from lib/tmdb/server.ts because both sides need it: the trending
 * row narrows a feed on the server, and the search overlay narrows its results in
 * the browser. Two copies of a rule this small would drift, and the day they did,
 * the Anime chip and the Anime page would disagree about what anime is.
 *
 * The drift that warning describes had already happened: the language half of
 * the rule was written out again in lib/tmdb/images.ts, lib/tmdb/filters.ts,
 * Hero.tsx and WatchView.tsx — five copies of the string "ja" — so widening the
 * set meant finding all five. They all read the constants below now, which is
 * what this module was for in the first place.
 *
 * It is a rule of thumb and not a taxonomy. It takes in animation nobody would
 * call anime, and it still leaves out anime made elsewhere. The point is not
 * that it is right in every case but that it is wrong in the same way
 * everywhere, so the chip never shows something the section would deny.
 */
export const ANIMATION_GENRE = 16;

/**
 * The original languages that count as anime here.
 *
 * Japanese, and Chinese for donghua — which is the same kind of animation, is
 * watched by the same people, and is carried by the same providers this app
 * embeds: AniList files it (as ONA) and megaplay serves it. TMDB holds 2,687
 * animated series in `zh` against 5,520 in `ja`, so leaving it out was dropping
 * a third of the category over where it was drawn rather than what it is.
 *
 * `cn` is deliberately not here. TMDB has exactly two animated series under
 * that code and neither is donghua, so it would admit noise and find nothing.
 */
export const ANIME_LANGUAGES = ["ja", "zh"] as const;

/**
 * The same set spelled for TMDB's `with_original_language`, which ORs on a
 * pipe. Checked against the API rather than assumed, because the parameter is
 * documented as taking a single value: `ja` returns 5,520 animated series,
 * `zh` returns 2,687, and `ja|zh` returns 8,206 — the two sets, not one of them.
 */
export const ANIME_LANGUAGE_PARAM = ANIME_LANGUAGES.join("|");

/** Whether one TMDB `original_language` is in that set. */
export function isAnimeLanguage(language?: string | null): boolean {
  return Boolean(language) && (ANIME_LANGUAGES as readonly string[]).includes(language as string);
}

export function isAnime(item: { genre_ids?: number[]; original_language?: string }): boolean {
  return isAnimeLanguage(item.original_language) && Boolean(item.genre_ids?.includes(ANIMATION_GENRE));
}
