/**
 * Where this bopcut is reached, for canonical links, the sitemap and link previews:
 * NEXT_PUBLIC_SITE_URL (also used by sign-in), or the editor on this computer.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");

export const SITE_INFO = {
	title: "bopcut",
	description:
		"A simple but powerful video editor that gets the job done. In your browser.",
	url: SITE_URL,
	openGraphImage: "/open-graph/default.jpg",
	twitterImage: "/open-graph/default.jpg",
	favicon: "/favicon.ico",
};

export const DEFAULT_LOGO_URL = "/logos/bopcut/logo.svg";
/** The same mark with fewer lines, for places where it is about 48 pixels or smaller. */
export const SMALL_LOGO_URL = "/logos/bopcut/logo-small.svg";

/** bopcut's public pages (what it is, privacy, terms), on the owner's site. */
export const PUBLIC_SITE = {
	home: "https://artiberarti.com/bopcut/",
	privacy: "https://artiberarti.com/bopcut/privacy",
	terms: "https://artiberarti.com/bopcut/terms",
	/** Where users send feedback: a form, with an optional screenshot. */
	feedback: "https://bopcut.artiberarti.com/",
};

/** The feedback site: the only origin the editor's feedback dialog listens to and answers. */
export const FEEDBACK_ORIGIN = new URL(PUBLIC_SITE.feedback).origin;

/**
 * The feedback page, told that it was opened from the editor, which build it is, and the editor's
 * language. Nothing else from the editor goes along.
 */
export function feedbackUrl({ locale, version = process.env.NEXT_PUBLIC_BOPCUT_VERSION }: { locale: string; version?: string }): string {
	const url = new URL(PUBLIC_SITE.feedback);
	url.searchParams.set("from", "app");
	if (version) url.searchParams.set("v", version);
	url.searchParams.set("lang", locale === "id" ? "id" : "en");
	return url.toString();
}

/** The same form for the editor's own feedback dialog (in an iframe), in the editor's light or dark theme. */
export function feedbackEmbedUrl({ locale, theme, version }: { locale: string; theme: "light" | "dark"; version?: string }): string {
	const url = new URL(feedbackUrl({ locale, version }));
	url.pathname = "/embed";
	url.searchParams.set("theme", theme);
	return url.toString();
}
