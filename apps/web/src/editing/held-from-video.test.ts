import { expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import { heldFromVideo } from "./held-from-video";

const editorWith = (projectId: string | null) => {
	const updates: unknown[] = [];
	const editor = { project: { getActiveOrNull: () => (projectId ? { metadata: { id: projectId } } : null) }, timeline: { updateElements: (update: unknown) => { updates.push(update); } } } as unknown as EditorCore;
	return { editor, updates };
};
const clip = { trackId: "t1", elementId: "cam" };

test("the movement of a video in Media goes to the clip as one change: the kind and its curve", async () => {
	const { editor, updates } = editorWith("p1"), sent: unknown[] = [];
	const fetchImpl = (async (url: string, init: { body: string }) => { sent.push([url, JSON.parse(init.body)]); return Response.json({ curve: "h1:20:AAAA", seconds: 6 }); }) as unknown as typeof fetch;
	await heldFromVideo({ editor, clip, mediaId: "m1", failed: "no", fetchImpl });
	expect(sent).toEqual([["/api/agent/held", { projectId: "p1", mediaId: "m1" }]]);
	expect(updates).toEqual([{ updates: [{ trackId: "t1", elementId: "cam", patch: { params: { "held.like": "video", "held.curve": "h1:20:AAAA" } } }] }]);
});

test("a video that cannot be measured changes nothing and says why", async () => {
	const { editor, updates } = editorWith("p1");
	const fetchImpl = (async () => Response.json({ error: "walk is a picture: a picture does not move." }, { status: 400 })) as unknown as typeof fetch;
	const said = await heldFromVideo({ editor, clip, mediaId: "m1", failed: "no", fetchImpl }).then(() => "", (error: Error) => error.message);
	expect(said).toBe("walk is a picture: a picture does not move.");
	expect(updates).toEqual([]);
	expect(await heldFromVideo({ editor: editorWith(null).editor, clip, mediaId: "m1", failed: "no project", fetchImpl }).then(() => "", (error: Error) => error.message)).toBe("no project");
});
