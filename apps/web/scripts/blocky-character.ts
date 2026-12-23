// A blocky character (GLB) from a skin picture in the common 64 × 64 box layout (or 64 × 32), with its
// parts as named nodes: they turn at the neck, shoulders and hips, and bend at the elbows, knees and chest.
//
// bun apps/web/scripts/blocky-character.ts --skin skin.png --out character.glb [--slim]
//
// --slim: 3-pixel arms. Import the GLB as a model asset; its parts take `part.<name>.*` keyframes.
import { promises as fs } from "node:fs";
import { parseArgs } from "node:util";
import { buildBlockyCharacter } from "../src/model3d/blocky-character";
import { glbJsonRange, gltfNames } from "../src/model3d/bones";

if (import.meta.main) {
	const { values } = parseArgs({ args: process.argv.slice(2), options: { skin: { type: "string" }, out: { type: "string" }, slim: { type: "boolean" } } });
	if (!values.skin || !values.out) {
		console.error("Use: bun apps/web/scripts/blocky-character.ts --skin skin.png --out character.glb [--slim]");
		process.exit(2);
	}
	try {
		const glb = buildBlockyCharacter(new Uint8Array(await fs.readFile(values.skin)), { slim: values.slim === true });
		await fs.writeFile(values.out, glb);
		const { from, to } = glbJsonRange(glb);
		console.log(JSON.stringify({ out: values.out, bytes: glb.length, parts: gltfNames(glb.subarray(from, to)), slim: values.slim === true }));
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	}
}
