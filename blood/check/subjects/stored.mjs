// Files kept on the server: a small copy before the export, and one file that two projects share.
import fs from "node:fs";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";

export const seconds = 90;

const S = 120_000;
const clip = (mediaId) => ({
	id: "c1",
	name: "Colors",
	type: "video",
	mediaId,
	startTime: 0,
	duration: 6 * S,
	sourceDuration: 6 * S,
	trimStart: 0,
	trimEnd: 0,
	params: {},
});
const FILM_PROJECT = (name) =>
	project(name, [scene("s", "Main scene", [], track("m", "Video", "video", [clip("v1")]), [], { isMain: true })]);

function writeBin(steps, id, files) {
	const dir = `${steps.root}/${id}/media`;
	fs.mkdirSync(dir, { recursive: true });
	const bin = files.map((file) => {
		const at = file.path ?? `${dir}/${file.onDisk ?? file.name}`;
		if (file.bytes) fs.writeFileSync(at, file.bytes);
		const bytes = file.bytes ?? (fs.existsSync(at) ? fs.statSync(at).size : undefined);
		return {
			id: file.id,
			name: file.name,
			path: at.replaceAll("\\", "/"),
			kind: file.kind ?? "video",
			copied: true,
			duration: file.duration ?? 6,
			width: file.width ?? 320,
			height: file.height ?? 180,
			audio: 1,
			...(bytes !== undefined && { bytes }),
			...(file.light && { light: file.light }),
		};
	});
	const kept = `${steps.root}/${id}/kept/media.json`;
	fs.mkdirSync(path.dirname(kept), { recursive: true });
	fs.writeFileSync(kept, JSON.stringify({ files: bin }));
}

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	if (!process.env.FILM) throw Error("FILM is not set");
	const film = fs.readFileSync(process.env.FILM);
	const root = `stored-${Date.now().toString(36)}`;
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	const looks = () => tab.locator("#export .looks").textContent();
	const open = async (id) => {
		equal(await tab.evaluate((who) => editor.openShared(who), id), true, "opened");
		await page.settle();
		await page.wait(400);
	};

	await check("export says a file is only a small copy until the full one is here, and a person can stop or go on", async () => {
		const id = `${root}-light`;
		await steps.make(id, JSON.stringify(FILM_PROJECT("Light")));
		writeBin(steps, id, [
			{
				id: "v1",
				name: "colors.mp4",
				onDisk: "colors light.mp4",
				bytes: film,
				light: { height: 180, stopped: true },
			},
		]);
		await open(id);
		await page.press("Export", "#head");
		await page.until(() => document.querySelector("#export .looks button"), "the warning", 15000);
		const warned = await looks();
		if (!/small copy/i.test(warned)) throw Error(`the window says "${warned}"`);
		await page.look("export-light-warning");
		equal(await tab.locator("#export .go").isEnabled(), true, "export is still offered");
		await page.key("Escape");
		const dir = `${steps.root}/${id}/media`;
		fs.writeFileSync(`${dir}/colors.mp4`, film);
		const kept = JSON.parse(fs.readFileSync(`${steps.root}/${id}/kept/media.json`));
		const file = kept.files.find((one) => one.id === "v1");
		file.path = `${dir}/colors.mp4`.replaceAll("\\", "/");
		delete file.light;
		fs.writeFileSync(`${steps.root}/${id}/kept/media.json`, JSON.stringify(kept));
		fs.unlinkSync(`${dir}/colors light.mp4`);
		await open(id);
		await page.press("Export", "#head");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent ?? ""), "the plan", 15000);
		equal(await looks(), "", "what is worth a look after the full file is here");
		await page.look("export-light-gone");
		await page.key("Escape");
		return warned.trim();
	});

	await check("the Storage window merges a file two projects share, and both still play it", async () => {
		// The film, and after it a box that players skip.
		const filler = Buffer.alloc(5e6 - film.length);
		filler.writeUInt32BE(filler.length, 0);
		filler.write("free", 4);
		const large = Buffer.concat([film, filler]);
		const base = JSON.parse(await steps.stored(`${root}-light`));
		for (const name of ["Merge A", "Merge B"]) {
			const at = `${root}-${name.replace(/\s+/g, "").toLowerCase()}`;
			base.metadata.name = name;
			await steps.make(at, JSON.stringify(base));
			const mediaDir = `${steps.root}/${at}/media`;
			fs.mkdirSync(mediaDir, { recursive: true });
			fs.writeFileSync(`${mediaDir}/shared.mp4`, large);
			writeBin(steps, at, [{ id: "v1", name: "shared.mp4", path: `${mediaDir}/shared.mp4`, bytes: null, duration: 6 }]);
		}
		await open(`${root}-mergea`);
		const line = (text) => tab.locator("#storage li", { hasText: text });
		await page.press("Settings", "#head");
		await page.press("Storage", "#menu");
		await line("stored more than once").waitFor({ timeout: 10000 });
		const totalBefore = await tab.textContent("#storage footer .total");
		const beforeMb = Number(/^([\d.]+) MB in all$/.exec(totalBefore)?.[1]);
		await line("stored more than once").locator("button").click();
		await page.until((text) => document.querySelector("#storage footer .line")?.textContent === text, "5 MB freed", 10000, "5 MB freed");
		const totalAfter = await tab.textContent("#storage footer .total");
		const afterMb = Number(/^([\d.]+) MB in all$/.exec(totalAfter)?.[1]);
		if (!(Math.abs(beforeMb - afterMb - 5) < 0.3)) throw Error(`${beforeMb} MB in all, then ${afterMb} MB (${totalBefore} → ${totalAfter})`);
		await page.key("Escape");
		for (const at of [`${root}-mergea`, `${root}-mergeb`]) {
			await open(at);
			const box = await page.clip("Colors");
			await page.click(box.x + box.width / 2, box.y + box.height / 2);
			await tab.keyboard.press("Space");
			await page.until(() => (editor.picture()?.seconds ?? 0) > 0.2, "the picture", 10000);
			await tab.keyboard.press("Space");
			await page.go(0.5);
			await page.wait(600);
			await page.settle();
			const pixel = await page.look("storage-merged-still-plays");
			const stage = await tab.locator("#preview").boundingBox();
			const [red, green, blue] = await pixel(stage.x + stage.width / 2, stage.y + stage.height / 2);
			if (!(red > 150 && green < 90 && blue < 90)) throw Error(`the first two seconds are red, the picture is ${[red, green, blue]}`);
		}
	});

	await page.noErrors();
	await page.close();
}
