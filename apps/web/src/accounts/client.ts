/** The settings of the services bopcut uses, from the home page and the editor: a read, or a change with `body`. */
export async function accountsRequest<T>(url: string, body?: unknown): Promise<T> {
	const response = await fetch(url, body === undefined
		? { cache: "no-store" }
		: { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
	const data = await response.json().catch(() => null);
	if (!response.ok) throw new Error(data?.error ?? `HTTP ${response.status}`);
	return data as T;
}
