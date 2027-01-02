// A project as one file (.bopcut), as the editor before this one saves it: for the checks.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

/** The folder of a project as the bytes of such a file: a tar archive with its list last. `change` may answer another list. */
export async function savedBefore(folder, id, change = (list) => list) {
	const parts = [];
	const files = [];
	const put = (path, body) => {
		const head = Buffer.alloc(512);
		for (const [at, text] of [[0, path], [100, "0000644\0"], [124, `${body.length.toString(8).padStart(11, "0")}\0`], [148, "        "], [156, "0"], [257, "ustar\0" + "00"]]) head.write(text, at);
		head.write(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `, 148);
		parts.push(head, body, Buffer.alloc((512 - (body.length % 512)) % 512));
	};
	for (const one of (await readdir(folder, { recursive: true, withFileTypes: true })).filter((one) => one.isFile())) {
		const path = `${one.parentPath}/${one.name}`.replaceAll("\\", "/");
		const body = await readFile(path);
		const inside = `project${path.slice(folder.length)}`;
		put(inside, body);
		files.push({ path: inside, size: body.length, sha256: createHash("sha256").update(body).digest("hex") });
	}
	put("bopcut-project.json", Buffer.from(JSON.stringify(change({ format: "bopcut-project", version: 1, id, name: "A day", media: true, savedAt: "2026-01-02T03:04:05.000Z", files }))));
	return Buffer.concat([...parts, Buffer.alloc(1024)]);
}
