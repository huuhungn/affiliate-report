const compact = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/g, "d");

/**
 * Matches the text of a search box. Vietnamese is often typed without its marks, so "noi chien" finds "Nồi chiên"; a
 * query typed with marks still asks for exactly those. For searching only: "Bơ" and "Bò" stay two different names.
 */
export function searchMatcher(query: string): (text: string) => boolean {
  const needle = compact(query);
  if (plain(needle) !== needle) return (text) => compact(text).includes(needle);
  return (text) => plain(compact(text)).includes(needle);
}
