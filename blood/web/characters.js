// The free characters (characters/README.md): the file of one is unpacked and brought into the project when it is added
// for the first time. After that the project has it.
import { media } from "./media.js";
import { takeIn } from "./projects.js";
import { shapeOf } from "./shape.js";
import { say } from "./words.js";

async function unpacked(key) {
	const response = await fetch(new URL(`./characters/${key}.glb.gz`, import.meta.url));
	if (!response.ok) throw Error(say("This character can't be loaded.", "Karakter ini tidak bisa dimuat."));
	return new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

/** The file of the project that has these bytes. */
async function sameFile(key, bytes) {
	for (const { what, url, info } of media.all()) {
		if (what !== "model" || !info.name.startsWith(key)) continue;
		const there = await fetch(url).then((response) => response.arrayBuffer()).catch(() => null);
		if (there?.byteLength === bytes.length && new Uint8Array(there).every((byte, i) => byte === bytes[i])) return media.get(info.id);
	}
	return null;
}

/** `{ media, file }` for `"character_file"` of a message (model/README.md), or null when another project was opened meanwhile. */
export async function bringCharacter(key) {
	const bytes = await unpacked(key);
	const file = (await sameFile(key, bytes)) ?? (await takeIn(new File([bytes], `${key}.glb`, { type: "model/gltf-binary" })));
	return file && { media: file.info.id, file: await shapeOf(file.url) };
}
