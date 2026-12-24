// Zero-dependency, because format.ts runs under `node --test`; the hook is in use-amounts-hidden.ts.
// Every amount on screen is printed by formatMoney, the chart ticks or the hour grid, and all three ask here. A choice of
// this device, not of the account: the screen being recorded is this one.
const KEY = "tiktok-affiliate-hide-amounts";
export const HIDDEN_AMOUNT = "•••";

let hidden: boolean | null = null;
const listeners = new Set<() => void>();

export function amountsHidden(): boolean {
  if (typeof window === "undefined") return false;
  if (hidden === null) {
    try {
      hidden = window.localStorage.getItem(KEY) === "1";
    } catch {
      hidden = false;
    }
  }
  return hidden;
}

export function setAmountsHidden(value: boolean) {
  hidden = value;
  try {
    if (value) window.localStorage.setItem(KEY, "1");
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage is blocked: the choice holds until the page closes.
  }
  listeners.forEach((listener) => listener());
}

export const onAmountsHiddenChange = (listener: () => void) => {
  // Another open window switched: read the choice again.
  const reread = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return;
    hidden = null;
    listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", reread);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", reread);
  };
};
