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

export const DEFAULT_LOGO_URL = "/logos/bopcut/logo.jpg";

/** bopcut's public pages (what it is, privacy, terms), on the owner's site. */
export const PUBLIC_SITE = {
	home: "https://artiberarti.com/bopcut/",
	privacy: "https://artiberarti.com/bopcut/privacy",
	terms: "https://artiberarti.com/bopcut/terms",
};
