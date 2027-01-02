// The server is away for a moment, as while it is updated or after it fell over, and the person looks at a place of the film
// whose files nobody had asked for yet. Once it is back all of it is there, without loading the page again.
import { equal } from "../lib/checks.mjs";
import { clip, project, scene, track } from "../lib/project.mjs";
import { png } from "../space/made-up.mjs";

export const seconds = 90;

const RED = png(Array.from({ length: 90 }, () => Array.from({ length: 160 }, () => [220, 30, 30])));

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `away-${Date.now().toString(36)}`;
	const photo = { id: "p", name: "red", type: "image", mediaId: "red", startTime: 5 * 120_000, duration: 3 * 120_000, trimStart: 0, trimEnd: 0, params: {} };
	const words = clip("w", "Words", { type: "text" }, 5000, 3000, { trimStart: 0, trimEnd: 0, params: { content: "Away", fontFamily: "Montserrat", fontWeight: "bold", fontSize: 12, color: "#ffffff" } });
	const solid = clip("d", "Solid", { type: "text" }, 9000, 3000, { trimStart: 0, trimEnd: 0, params: { content: "Away", fontFamily: "Montserrat", fontWeight: "bold", fontSize: 12, color: "#ffffff", "text3d.enabled": true, "text3d.depth": 40 } });
	await steps.make(id, JSON.stringify(project("Away", [scene("s", "Main scene", [track("t2", "Text", "text", [words, solid])], track("t1", "Video", "video", [photo]), [], { isMain: true })])));
	steps.fill(id, [{ id: "red", name: "red.png", kind: "image", width: 160, height: 90, bytes: RED }]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	let isAway = true;
	// The files of the editor itself and those of the project.
	for (const what of [/\/fonts\/montserrat-700-latin\.woff2/, /\/space\/draw\.js/, new RegExp(`/media/${id}/red`)]) await tab.route(what, (route) => (isAway ? route.abort() : route.continue()));
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	const notes = () => tab.evaluate(() => editor.picture()?.notes?.map(({ name }) => name).sort().join(" ") ?? "");

	await check("a photo, letters and letters in 3D that could not be fetched while the server was away are there once it is back", async () => {
		await steps.stop();
		await page.go(6);
		await page.until(() => editor.picture()?.notes?.length >= 2, "both to be missed", 15000);
		equal(await notes(), "Montserrat red", "what is missing meanwhile");
		await page.look("away");
		await page.go(10);
		await page.until(() => editor.picture()?.notes?.some(({ name }) => name === "3D text"), "the letters in 3D to be missed", 15000);
		await steps.start();
		isAway = false;
		await page.until(() => editor.seat().online, "the server to be heard again", 15000);
		const pixel = await page.stillAt(6, "back");
		const [r, g] = await pixel(20, 90);
		if (!(r > 170 && g < 90)) throw Error(`the photo is ${r}, ${g}`);
		await page.until(() => !editor.picture().notes.length, "nothing to be missed", 8000);
		const letters = await page.stillAt(10, "back-3d");
		let bright = 0;
		for (let x = 120; x < 200; x += 2) for (let y = 80; y < 96; y += 4) if ((await letters(x, y)).every((part) => part > 120)) bright++;
		if (!bright) throw Error("no letters in 3D are seen");
		equal(await notes(), "", "what is said to be missing with the letters in 3D");
		equal(await tab.evaluate(() => [...document.fonts].some(({ family, status }) => /Montserrat/.test(family) && status === "loaded")), true, "whether the font came");
	});
	await page.close();
}
