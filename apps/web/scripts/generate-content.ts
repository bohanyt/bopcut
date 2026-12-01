// Generates the content-collections modules (the changelog) without a Next build, so the typecheck can
// run on its own: `bun scripts/generate-content.ts` in apps/web. A build or `next dev` also makes them.
import path from "node:path";
import { createBuilder } from "@content-collections/core";

const builder = await createBuilder(path.resolve(import.meta.dir, "..", "content-collections.ts"));
await builder.build();
