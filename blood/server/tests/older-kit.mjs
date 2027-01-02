// Data folders of the editor before this one, made up for the checks that bring its projects here (takeover.js, older.js).
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";

/** One project as the other editor keeps it, out of the ones that were recorded in it, in the new folder `data`. */
export async function presentIn(data, change = () => {}, id = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0") {
	const { first: project, files } = JSON.parse(await readFile(new URL("../../check/against/samples/rules.json", import.meta.url), "utf8"));
	project.metadata = { duration: 0, createdAt: "2026-01-02T03:04:05.000Z", updatedAt: "2026-01-02T03:04:05.000Z", ...project.metadata, id, name: 'A day: "one"' };
	change(project, files);
	await mkdir(`${data}/projects/${id}/media/_metadata`, { recursive: true });
	await writeFile(`${data}/projects/${id}/project.json`, JSON.stringify(project));
	for (const file of Object.values(files)) {
		await writeFile(`${data}/projects/${id}/media/${file}.mp4`, "film");
		const about = { id: file, fileName: "film.mp4", diskFile: `${file}.mp4`, name: "My film: part 1.mp4", type: "video", size: 4, width: 1280, height: 720, duration: 12, fps: 30, hasAudio: true, words: [{ text: "Good evening", start: 0.5, end: 0.9, approximate: true }, { text: " ", start: 1, end: 2 }] };
		await writeFile(`${data}/projects/${id}/media/_metadata/${file}.json`, JSON.stringify(about));
	}
	await mkdir(`${data}/projects/${id}/versions`);
	await writeFile(`${data}/projects/${id}/versions/index.json`, '{"versions":[{"id":"1"},{"id":"2"}]}');
	return { data, id, project, file: Object.values(files)[0] };
}

/** Every file below `folder` with what is in it and its time. With `all` the folders too: what was made there and taken away again shows in their times. */
export async function everything(folder, all = false) {
	const out = {};
	if (all) out[folder] = (await stat(folder)).mtimeMs;
	for (const one of await readdir(folder, { recursive: true, withFileTypes: true })) {
		const path = `${one.parentPath}/${one.name}`.replaceAll("\\", "/");
		if (one.isFile()) out[path] = [await readFile(path, "latin1"), (await stat(path)).mtimeMs];
		else if (all) out[path] = (await stat(path)).mtimeMs;
	}
	return out;
}
