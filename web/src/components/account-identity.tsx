import { Badge } from "@/components/ui-system";
import type { AccountDirectory } from "@/lib/account-directory";
import styles from "./account-identity.module.css";

/** `markArchived`: where samples are listed, since an archived account's samples still count and may have to be returned. */
export function AccountIdentity({ directory, code, className = "", markArchived = false }: { directory: AccountDirectory; code: string | null | undefined; className?: string; markArchived?: boolean }) {
  const identity = directory.get(code);
  return (
    <span className={`account-identity${className ? ` ${className}` : ""}`} title={identity.accessibleName}>
      <span className="account-identity-name">{identity.primary}</span>{" "}
      {/* Without a display name the code is already the name. */}
      {identity.secondary && identity.displayName !== identity.code ? <span className="account-identity-code">{identity.secondary}</span> : null}
      {markArchived && identity.archived ? <Badge className={styles.archived}>Đã lưu trữ</Badge> : null}
    </span>
  );
}
