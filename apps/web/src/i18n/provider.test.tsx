import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LOCALE_COOKIE } from "./locale";
import { LocaleProvider, useI18n } from "./provider";

function ProjectLabel() {
	const { locale, t } = useI18n();
	return <span lang={locale}>{t("projects.all")}</span>;
}

test("the initial render uses the request locale", () => {
	expect(renderToStaticMarkup(
		<LocaleProvider initialLocale="id"><ProjectLabel /></LocaleProvider>,
	)).toBe('<span lang="id">Semua proyek</span>');
});

test("switching language applies once its texts are loaded, and resolves whether it switched", async () => {
	const { Window } = await import("happy-dom");
	const { act } = await import("react");
	const win = new Window({ url: "http://localhost:3000/" });
	const globals = { window: win, document: win.document, IS_REACT_ACT_ENVIRONMENT: true };
	const originals = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
	// With the document there: React looks once, on load, whether typing can be heard, for every test that comes after.
	const { createRoot } = await import("react-dom/client");
	let root: ReturnType<typeof createRoot> | undefined;
	try {
		root = createRoot(document.body.appendChild(document.createElement("div")));
		document.documentElement.lang = "en";
		let i18n: ReturnType<typeof useI18n> | undefined;
		function Probe() {
			i18n = useI18n();
			return <ProjectLabel />;
		}
		await act(async () => root?.render(<LocaleProvider initialLocale="en"><Probe /></LocaleProvider>));
		// The language shown: nothing changes (the menu then does not refresh the page).
		let same: boolean | undefined;
		await act(async () => {
			same = await i18n?.setLocale("en");
		});
		expect(same).toBe(false);
		expect(document.cookie).toBe(`${LOCALE_COOKIE}=en`);
		let switching: Promise<boolean> | undefined;
		await act(async () => {
			switching = i18n?.setLocale("id");
			// Not yet: the switch waits for the texts (already here in tests, still a step later).
			expect(document.documentElement.lang).toBe("en");
			expect(await switching).toBe(true);
		});
		expect(document.documentElement.lang).toBe("id");
		expect(document.cookie).toContain(`${LOCALE_COOKIE}=id`);
		expect(document.body.textContent).toBe("Semua proyek");
	} finally {
		if (root) act(() => root?.unmount());
		await win.happyDOM.close();
		for (const [key, original] of originals) {
			if (original) Object.defineProperty(globalThis, key, original);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
});
