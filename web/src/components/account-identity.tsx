import type { AccountDirectory } from "@/lib/account-directory";

export function AccountIdentity({ directory, code, className = "" }: { directory: AccountDirectory; code: string | null | undefined; className?: string }) {
  const identity = directory.get(code);
  return (
    <span className={`account-identity${className ? ` ${className}` : ""}`} title={identity.accessibleName}>
      <span className="account-identity-name">{identity.primary}</span>{" "}
      {/* Without a display name the code is already the name. */}
      {identity.secondary && identity.displayName !== identity.code ? <span className="account-identity-code">{identity.secondary}</span> : null}
    </span>
  );
}
