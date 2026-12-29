// What is dragged out of another tab or window: a picture, the link of a video, or files.

/** The text when it is one link, else null. */
export const linkIn = (text) => (/^https?:\/\/[^\s/]+\S*$/i.test((text ?? "").trim()) ? text.trim() : null);

/** Whether files are held over the page, or the kinds of text it can use. The browser tells no more until they are let go. */
export const holdsFiles = ({ types }) => [...types].some((type) => /^files$/i.test(type));
export const holdsLink = ({ types }) => types.includes("text/uri-list") || types.includes("text/plain");

/** Sites where a picture that leads somewhere is the still of a video. */
const VIDEOS = /(^|\.)(youtube\.com|youtu\.be|twitch\.tv|tiktok\.com|vimeo\.com|kick\.com|bilibili\.com|dailymotion\.com|streamable\.com)$/i;
const KINDS = { png: "png", jpeg: "jpg", webp: "webp", gif: "gif", avif: "avif", "svg+xml": "svg" };

const addressOf = (text) => (linkIn(text) ? new URL(text.trim()) : null);

/** Whether an address ends as that of a picture does. */
export const isPicture = (text) => /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(addressOf(text)?.pathname ?? "");

/** The one picture in a piece of a page: only its `src` is read, and nothing of it gets into this page. */
function pictureIn(html) {
	const all = html ? new DOMParser().parseFromString(html, "text/html").querySelectorAll("img[src]") : [];
	return all.length === 1 ? all[0].getAttribute("src").trim() : null;
}

/** A picture that is written out in its address, as a file. Null for anything else. */
function fileOf(address) {
	const [, kind, text] = /^data:image\/([\w+]+);base64,([\w+/=\s]+)$/i.exec(address ?? "") ?? [];
	const ending = KINDS[kind?.toLowerCase()];
	if (!ending || text.length > 44 << 20) return null;
	try {
		return new File([Uint8Array.from(atob(text), (one) => one.charCodeAt(0))], `picture.${ending}`, { type: `image/${kind.toLowerCase()}` });
	} catch {
		return null;
	}
}

/**
 * `{ files }`, `{ picture, instead }` or `{ link }`: `picture` is an address, and `instead` a small one of the same that
 * came along. A search for pictures gives a small one, and says where the large one is.
 */
export function draggedIn(data) {
	const files = [...data.files];
	if (files.length) return { files };
	const [first] = data.getData("text/uri-list").split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
	const link = linkIn(first) ?? linkIn(data.getData("text/plain"));
	const leads = addressOf(link);
	const picture = pictureIn(data.getData("text/html"));
	const file = fileOf(picture) ?? fileOf(first);
	if (leads && VIDEOS.test(leads.hostname)) return { link };
	const large = picture && linkIn(leads?.searchParams.get("imgurl"));
	if (large) return { picture: large, instead: file };
	if (file) return { files: [file] };
	if (linkIn(picture)) return { picture };
	return link ? (isPicture(link) ? { picture: link } : { link }) : { files };
}
