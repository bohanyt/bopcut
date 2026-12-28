import { afterEach, expect, test } from "bun:test";
import { draftCommand, draftProblem, guideCommand, projectsCommand, readDraft } from "./draft-cli";

const op = { op: "set", match: { agentId: "A" }, start: 2 };
let stop = () => {};
afterEach(() => stop());

/** A server whose tools answer in turn; what they were asked comes back in `asked`. */
function serve(...answers: Record<string, unknown>[]) {
	const asked: { name: string; arguments: Record<string, unknown> }[] = [];
	const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => {
		asked.push((await request.json()).params);
		return Response.json({ jsonrpc: "2.0", id: 1, result: answers.length > 1 ? answers.shift() : answers[0] });
	} });
	stop = () => void server.stop(true);
	return { origin: `http://127.0.0.1:${server.port}`, asked };
}
const said = (value: Record<string, unknown>, isError = false) => ({ structuredContent: value, content: [{ type: "text", text: JSON.stringify(value) }], isError });

test("a draft file is a list of ops, one op, or an object with ops; the command line goes first", () => {
	expect(readDraft(JSON.stringify([op]), "demo")).toEqual({ ops: [op] });
	expect(readDraft(`\uFEFF${JSON.stringify(op)}`, "demo")).toEqual({ ops: [op] });
	// As draft.json and the plans have it: their other fields stay out.
	expect(readDraft(JSON.stringify({ schema: "opencut-agent-draft-1", rev: "r1", projectId: "demo", label: "Cut", atomic: true, removed: 3, ops: [op] }), "demo", { label: "Mine", basedOn: "t" }))
		.toEqual({ label: "Mine", atomic: true, basedOn: "t", ops: [op] });
	expect(() => readDraft(JSON.stringify({ projectId: "other", ops: [op] }), "demo")).toThrow("for project other, not demo");
	for (const empty of ["[]", "{}", "null", '{"ops":[]}']) expect(() => readDraft(empty, "demo")).toThrow("has no ops");
	// A plan that found nothing to cut.
	expect(() => readDraft('{"cuts":[],"ops":[]}', "demo")).toThrow("nothing to change");
	expect(() => readDraft("[{", "demo")).toThrow("not valid JSON");
});

test("draft waits until the editor answers, and only an applied draft is a success", async () => {
	const { origin, asked } = serve(said({ rev: "r1", answered: false, message: "Draft r1 waits." }), said({ rev: "r1", answered: true, applied: true, message: "Applied." }));
	const status = await draftCommand({ origin, projectId: "demo", draft: { label: "Cut", ops: [op] } }, { timeoutMs: 5000 });
	expect(status).toMatchObject({ answered: true, applied: true });
	expect(draftProblem(status)).toBeNull();
	expect(asked.map(({ name }) => name)).toEqual(["submit_draft", "get_draft_result"]);
	expect(asked[0].arguments).toEqual({ projectId: "demo", label: "Cut", ops: [op] });
	expect(asked[1].arguments).toMatchObject({ projectId: "demo", rev: "r1" });
});

test("a refused draft keeps its answer, which says why", async () => {
	const { origin } = serve(said({ rev: "r1", answered: true, applied: false, message: "Draft r1 was not applied: stale.", result: { failed: [1] } }, true));
	const status = await draftCommand({ origin, projectId: "demo", draft: { ops: [op] } }, { timeoutMs: 5000 });
	expect(status).toMatchObject({ applied: false, result: { failed: [1] } });
	expect(draftProblem(status)).toBe("Draft r1 was not applied: stale.");
});

test("when the time is up, the answer names the command that reads it later", async () => {
	const { origin, asked } = serve(said({ rev: "r1", answered: false, message: "Draft r1 waits: no editor tab of project demo answered. Ask the person to open the project, then call get_draft_result." }));
	const status = await draftCommand({ origin, projectId: "demo", rev: "r1", detail: "full" }, { timeoutMs: 200 });
	expect(status.message).toBe("Draft r1 waits: no editor tab of project demo answered. Ask the person to open the project. Read it again with: bun run agent draft --project-id demo --rev r1");
	expect(draftProblem(status)).toContain("Draft r1 waits");
	expect(asked.every(({ name, arguments: args }) => name === "get_draft_result" && args.detail === "full")).toBe(true);
	expect(asked.length).toBeLessThan(5);
});

test("projects and guide pass on what the tools say", async () => {
	const list = serve(said({ projects: [{ projectId: "demo" }] }));
	expect(await projectsCommand(list.origin, AbortSignal.timeout(5000))).toEqual({ projects: [{ projectId: "demo" }] });
	stop();
	const guide = serve({ content: [{ type: "text", text: "cut: removes a range" }] }, { content: [{ type: "text", text: "No topic nope." }], isError: true });
	expect(await guideCommand(guide.origin, "cut", AbortSignal.timeout(5000))).toBe("cut: removes a range\nThe tools named here run in a terminal with: bun run agent call TOOL --file ARGS.json\n");
	expect(guide.asked[0]).toEqual({ name: "guide", arguments: { topic: "cut" } });
	await expect(guideCommand(guide.origin, "nope", AbortSignal.timeout(5000))).rejects.toThrow("No topic nope.");
});
