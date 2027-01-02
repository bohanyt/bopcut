// An editor for the checks that bring projects of the editor before this one here (older.js, elsewhere.js).
import { mkdir } from "node:fs/promises";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { OwnFonts } from "../fonts.js";
import { Older } from "../older.js";
import { Outside } from "../outside.js";
import { fakeGoogle } from "./fake-google-fonts.mjs";
import { makeHost, makeRooms, tempRoot } from "./setup.mjs";

const probe = async (path) => (path.endsWith(".wav") ? { kind: "audio", duration: 2 } : { kind: "video", duration: 12, width: 1280, height: 720 });

/** One with no project, on a computer where the older one is not installed, and where nobody looks for it unless `near` does. */
export async function editor(t, { env = {}, program = async () => "", root = null, home = null, near = null } = {}) {
	root ??= `${await tempRoot()}/projects`;
	await mkdir(root, { recursive: true });
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const google = await fakeGoogle();
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, probe }), fonts: new OwnFonts({ root, sites: google.sites, anywhere: true }) });
	agents.older = new Older(agents, { env, home: home ?? (await tempRoot()), program, near });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		google.close();
	});
	return { root, rooms, agents, older: agents.older, google };
}
