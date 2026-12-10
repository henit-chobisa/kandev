const SEPARATOR = ": ";

/**
 * The leading "Group: " every title shares, separator included, or "" when
 * they do not all share one. Two cards named "Space runs: Run API" and
 * "Space runs: throwaway UI" share "Space runs: ".
 */
export function sharedTitlePrefix(titles: readonly string[]): string {
  if (titles.length < 2) return "";
  const first = titles[0] ?? "";
  const cut = first.indexOf(SEPARATOR);
  if (cut <= 0) return "";
  const prefix = first.slice(0, cut + SEPARATOR.length);
  return titles.every((title) => title.startsWith(prefix) && title.length > prefix.length)
    ? prefix
    : "";
}

/** The title without the shared prefix; the full title when it has none. */
export function dropTitlePrefix(title: string, prefix: string): string {
  return prefix && title.startsWith(prefix) ? title.slice(prefix.length) : title;
}
