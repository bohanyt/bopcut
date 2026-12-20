import { expect, test } from "bun:test";
import { openProjectFile, projectFileUrl, saveProjectFile } from "./project-file";

test("Save as one file writes the latest changes first, and downloads nothing when they could not be written", async () => {
	const steps: string[] = [];
	const download = ({ url, filename }: { url: string; filename: string }) => { steps.push(`download ${url} ${JSON.stringify(filename)}`); };
	expect(await saveProjectFile({ id: "a b", media: true, save: async () => { steps.push("save"); return true; }, download })).toBe(true);
	expect(await saveProjectFile({ id: "p", media: false, save: async () => true, download })).toBe(true);
	expect(await saveProjectFile({ id: "p", media: true, save: async () => false, download })).toBe(false);
	// The server names the file after the project: the link gives no name of its own.
	expect(steps).toEqual(["save", 'download /api/storage/projects/a%20b/file ""', 'download /api/storage/projects/p/file?media=0 ""']);
	expect(projectFileUrl("p", { media: true })).toBe("/api/storage/projects/p/file");
});

test("opening a project file sends it whole and tells the server's reason when it is refused", async () => {
	const sent: { url: string; init?: RequestInit }[] = [];
	const file = new Blob(["tar"]);
	const answer = (response: Response) => (async (url: string, init?: RequestInit) => { sent.push({ url, init }); return response; }) as typeof fetch;
	expect(await openProjectFile(file, answer(Response.json({ id: "p9", name: "Trip", media: false })))).toEqual({ id: "p9", name: "Trip", media: false });
	expect(sent[0].url).toBe("/api/storage/project-file");
	expect(sent[0].init?.method).toBe("POST");
	expect(sent[0].init?.body).toBe(file);
	expect(await openProjectFile(file, answer(Response.json({ id: "p9" })))).toEqual({ id: "p9", name: "p9", media: true });
	const refused = await openProjectFile(file, answer(Response.json({ error: "This is not a bopcut project file." }, { status: 400 }))).catch((error) => error);
	expect(refused.message).toBe("This is not a bopcut project file.");
	const broken = await openProjectFile(file, answer(new Response("<html>", { status: 502 }))).catch((error) => error);
	expect(broken.message).toBe("request failed (502)");
});
