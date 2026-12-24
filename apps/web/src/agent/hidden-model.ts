// Models in the hidden browser: each file comes from this server, and nothing is asked of the model hub or kept in the browser.
import { AutoModel, env, type Tensor } from "@huggingface/transformers";

export type Graph = ((inputs: Record<string, Tensor>) => Promise<Record<string, Tensor>>) & { dispose(): Promise<unknown> };
type Source = { url: string; change?: (bytes: Uint8Array) => void };

const sources = new Map<string, Source>();

/** Throws when there is no graphics card: a fallback adapter draws on the processor, minutes for every second of video. */
export async function needGraphicsCard() {
	const { gpu } = navigator as Navigator & { gpu?: { requestAdapter(options: object): Promise<{ info?: { isFallbackAdapter?: boolean } } | null> } };
	const adapter = await gpu?.requestAdapter({ powerPreference: "high-performance" });
	if (!adapter || adapter.info?.isFallbackAdapter) throw new Error("This needs a graphics card that Chrome or Edge can use, and the hidden browser found none.");
}

/** Loads one ONNX file; `change` may correct its bytes first. */
export async function loadGraph(name: string, source: Source, device: "webgpu" | "wasm" = "webgpu"): Promise<Graph> {
	sources.set(name, source);
	env.allowLocalModels = true;
	env.allowRemoteModels = false;
	env.useBrowserCache = false;
	env.useCustomCache = true;
	env.customCache = {
		async match(url: string) {
			const wanted = sources.get(/([\w-]+)\.onnx$/.exec(String(url))?.[1] ?? "");
			if (!wanted) return undefined;
			const response = await fetch(wanted.url, { cache: "no-store" });
			if (!response.ok) throw new Error(`The model could not be read (HTTP ${response.status}).`);
			const bytes = new Uint8Array(await response.arrayBuffer());
			wanted.change?.(bytes);
			return new Response(bytes, { headers: { "Content-Length": String(bytes.length) } });
		},
		async put() {},
	};
	const options = { config: { model_type: "custom" }, model_file_name: name, subfolder: "", dtype: "fp32", device };
	return await AutoModel.from_pretrained("bopcut", options as unknown as Parameters<typeof AutoModel.from_pretrained>[1]) as unknown as Graph;
}
