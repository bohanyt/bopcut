import { describe, expect, test } from "bun:test";
import { POST } from "@/app/api/agent/[...slug]/route";

const post = (name: string, body: string) =>
	POST(new Request(`http://localhost/api/agent/${name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body }), {
		params: Promise.resolve({ slug: [name] }),
	});

describe("bridge posts with a body that is not what they take", () => {
	test("answer 400 with a short error, before anything is written", async () => {
		for (const name of ["sync", "changes-result", "applied", "edits", "selection"]) {
			const response = await post(name, "not json");
			expect([name, response.status]).toEqual([name, 400]);
			expect(typeof ((await response.json()) as { error?: unknown }).error).toBe("string");
		}
		// JSON of the wrong shape: a project, a draft result and an edit log are objects.
		for (const [name, body] of [["sync", "[1]"], ["sync", "null"], ["applied", "\"x\""], ["edits", "[null]"]] as const) {
			expect([name, body, (await post(name, body)).status]).toEqual([name, body, 400]);
		}
	});
});
