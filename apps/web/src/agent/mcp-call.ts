/** Calls one tool of the editor server's MCP endpoint: what it answered, or its error. */
export async function callTool({ origin, name, args, signal }: { origin: string; name: string; args: Record<string, unknown>; signal?: AbortSignal }): Promise<{ value: Record<string, unknown> | null; error: string | null }> {
	const response = await fetch(new URL("/api/mcp", origin), {
		method: "POST", headers: { "Content-Type": "application/json" }, signal, redirect: "error",
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
	});
	const answer = await response.json().catch(() => null);
	const value = answer?.result?.structuredContent ?? null;
	const failed = answer?.error?.message ?? (answer?.result?.isError || !value ? answer?.result?.content?.[0]?.text ?? `HTTP ${response.status}` : null);
	return { value, error: failed === null ? null : String(failed) };
}
