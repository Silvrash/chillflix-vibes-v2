/**
 * What this app means by "anime", in one place.
 *
 * TMDB has no anime flag. The nearest thing is the pair of conditions the anime
 * section already puts on every /discover query it makes — the animation genre
 * and a Japanese original language (see `filterStateToParams`) — so that pair is
 * the definition, and everything that has to recognise anime in a list TMDB will
 * not filter for us reads it from here.
 *
 * It lives apart from lib/tmdb/server.ts because both sides need it: the trending
 * row narrows a feed on the server, and the search overlay narrows its results in
 * the browser. Two copies of a rule this small would drift, and the day they did,
 * the Anime chip and the Anime page would disagree about what anime is.
 *
 * It is a rule of thumb and not a taxonomy. It takes in Japanese animation that
 * nobody would call anime, and it leaves out anime made outside Japan. The point
 * is not that it is right in every case but that it is wrong in the same way
 * everywhere, so the chip never shows something the section would deny.
 */
export const ANIMATION_GENRE = 16;

export function isAnime(item: { genre_ids?: number[]; original_language?: string }): boolean {
  return item.original_language === "ja" && Boolean(item.genre_ids?.includes(ANIMATION_GENRE));
}
