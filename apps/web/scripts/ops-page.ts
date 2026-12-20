// Writes docs/agent/ops.md from the guide's cards and jobs (apps/web/src/agent/guide).
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { opsPage } from "../src/agent/guide/page";

writeFileSync(fileURLToPath(new URL("../../../docs/agent/ops.md", import.meta.url)), opsPage());
