// Android's Back reaches the page only through MainActivity, which asks this before it leaves the page.
declare global {
  interface Window {
    affiliateReportBack?: () => boolean;
  }
}

/** Closes the topmost layer the way Escape does. True when a layer took it, even one that refused to close. */
export function closeTopLayer(): boolean {
  // A modal <dialog> sits above everything and a script's Escape does not reach it: send it what Escape would.
  const dialog = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).pop();
  if (dialog) {
    if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
    return true;
  }
  // Radix layers (dialog, sheet, popover, tooltip) listen for the key themselves and cancel it when they take it.
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(escape);
  // Right after one of two stacked layers closes, the other does not hear the key yet: it is still not the page's turn.
  return escape.defaultPrevented || document.querySelector('[role="dialog"][data-state="open"]') !== null;
}
