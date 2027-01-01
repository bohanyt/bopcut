// What the window of the editor (app/window) does for its page better than a browser would. An older one may not know it yet:
// it says what it can before the page is read (`bopcutWindow`).
const host = window.chrome?.webview;
let asked = 0;

/** Whether it shows Windows' own window to save in. The browser's has a title that warns of this site. */
export const asksWhere = () => !!host && !!window.bopcutWindow?.saves;

/**
 * Has the person choose where a file goes: `name` is suggested, `ending` the kind it is. Answers the file, undefined when they
 * chose none, and null when the window can't give it.
 */
export function chooseInWindow({ name, ending }) {
	const id = (asked += 1);
	return new Promise((done) => {
		const hear = ({ data, additionalObjects }) => {
			if (data?.saves !== id) return;
			host.removeEventListener("message", hear);
			const file = additionalObjects?.[0] ?? null;
			// One that was there before stays when the export does not end well, also an empty one (sources/target.js).
			if (file && data.made === false) file.isOld = true;
			done(data.chosen ? file : data.chosen === false ? undefined : null);
		};
		host.addEventListener("message", hear);
		host.postMessage({ ask: "save", id, name, ending, lang: document.documentElement.lang });
	});
}
