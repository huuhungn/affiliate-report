"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * A view choice kept in the address as ?key=value, so Back finds it again. The first value is the default. A filter
 * change builds a new address without the key; the choice stays and is written back.
 */
export function useQueryState<T extends string>(key: string, values: readonly T[]) {
  const params = useSearchParams();
  const asked = params.get(key);
  const known = values.find((item) => item === asked);
  const [value, setValue] = useState<T>(known ?? values[0]);
  const [seen, setSeen] = useState(asked);
  if (asked !== seen) {
    setSeen(asked);
    if (known) setValue(known);
  }
  const chosen = useRef(false);
  const page = useRef("");
  useEffect(() => {
    const url = new URL(window.location.href);
    page.current ||= url.pathname;
    // Not on the way to another page, and an untouched default adds nothing to the address.
    if (url.pathname !== page.current || url.searchParams.get(key) === value) return;
    if (!url.searchParams.has(key) && value === values[0] && !chosen.current) return;
    url.searchParams.set(key, value);
    // With Next's own state the router is left alone: a null state is a navigation to it, which drops one still on its
    // way. So it never hears of this key, and `params` is here to write it again when a navigation leaves it out.
    window.history.replaceState(window.history.state, "", url);
  }, [params, asked, key, value, values]);
  const choose = (next: T) => {
    chosen.current = true;
    setValue(next);
  };
  return [value, choose] as const;
}
