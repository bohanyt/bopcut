import { expect, test } from "bun:test";
import { handleHeldPost } from "./held-route";

const ask = (body: unknown) => new Request("http://localhost/api/agent/held", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const measured = { curve: "h1:20:AAAA", source: "walk", start: 0, seconds: 6, loops: 5.5, frames: 180, most: { turn: 1.2, up: 0.8, roll: 0.3 } };

test("the movement of one of the project's videos is measured and comes back as its curve", async () => {
	const asked: unknown[] = [];
	const measure = async (...given: unknown[]) => { asked.push(given.slice(0, 2)); return measured; };
	const response = await handleHeldPost(ask({ projectId: "p1", mediaId: "m1", start: 2, seconds: 4 }), { filesRoot: "files", measure: measure as never });
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ curve: "h1:20:AAAA", seconds: 6, loops: 5.5, most: { turn: 1.2, up: 0.8, roll: 0.3 } });
	expect(asked).toEqual([[{ projectId: "p1", media: "m1", start: 2, seconds: 4 }, "files"]]);
	// Without a range: the start of the video, as much as is usual.
	await handleHeldPost(ask({ projectId: "p1", mediaId: "m1" }), { filesRoot: "files", measure: measure as never });
	expect(asked[1]).toEqual([{ projectId: "p1", media: "m1" }, "files"]);
});

test("what cannot be measured is said, and nothing is measured for a wrong request", async () => {
	let runs = 0;
	const fails = async () => { runs++; throw new Error("walk is a picture: a picture does not move."); };
	for (const body of [{}, { projectId: "p1" }, { projectId: "../x", mediaId: "m1" }, { projectId: "p1", mediaId: "m1", seconds: 90 }, { projectId: "p1", mediaId: "m1", start: -1 }, "walk"]) {
		const response = await handleHeldPost(ask(body), { filesRoot: "files", measure: fails as never });
		expect([response.status, ((await response.json()) as { error: string }).error.startsWith("Pass projectId and mediaId of a video")]).toEqual([400, true]);
	}
	expect(runs).toBe(0);
	const response = await handleHeldPost(ask({ projectId: "p1", mediaId: "m1" }), { filesRoot: "files", measure: fails as never });
	expect([response.status, await response.json()]).toEqual([400, { error: "walk is a picture: a picture does not move." }]);
});
