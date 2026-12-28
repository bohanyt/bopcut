// The styles, languages and sizes of the window that pictures are taken in.
const STYLES = ["capcut", "bopcut", "premiere-pro", "after-effects", "davinci-resolve", "filmora"];

/** CapCut's style is used the most: it is looked at first, wider too, and in both languages. */
export const WINDOWS = STYLES.flatMap((style) => {
	const much = style === "capcut";
	const sizes = [[1440, 900], ...(much ? [[1920, 1080]] : []), [1100, 720]];
	return sizes.flatMap(([width, height]) => (much ? ["en", "id"] : ["en"]).map((lang) => ({ style, lang, width, height, name: `${style}-${lang}-${width}` })));
});
