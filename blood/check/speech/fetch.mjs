// Fetches speech models the way the server does (blood/server/models.js): from their page at the commit written
// there, each file kept only when its SHA-256 is right.
//
//   node fetch.mjs TO NAME…        writes TO/NAME/<file>
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Models } from "../../server/models.js";

const [to, ...wanted] = process.argv.slice(2);
await mkdir(to, { recursive: true });
const models = new Models({ root: to });
await Promise.all(
	wanted.map(async (id) => {
		const began = Date.now();
		await models.fetch(id);
		await models.whole(id);
		const { ready, files, bytes } = await models.state(id);
		if (!ready) throw Error(`${id} did not come whole`);
		for (const name of files) {
			const path = join(to, id, name);
			await mkdir(dirname(path), { recursive: true });
			await copyFile((await models.file(id, name)).path, path);
		}
		console.log(`${id}: ${files.length} files, ${bytes} bytes, every sum right, ${Math.round((Date.now() - began) / 1000)} s`);
	}),
);
