import type { ReactNode } from "react";

// Runs before the page's code loads: an error while that code loads (or any uncaught error before the
// page asks for its job) is sent to the render server, which then fails the job with it at once.
// The server ignores it after the job is claimed, when the page reports failures itself.
const REPORT_LOAD_ERRORS = `(() => {
	const key = location.pathname.split("/").filter(Boolean).pop() || "";
	let sent = false;
	const report = (message) => {
		if (sent || !key) return;
		sent = true;
		fetch("/api/agent/cli/render?key=" + encodeURIComponent(key) + "&action=page-error", {
			method: "POST", headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ error: String(message || "unknown error").slice(0, 2000) }),
		}).catch(() => {});
	};
	addEventListener("error", (event) => report(event.error && event.error.message ? event.error.message : event.message));
	addEventListener("unhandledrejection", (event) => report(event.reason && event.reason.message ? event.reason.message : event.reason));
})();`;

export default function RenderLayout({ children }: { children: ReactNode }) {
	return (
		<>
			<script dangerouslySetInnerHTML={{ __html: REPORT_LOAD_ERRORS }} />
			{children}
		</>
	);
}
