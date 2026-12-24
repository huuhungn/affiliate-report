import { useSyncExternalStore } from "react";
import { amountsHidden, onAmountsHiddenChange } from "./hide-amounts";

/** Also what makes a page print its amounts again: the page roots call it, and nothing below them is memoised. */
export const useAmountsHidden = () => useSyncExternalStore(onAmountsHiddenChange, amountsHidden, () => false);
