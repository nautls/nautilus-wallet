import { KNOWN_RELAYS } from "@/constants/settings";

/** `URL` lower-cases the host and drops a default port, so equal relays compare equal. */
function normalize(url: string): string {
  const trimmed = url.trim();
  try {
    const { protocol, host, pathname, search } = new URL(trimmed);
    return `${protocol}//${host}${pathname.replace(/\/+$/, "")}${search}`;
  } catch {
    return trimmed.replace(/\/+$/, "");
  }
}

export function isListedRelay(url: string, customRelays: string[]): boolean {
  return [...KNOWN_RELAYS, ...customRelays].some((relay) => sameRelay(relay, url));
}

export function sameRelay(a: string, b: string): boolean {
  return normalize(a) === normalize(b);
}

/** Whether `relay` matches a search term, which may be a partial or a full URL. */
export function matchesRelay(relay: string, term: string): boolean {
  const loose = (value: string) => value.trim().toLowerCase().replace(/\/+$/, "");
  return sameRelay(relay, term) || loose(relay).includes(loose(term));
}

export function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}
