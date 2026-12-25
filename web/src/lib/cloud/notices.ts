// What the user must see about the cloud store: a rejected offline write, a batch that needs re-import, an exhausted quota.
// A tiny external store so the shell can render it with useSyncExternalStore and no page has to know about it.
export interface CloudNotice {
  id: string;
  tone: "warning" | "danger";
  text: string;
  /** Runs when the user dismisses the notice (a rejected sample leaves the outbox then). */
  onDismiss?: () => void;
  /** An extra button (for example "sign out and discard"); the notice stays until it is dismissed or `run` removes it. */
  action?: { label: string; run: () => void | Promise<void> };
}

let notices: readonly CloudNotice[] = [];
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());

export const getNotices = () => notices;

export function subscribeNotices(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Adding the same id again replaces it, so a retried reconcile does not stack copies. */
export function addNotice(notice: CloudNotice) {
  notices = [...notices.filter((item) => item.id !== notice.id), notice];
  emit();
}

/** The session ended: every notice is about the user who left. */
export function clearNotices() {
  notices = [];
  emit();
}

export function removeNotice(id: string) {
  if (!notices.some((item) => item.id === id)) return;
  notices = notices.filter((item) => item.id !== id);
  emit();
}
