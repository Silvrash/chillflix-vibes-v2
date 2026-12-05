"use client";

import { useEffect, useState } from "react";

const ID_KEY = "cfv:party:id";
const NAME_KEY = "cfv:party:name";

const ADJECTIVES = ["Quiet", "Late", "Lucky", "Spare", "Odd", "Calm", "Bright", "Small"];
const NOUNS = ["Panda", "Comet", "Robin", "Fox", "Ferry", "Lantern", "Otter", "Signal"];

function randomName(): string {
  const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
  return `${pick(ADJECTIVES)} ${pick(NOUNS)}`;
}

/**
 * Who you are in a party, with no account behind it.
 *
 * The site has no users of its own, and a watch party is a link you share, so
 * identity here is a name you can change and an id that only distinguishes one
 * tab's person from another's. Both live in localStorage so that a reload puts
 * the same person back in the room rather than a second ghost beside the first
 * — which is the bug you get from generating this per mount.
 *
 * Read in an effect, not during render: the server has no localStorage, and
 * reading it while rendering gives markup that disagrees with the client's.
 */
export function usePartyIdentity() {
  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState<string>("");

  useEffect(() => {
    try {
      let storedId = window.localStorage.getItem(ID_KEY);
      if (!storedId) {
        storedId = crypto.randomUUID();
        window.localStorage.setItem(ID_KEY, storedId);
      }
      let storedName = window.localStorage.getItem(NAME_KEY);
      if (!storedName) {
        storedName = randomName();
        window.localStorage.setItem(NAME_KEY, storedName);
      }
      setId(storedId);
      setName(storedName);
    } catch {
      // Private mode, or storage disabled. A party still works; the person just
      // arrives as somebody new each time.
      setId(crypto.randomUUID());
      setName(randomName());
    }
  }, []);

  const rename = (next: string) => {
    const trimmed = next.trim().slice(0, 24);
    if (!trimmed) return;
    setName(trimmed);
    try {
      window.localStorage.setItem(NAME_KEY, trimmed);
    } catch {
      /* nothing to do: the name just will not survive a reload */
    }
  };

  return { id, name, rename };
}
