import { afterEach, expect, test } from "bun:test";
import { parseArgs } from "../../scripts/agent";
import { callCommand, callProblem, readCall } from "./call-cli";

let stop = () => {};
afterEach(() => stop());

type Asked = { method: string; params?: { name: string; arguments: Record<string, unknown> } };
const TOOLS = [{ name: "make_animation", title: "Make an animation", description: "All of it.", inputSchema: { type: "object" } }, { name: "act", title: "Act" }];

/** A server that lists two tools and answers calls in turn; what it was asked comes back in `asked`. */
function serve(...answers: Record<string, unknown>[]) {
	const asked: Asked[] = [];
	const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => {
		const body = await request.json() as Asked;
		asked.push(body);
		if (body.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: 1, result: { tools: TOOLS } });
		if (!TOOLS.some(({ name }) => name === body.params?.name) && body.params?.name !== "get_job") return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: `Unknown tool: ${body.params?.name}` } });
		return Response.json({ jsonrpc: "2.0", id: 1, result: answers.length > 1 ? answers.shift() : answers[0] });
	} });
	stop = () => void server.stop(true);
	return { origin: `http://127.0.0.1:${server.port}`, asked };
}
const said = (value: Record<string, unknown>, isError = false) => ({ structuredContent: value, content: [{ type: "text", text: JSON.stringify(value) }], isError });

test("what a tool gets: the file, then the words of the command line", () => {
	expect(readCall('\uFEFF{"name":"A","list":[1]}', ["name=B", "waitSeconds=20", "query=a cat=b", "on=true", "empty="], { projectId: "p" }))
		.toEqual({ name: "B", list: [1], waitSeconds: 20, query: "a cat=b", on: true, empty: "", projectId: "p" });
	expect(() => readCall("[1]", [])).toThrow("one JSON object");
	expect(() => readCall("{", [])).toThrow("not valid JSON");
	expect(() => readCall(undefined, ["cat"])).toThrow("name=value");
	expect(parseArgs(["call", "act", "x=1", "--project-id", "demo"])).toMatchObject({ command: "call", timeoutMs: 1_800_000, input: { tool: "act", args: { x: 1, projectId: "demo" } } });
	expect(parseArgs(["call"])).toMatchObject({ input: { about: true } });
	expect(() => parseArgs(["call", "act", "x=1", "--about"])).toThrow("Use call TOOL");
	expect(() => parseArgs(["call", "act", "--file", "no-such-file.json"])).toThrow("Could not read no-such-file.json");
});

test("a job is waited for until its result", async () => {
	const { origin, asked } = serve(said({ jobId: "job-1", status: "running", stage: "listening" }), said({ jobId: "job-1", status: "running", stage: "placing" }), said({ jobId: "job-1", status: "done", result: { shots: 3 } }));
	const answer = await callCommand({ origin, tool: "make_animation", args: { name: "A" } }, { timeoutMs: 10_000 });
	expect(answer).toMatchObject({ status: "done", result: { shots: 3 } });
	expect(asked.map(({ params }) => params?.name)).toEqual(["make_animation", "get_job", "get_job"]);
	expect(asked[0].params?.arguments).toEqual({ name: "A" });
	expect(asked[1].params?.arguments).toMatchObject({ jobId: "job-1" });
	expect(callProblem(answer as Record<string, unknown>)).toBeNull();
});

test("when the time is up, the answer names the command that reads the job", async () => {
	const { origin } = serve(said({ jobId: "job-1", status: "running", stage: "placing" }));
	const answer = await callCommand({ origin, tool: "act", args: {} }, { timeoutMs: 200 });
	expect((answer as { message: string }).message).toBe("The job goes on: it is placing. Read its result with: bun run agent call get_job jobId=job-1 waitSeconds=50");
});

test("a failure says why, a wrong name what there is", async () => {
	const { origin } = serve(said({ jobId: "job-1", status: "failed", message: "The job failed: no voice." }, true));
	const answer = await callCommand({ origin, tool: "act", args: {} }, { timeoutMs: 5000 });
	expect(callProblem(answer as Record<string, unknown>)).toBe("The job failed: no voice.");
	await expect(callCommand({ origin, tool: "make-animation", args: {} }, { timeoutMs: 5000 })).rejects.toThrow("Did you mean make_animation?");
	stop();
	const refused = serve({ content: [{ type: "text", text: "Pass a name." }], isError: true });
	await expect(callCommand({ origin: refused.origin, tool: "act", args: {} }, { timeoutMs: 5000 })).rejects.toThrow("Pass a name.");
	stop();
	await expect(callCommand({ origin: refused.origin, tool: "act", args: {} }, { timeoutMs: 5000 })).rejects.toThrow("Cannot reach the editor");
	expect(callProblem({ status: "cancelled", message: "The job was cancelled." })).toBe("The job was cancelled.");
	expect(callProblem({ status: "cancelled" }, true)).toBeNull();
});

test("the list and one tool's description", async () => {
	const { origin } = serve(said({}));
	expect(await callCommand({ origin, about: true }, { timeoutMs: 5000 })).toBe("make_animation: Make an animation\nact: Act\nWhat one takes: bun run agent call TOOL --about\n");
	expect(await callCommand({ origin, tool: "make_animation", about: true }, { timeoutMs: 5000 })).toEqual({ name: "make_animation", description: "All of it.", takes: { type: "object" } });
});
