/** Calls one tool of the editor server's MCP endpoint: what it answered, or its error. `text` is what a tool without a structured answer said, `failed` whether that is an error. */
export async function callTool({ origin, name, args, signal }: { origin: string; name: string; args: Record<string, unknown>; signal?: AbortSignal }): Promise<{ value: Record<string, unknown> | null; error: string | null; text: string | null; failed: boolean }> {
	const response = await fetch(new URL("/api/mcp", origin), {
		method: "POST", headers: { "Content-Type": "application/json" }, signal, redirect: "error",
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
	});
	const answer = await response.json().catch(() => null);
	const value = answer?.result?.structuredContent ?? null;
	const text = answer?.result?.content?.[0]?.text ?? null;
	const failed = answer?.error?.message ?? (answer?.result?.isError || !value ? text ?? `HTTP ${response.status}` : null);
	return { value, error: failed === null ? null : String(failed), text, failed: Boolean(answer?.error || answer?.result?.isError || text === null) };
}

/** Nothing answers at the address: says so, and how to name another one (the installed editor may run at any port). */
export function cannotReach(origin: string, error: unknown): Error {
	return new Error(`Cannot reach the editor at ${origin} (${error instanceof Error ? error.message : String(error)}). Start it, or if it runs at another address, pass --url with it or set BOPENCUT_URL.`);
}
