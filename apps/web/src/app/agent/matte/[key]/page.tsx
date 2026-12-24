"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";

let started = false;

/** The hidden browser's part of Cut out character: it reads the video waiting under its key and sends back the matte. */
async function cutOut(key: string) {
	const endpoint = `/api/agent/matte/${encodeURIComponent(key)}`;
	const report = (body: object) => fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(() => {}, () => {});
	try {
		const video = await fetch(`${endpoint}?file=video`, { cache: "no-store" });
		if (!video.ok) throw new Error(`The video could not be read (HTTP ${video.status}).`);
		const { characterMatte } = await import("@/agent/character-matte");
		const matte = await characterMatte({
			video: await video.blob(), modelUrl: `${endpoint}?file=model`, still: video.headers.get("x-bopcut-still") === "1",
			area: JSON.parse(video.headers.get("x-bopcut-area") ?? "null"), at: JSON.parse(video.headers.get("x-bopcut-at") ?? "null"),
			followUrl: (file) => `${endpoint}?file=${file}`, report: (body) => void report(body),
		});
		const sent = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: new Blob([matte as Uint8Array<ArrayBuffer>]) });
		if (!sent.ok) throw new Error(`The matte could not be sent (HTTP ${sent.status}).`);
	} catch (error) {
		await report({ error: (error instanceof Error ? error.message : String(error)).slice(0, 2000) });
	}
}

export default function MattePage() {
	const { key } = useParams<{ key: string }>();
	useEffect(() => {
		if (started || !key) return;
		started = true;
		void cutOut(key);
	}, [key]);
	return null;
}
