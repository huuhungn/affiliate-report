// A report that reads every imported line, kept until the model changes: pages ask again on each visit.
const kept = new WeakMap<object, Map<string, unknown>>();

/** `key` is everything besides the model the answer depends on, today's date included. */
export function perModel<T>(model: object, key: readonly unknown[], compute: () => T): T {
  let known = kept.get(model);
  if (!known) kept.set(model, (known = new Map()));
  const asked = JSON.stringify(key);
  if (known.has(asked)) return known.get(asked) as T;
  const value = compute();
  known.set(asked, value);
  // As many as the useApi cache holds: analytics answers are heavy and a model can live all day.
  if (known.size > 30) known.delete(known.keys().next().value!);
  return value;
}
