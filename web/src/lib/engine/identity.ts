// One shop or product under one key when some of its lines carry an id and others only a name. Not part of the Python oracle.
import { productNameKey } from "../samples.ts";
import type { Line } from "./report-model.ts";

/**
 * The key of a line's shop or product: its id; without one, the only id any line of the model gives its name, or
 * `name:<name>` when no line gives it one, several ids share the name, or that id is only sold by other shops.
 * null: no id and no name.
 */
export function identity(lines: readonly Line[], idColumn: "product_id" | "shop_id", nameColumn: "product_name" | "shop_name") {
  const keys = new Map<string, string>(); // few names, many lines
  const keyOf = (name: string) => keys.get(name) ?? keys.set(name, productNameKey(name)).get(name)!;
  const byName = new Map<string, string | null>(); // null: shared by several ids
  const shopsOf = new Map<string, Set<string>>();
  for (const line of lines) {
    const id = line[idColumn];
    const name = line[nameColumn];
    if (!id || !name) continue;
    const key = keyOf(name);
    const found = byName.get(key);
    byName.set(key, found === undefined || found === id ? id : null);
    if (!line.shop_name) continue;
    const shops = shopsOf.get(id);
    if (shops) shops.add(keyOf(line.shop_name));
    else shopsOf.set(id, new Set([keyOf(line.shop_name)]));
  }
  return (line: Line): string | null => {
    const id = line[idColumn];
    const name = line[nameColumn];
    if (id || !name) return id || null;
    const key = keyOf(name);
    const found = byName.get(key);
    const shops = found && line.shop_name ? shopsOf.get(found) : undefined;
    return found && (!shops || shops.has(keyOf(line.shop_name!))) ? found : `name:${key}`;
  };
}
