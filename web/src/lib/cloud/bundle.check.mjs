// `pnpm test:bundle` after `pnpm build`: the same checks as bundle.test.mjs, but a missing web/out fails instead of skipping.
process.env.REQUIRE_BUNDLE = "1";
await import("./bundle.test.mjs");
