// Videos from links and by words, with a program that only acts as if it fetched (server/tests/fake-ytdlp.mjs).
import { equal } from "../lib/checks.mjs";
import { FILM, TITLES } from "../lib/page.mjs";
import { SAMPLE, project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

const SITE = "https://videos.test";

/** The picture of a video, as the site sends it. */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="336" height="188"><rect width="336" height="188" fill="#2a6"/><circle cx="168" cy="94" r="50" fill="#fd4"/></svg>`;

export const seconds = 330;

export default async function (page, check, given) {
	// What the program below brings is no video: nothing may look into it.
	const looks = process.env.BLOOD_FFPROBE;
	process.env.BLOOD_FFPROBE = "no-ffprobe";
	try {
		await run(page, check, given);
	} finally {
		if (looks === undefined) delete process.env.BLOOD_FFPROBE;
		else process.env.BLOOD_FFPROBE = looks;
	}
}

async function run(page, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const { tab } = page;
	const id = `links-${Date.now().toString(36)}`;
	const window = tab.locator("#links");
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const line = () => tab.evaluate(() => document.querySelector("#links footer .line").textContent);
	/** The names of the files in the bin that begin so. */
	const files = (start) => tab.evaluate((start) => [...document.querySelectorAll("#bin .tile")].map((tile) => tile.textContent).filter((text) => text.includes(start)), start);
	// The server writes "_" for what a file name can't hold.
	const arrived = (start) => page.until((start) => [...document.querySelectorAll("#bin .tile")].some((tile) => tile.textContent.includes(start)), `"${start}" in the bin (${start})`, 15000, start);
	const copied = (text) => tab.evaluate((text) => navigator.clipboard.writeText(text), text);
	const asks = (what) => page.until((what) => document.querySelector("#links .about")?.textContent.includes(what), `the window to know "${what}"`, 15000, what);
	const pastes = async (link) => {
		await copied(link);
		await page.key("Control+v");
	};
	/** By the field of the bin, where a part is chosen. */
	const looks = async (link, title) => {
		// In a style with cards it is a button, which opens the window with its own field.
		if (await tab.evaluate(() => document.body.classList.contains("cards"))) await tab.locator('#bin-head [data-key="link"]').click();
		const field = tab.locator('#links[open] #links-field, #bin [data-key="link"] input, #bin input[data-key="link"]').first();
		await field.fill(link);
		await field.press("Enter");
		await window.waitFor();
		await asks(title);
	};

	await check("a pasted link of a long video asks which part to take", async () => {
		await tab.context().grantPermissions(["clipboard-read", "clipboard-write"]);
		// No site is asked for the picture either.
		await tab.route(`${SITE}/**`, (route) => route.fulfill({ contentType: "image/svg+xml", body: PICTURE }));
		await steps.make(id, JSON.stringify(SAMPLE));
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await page.readZoom();
		await page.press("Close: 7 files are missing", ".coming");
		await page.click(page.x(9000), FILM - 40);
		await pastes(`${SITE}/long?t=1m35s`);
		await window.waitFor();
		await asks("Big: day?");
		// An hour is too long for all of it.
		equal(await window.locator('[name="what"]').count(), 1, "choices");
		equal(await window.locator('[name="from"]').inputValue(), "1:35", "the moment of the link");
		await page.until(() => document.querySelector("#links .about img")?.naturalWidth > 0, "the picture of the video");
		equal(await window.locator(".about img").getAttribute("src"), `${SITE}/card.jpg`, "the picture");
		await page.look("long");
		await window.locator('[name="to"]').fill("1:30");
		await page.press("Fetch", "#links");
		equal(await line(), "The end comes after the start", "what is wrong");
		await window.locator('[name="to"]').fill("1:55");
		await page.key("Enter");
		equal(await window.isVisible(), false, "the window is still open");
		await arrived("Big_ day_ 95-115");
		// The file is there a moment before the page has heard that nothing comes any more.
		await page.until(() => !document.querySelector(".coming"), "the line at the edge to go");
	});

	await check("it says how far a slow one is, and stops when it is told to", async () => {
		await pastes(`${SITE}/slow`);
		await page.until(() => /\d%/.test(document.querySelector(".coming .side")?.textContent), "how far it is", 10000);
		await page.look("fetching");
		await page.press("Stop: Slow", ".coming");
		equal(await tab.locator(".coming").count(), 0, "lines at the edge");
		await page.wait(3000);
		equal((await files("Slow")).length, 0, "files that came anyway");
	});

	await check("a link dropped on the timeline lands there when it is fetched", async () => {
		await page.dropLink(952, FILM, `${SITE}/clip`);
		// The one that was pasted before stands at the playhead.
		await page.until(() => editor.report().clips === 12, "the new clip", 15000);
		await page.settle();
		const clip = await page.clip("Clip.mp4");
		if (Math.abs(clip.x - 952) > 2) throw Error(`the clip is at ${clip.x} (${await note()})`);
	});

	await check("a part is picked by what is said: a search, a press, and Shift for all up to another line", async () => {
		const times = () => tab.evaluate(() => ["from", "to"].map((name) => document.querySelector(`#links [name="${name}"]`).value).join("-"));
		const lines = () => window.locator(".parts li button:visible .label").allTextContents();
		await looks(`${SITE}/long`, "Big: day?");
		await page.press("Read what is said", "#links");
		await window.locator(".parts li button").first().waitFor({ timeout: 15000 });
		equal((await lines()).join("; "), "The big goal; id-orig", "what is said");
		// The search has the focus. Every word counts, in any order.
		await tab.keyboard.type("goal BIG");
		equal((await lines()).join("; "), "The big goal", "what was looked for");
		await tab.keyboard.type("ger");
		equal(await window.locator(".parts p:visible").textContent(), "Nobody says that", "what nobody says");
		await window.locator(".parts input").fill("");
		// The lines have their places in the next frame.
		await page.wait();
		await page.press("id-orig", "#links");
		equal(await times(), "0:08-0:11", "the part of one line, with some room");
		equal(await window.locator('[name="what"]:checked').inputValue(), "part", "what is chosen");
		await window.locator(".parts li button").first().click({ modifiers: ["Shift"] });
		equal(await times(), "0:00-0:11", "the part up to another line");
		// The same without Shift, for fingers.
		await page.press("The big goal", "#links");
		equal(await times(), "0:00-0:04", "the part of the first line");
		await page.press("Up to a line", "#links");
		await page.press("id-orig", "#links");
		equal(await times(), "0:00-0:11", "the part up to another line, by the button");
		equal(await window.locator('.parts [aria-pressed="true"]').count(), 2, "lines that are marked");
		await page.look("said");
		// The same with the keys: Enter in the search goes to the lines and fetches nothing.
		await window.locator(".parts input").focus();
		await page.key("Enter");
		await page.key("Enter");
		equal(await times(), "0:00-0:04", "the first line, by Enter");
		await page.key("Shift+ArrowDown");
		equal(await times(), "0:00-0:11", "with the next one, by Shift and an arrow");
		await page.key("Tab");
		equal(await tab.evaluate(() => document.activeElement.name), "what", "where Tab goes from the lines");
		await page.press("Fetch", "#links");
		await arrived("Big_ day_ 0-11");
		equal((await files("Big_ day_ 0-11")).length, 1, "files of this part");
	});

	await check("a part is picked where most people wrote in the chat, from 25 seconds before", async () => {
		await looks(`${SITE}/long`, "Big: day?");
		await page.press("Read what is said", "#links");
		await window.locator(".parts input").waitFor({ timeout: 15000 });
		// The one list takes the place of the other.
		await page.press("Busiest chat moments", "#links");
		const moment = window.locator('.parts ul[aria-label="Busiest chat moments"] button');
		await moment.waitFor({ timeout: 15000 });
		equal(await window.locator(".parts input").count(), 0, "searches of the list before");
		equal((await moment.locator("span").allTextContents()).join("; "), "1:01; Wow · what a goal; 3 people", "when, what they wrote, and how many");
		equal(await tab.evaluate(() => document.activeElement.closest(".parts") !== null), true, "the list has the focus");
		await page.key("Enter");
		equal(await window.locator('[name="from"]').inputValue(), "0:36", "where the part begins");
		equal(await window.locator('[name="to"]').inputValue(), "1:04", "where it ends");
		await page.look("chat");
		await page.press("Fetch", "#links");
		await arrived("Big_ day_ 36-64");
	});

	await check("a video without captions says so", async () => {
		await looks(`${SITE}/clip`, "Clip");
		equal(await window.locator(".ways").textContent(), "No captions. To read what is said, add a key for captions.Open Setup", "what it says");
		equal(await window.locator(".ways button").count(), 0, "ways to look for a part");
		await page.key("Escape");
	});

	await check("one dropped on the bin stays there", async () => {
		const box = await tab.locator("#bin").boundingBox();
		await page.dropLink(box.x + box.width / 2, box.y + box.height - 20, `${SITE}/long`);
		await asks("Big: day?");
		await window.locator('[name="to"]').fill("9");
		await page.press("Fetch", "#links");
		await arrived("Big_ day_ 0-9");
		equal((await page.report()).clips, 12, "clips");
	});

	await check("several parts are chosen at once, and go on the timeline in their order, as one step", async () => {
		const times = () => tab.evaluate(() => [...document.querySelectorAll("#links .rows > div")].map((row) => [...row.querySelectorAll("input")].map(({ value }) => value).join("-")).join("; "));
		const parts = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes.flatMap(({ tracks: { main, overlay } }) => [main, ...overlay].flatMap((row) => row.elements)).filter(({ name }) => /^Big_ day_ (30|20)\d-/.test(name)).sort((a, b) => a.startTime - b.startTime).map(({ name }) => name).join("; "));
		await looks(`${SITE}/long?t=5m`, "Big: day?");
		await window.locator('[name="to"]').fill("5:04");
		await page.press("Another part", "#links");
		await page.press("Another part", "#links");
		equal(await times(), "5:00-5:04; -; -", "the rows");
		// A picked line goes into the first empty row, and the next one in its place.
		await page.press("Busiest chat moments", "#links");
		const moment = window.locator('.parts ul[aria-label="Busiest chat moments"] button');
		await moment.click({ timeout: 15000 });
		equal(await times(), "5:00-5:04; 0:36-1:04; -", "where a picked part goes");
		const row = window.locator(".rows > div").nth(1);
		await row.locator('[name="from"]').fill("3:20");
		await row.locator('[name="to"]').fill("3:10");
		await page.press("Fetch", "#links");
		equal(await line(), "Part 2: The end comes after the start", "what is wrong");
		await row.locator('[name="to"]').fill("3:25");
		await window.getByLabel("Put on the timeline").check();
		await page.look("parts");
		await page.press("Remove, part 3", "#links");
		equal(await times(), "5:00-5:04; 3:20-3:25", "the rows that are left");
		await page.press("Fetch", "#links");
		await arrived("Big_ day_ 300-304");
		await page.until(() => editor.report().clips === 14, "both parts on the timeline", 15000);
		await page.settle();
		equal(await parts(), "Big_ day_ 300-304.mp4; Big_ day_ 200-205.mp4", "their order");
		equal(await tab.locator(".coming").count(), 0, "lines at the edge");
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("Control+z");
		await page.settle();
		equal((await page.report()).clips, 12, "clips after one step back");
	});

	await check("only the sound of a part", async () => {
		await looks(`${SITE}/long`, "Big: day?");
		await window.locator('[name="to"]').fill("7");
		await window.getByLabel("Sound only").check();
		await page.press("Fetch", "#links");
		await arrived("Big_ day_ 0-7.m4a");
		equal((await page.report()).clips, 12, "clips");
	});

	await check("words find videos, and a press takes one", async () => {
		const field = tab.locator('#bin [data-key="link"] input, #bin input[data-key="link"]').first();
		await field.fill("rain");
		await field.press("Enter");
		await window.locator("li button").first().waitFor({ timeout: 15000 });
		equal((await window.locator("li .label").allTextContents()).join("; "), "Rain song; Rain, ten hours", "videos");
		equal(await window.locator("li .side").first().textContent(), "Ann · 0:02", "who made it, and how long it is");
		await page.look("found");
		await page.press("Rain song", "#links");
		await asks("Rain song");
		equal(await tab.locator("#links-field").inputValue(), `${SITE}/song`, "the link");
		await page.key("Escape");
		equal(await window.isVisible(), false, "the window after Escape");
	});

	await check("of a stream that still runs one press takes the end, and what is said is heard", async () => {
		let asked = null;
		const heard = [];
		let hears = false;
		await tab.route("**/media/**", async (route) => {
			// A file that is sent is no message.
			const sent = JSON.parse(/^\{/.test(route.request().postData() ?? "") ? route.request().postData() : "{}");
			if (sent?.do === "link") return route.fulfill({ json: { ok: true, title: "Now", by: "Ann", live: true, from: 0, to: 7200, long: 7200, hears } });
			if (sent?.do === "said") {
				heard.push(sent);
				if (heard.length === 1) return route.fulfill({ status: 202, json: { ok: true, fetching: { part: 0.4 } } });
				return route.fulfill({ json: { ok: true, said: [[sent.from + 5, sent.from + 7, `from ${sent.from > 6300 ? "the end" : "before"}`], [sent.to - 9, sent.to - 6, "over there"]] } });
			}
			if (sent?.do !== "fetch") return route.fallback();
			asked = sent;
			return route.fulfill({ status: 422, json: { ok: false, kind: "call", why: "This stream can't be fetched: the site gives no list of its pieces." } });
		});
		await looks(`${SITE}/live`, "live now");
		equal(await window.locator(".ways a").getAttribute("href"), "../?tab=setup", "where a key goes");
		equal((await window.locator(".lasts button").allTextContents()).join(), "30 s,1 min,2 min,5 min,10 min", "the ends");
		await page.key("Escape");
		hears = true;
		await looks(`${SITE}/live`, "live now");
		await page.press("Read the last 10 min", "#links");
		await window.locator(".parts li button").first().waitFor();
		equal(heard.length, 2, "asks while it is listened to");
		equal(Math.abs(heard[0].to - 7200) < 60 && heard[0].to - heard[0].from, 600, "the seconds that are heard");
		equal(/^Read from 1:50:\d\d to 2:00:\d\d$/.test(await line()), true, `what was read (${await line()})`);
		await page.press("10 min earlier", "#links");
		await page.until(() => document.querySelector("#links .parts")?.textContent.includes("from before"), "what was said before");
		equal(heard[2].to - heard[2].from, 1200, "the seconds that are heard then");
		await page.press("over there", "#links");
		equal(await tab.evaluate(() => [...document.querySelectorAll("#links .rows input")].every(({ value }) => /^(1:59|2:00):\d\d$/.test(value))), true, "the times of the picked line");
		await page.look("live");
		await page.press("The last 2 min", "#links");
		await tab.locator(".coming.failed").waitFor();
		// The seconds are those of the press, so that one more press and one more try mean the same ones.
		equal([asked.url, asked.end - asked.start, Math.abs(asked.end - 7200) < 60, asked.last, asked.near].join(), [`${SITE}/live`, 120, true, undefined, true].join(), "what the server was asked");
		const first = asked;
		// It says why, and stays until it was read.
		equal(await tab.locator(".coming .side").textContent(), "This stream can't be fetched: the site gives no list of its pieces.", "why");
		await page.look("failed");
		asked = null;
		await page.press("Try again", ".coming");
		await tab.locator(".coming.failed").waitFor();
		equal(JSON.stringify(asked), JSON.stringify(first), "what is asked again");
		await page.press("Close: Now", ".coming");
		equal(await tab.locator(".coming").count(), 0, "lines at the edge");
		await tab.unroute("**/media/**");
	});

	await check("who writes on while a link is looked at keeps the focus, and nothing is fetched by it", async () => {
		const fetched = [];
		let letGo = null;
		/** What the site says of the stream, and whether it takes its time. */
		let about = { title: "Now", live: true, from: 0, to: 7200, long: 7200 };
		let isSlow = false;
		await tab.route("**/media/**", async (route) => {
			const sent = JSON.parse(/^\{/.test(route.request().postData() ?? "") ? route.request().postData() : "{}");
			if (sent.do === "link") {
				if (isSlow) await new Promise((done) => (letGo = done));
				return route.fulfill({ json: { ok: true, ...about } }).catch(() => {});
			}
			if (sent.do !== "fetch") return route.fallback();
			fetched.push(sent);
			return route.fulfill({ status: 422, json: { ok: false, kind: "call", why: '"last" is for a stream that still runs, and this one is over. Send "start" and "end".' } });
		});
		const focused = () => tab.evaluate(() => document.activeElement.id);
		const isAsked = async () => {
			for (let i = 0; i < 100 && !letGo; i++) await page.wait(50);
		};
		const field = tab.locator("#links-field");
		const closes = async () => {
			while (await tab.locator(".coming.failed").count()) await tab.locator(".coming.failed .signed").first().click();
		};

		await looks(`${SITE}/live`, "live now");
		await page.press("The last 30 s", "#links");
		await tab.locator(".coming.failed").waitFor();
		await closes();
		// It opens with that stream again, and the focus stays where a person writes.
		equal(await tab.evaluate(() => !!document.querySelector('#bin-head [data-key="link"]')?.click() || document.querySelector("#links").open), true, "the window without a link");
		await asks("live now");
		equal(await field.inputValue(), `${SITE}/live`, "the link from last");
		equal(await focused(), "links-field", "what has the focus when it was not asked for");
		await page.key("Escape");
		isSlow = true;
		await looks(`${SITE}/live`, "");
		await isAsked();
		await field.fill("rain and");
		letGo();
		letGo = null;
		await page.wait(500);
		equal(await window.locator(".about").textContent(), "", "what is shown of the link that is not there any more");
		equal(await focused(), "links-field", "what has the focus");
		await tab.keyboard.type(" wind");
		equal(await field.inputValue(), "rain and wind", "what was written");
		equal(fetched.length, 1, "what was fetched");
		await page.key("Escape");

		// A stream that does not say when it began: each press is one of its own, and Enter fetches no part of it.
		isSlow = false;
		about = { title: "Now", live: true, long: 7200 };
		await looks(`${SITE}/live`, "live now");
		equal(await window.locator("footer .go").isVisible(), false, "the button for a part");
		await window.getByLabel("Sound only").focus();
		await page.key("Enter");
		equal(await line(), "", "what it says to Enter");
		equal(fetched.length, 1, "what was fetched by it");
		for (const _ of [1, 2]) {
			if (!(await window.isVisible())) await looks(`${SITE}/live`, "live now");
			await page.press("The last 30 s", "#links");
			await tab.locator(".coming.failed").waitFor();
			await closes();
		}
		const [, one, two] = fetched;
		equal([one.last, two.last, one.press > 0, one.press !== two.press].join(), "30,30,true,true", "what the server was asked");

		// It is over when the button is pressed: its video is there to choose from.
		await looks(`${SITE}/live`, "live now");
		about = { title: "Now", duration: 300 };
		await page.press("The last 30 s", "#links");
		await window.locator('[name="what"][value="all"]').waitFor({ timeout: 10000 });
		equal(await tab.locator(".coming").count(), 0, "lines at the edge");
		equal(await note(), "The stream is over, and this is its video", "what it says");
		await page.key("Escape");

		// Somebody who types in the window again by then keeps what they typed, and the line at the edge says it.
		about = { title: "Now", live: true, long: 7200 };
		await looks(`${SITE}/live`, "live now");
		about = { title: "Now", duration: 300 };
		isSlow = true;
		letGo = null;
		await page.press("The last 30 s", "#links");
		await isAsked();
		isSlow = false;
		await tab.evaluate(() => document.querySelector('#bin-head [data-key="link"]').click());
		await window.waitFor();
		await field.fill("a cat that");
		letGo();
		await tab.locator(".coming.failed").waitFor();
		equal(await field.inputValue(), "a cat that", "what was typed");
		await page.key("Escape");
		await closes();

		// The same while the window is open, which asks each minute. What was filled in stays.
		await tab.evaluate(() => {
			const was = window.setInterval;
			window.setInterval = (does, wait, ...more) => was(does, wait === 60000 ? 1500 : wait, ...more);
			window.minutes = was;
		});
		about = { title: "Now", live: true, from: 0, to: 7200, long: 7200 };
		await looks(`${SITE}/live`, "live now");
		await window.locator('[name="from"]').fill("1:00");
		await window.locator('[name="to"]').fill("1:20");
		await window.getByLabel("Sound only").check();
		about = { title: "Now", duration: 300 };
		await page.until(() => /The stream is over/.test(document.querySelector("#links footer .line").textContent), "the end of the stream", 10000);
		equal(await window.locator(".lasts").count(), 0, "buttons for its last seconds");
		equal(await tab.evaluate(() => [...document.querySelectorAll("#links .rows input")].map(({ value }) => value).join("-")), "1:00-1:20", "the part");
		equal(await window.locator('[name="what"]:checked').inputValue(), "part", "what is chosen");
		equal(await window.getByLabel("Sound only").isChecked(), true, "sound only");
		await page.look("over");
		await tab.evaluate(() => (window.setInterval = window.minutes));
		await page.key("Escape");
		await tab.unroute("**/media/**");
	});

	await check("a link that leads nowhere says so", async () => {
		await copied(`${SITE}/gone`);
		await page.key("Control+v");
		await page.until(() => document.querySelector(".coming.failed .side")?.textContent === "This link can't be fetched: Video unavailable.", "the reason", 15000);
		equal(await tab.locator(".coming a").count(), 0, "ways to Setup");
		await page.press("Close: videos.test", ".coming");
		// A site that wants to know who asks.
		await copied(`${SITE}/members`);
		await page.key("Control+v");
		await page.until(() => document.querySelector(".coming.failed .side")?.textContent === "This link can't be fetched: Sign in to confirm who you are.", "the reason", 15000);
		equal(await tab.locator(".coming a").getAttribute("href"), "../?tab=setup", "where the sign-in goes");
		await page.press("Close: videos.test", ".coming");
	});

	await check("a clip that is copied after a link is what is pasted", async () => {
		await copied(`${SITE}/clip`);
		await page.click(page.x(1900), TITLES);
		await page.key("Control+c");
		await page.key("Control+v");
		await page.wait(300);
		equal(await window.isVisible(), false, "the window for links");
		equal((await page.report()).clips, 13, `clips (${await note()})`);
	});

	await check("the window in both languages and sizes", () =>
		page.pictures("window", "#links", async () => {
			await tab.evaluate(() => document.getElementById("surface").focus());
			await looks(`${SITE}/clip`, "Clip");
		}),
	);

	await check("what is said, in both languages and sizes", () =>
		page.pictures("said", "#links", async (say) => {
			await tab.evaluate(() => document.getElementById("surface").focus());
			await looks(`${SITE}/long`, "Big: day?");
			await page.press(say("Read what is said", "Baca yang diucapkan"), "#links");
			await window.locator(".parts li button").nth(1).click();
		}),
	);

	await check("the moments of a chat, in both languages and sizes", () =>
		page.pictures("chat", "#links", async (say) => {
			await tab.evaluate(() => document.getElementById("surface").focus());
			await looks(`${SITE}/long`, "Big: day?");
			await page.press(say("Busiest chat moments", "Momen chat teramai"), "#links");
			await window.locator(".parts li button").first().click();
		}),
	);

	await check("a stream that still runs, in both languages and sizes", async () => {
		await tab.route("**/media/**", (route) => {
			const sent = JSON.parse(/^\{/.test(route.request().postData() ?? "") ? route.request().postData() : "{}");
			if (sent.do === "link") return route.fulfill({ json: { ok: true, title: "A long evening with everybody, and a name that goes on", by: "Ann", picture: `${SITE}/card.jpg`, live: true, from: 0, to: 7200, long: 7200, hears: true } });
			return sent.do === "said" ? route.fulfill({ json: { ok: true, said: [[6700, 6702, "so"], [7100, 7104, "that was it"]] } }) : route.fallback();
		});
		await page.pictures("live", "#links", async (say) => {
			await tab.evaluate(() => document.getElementById("surface").focus());
			await looks(`${SITE}/live`, "A long evening");
			await page.press(say("Another part", "Tambah bagian"), "#links");
			await page.press(say("Read the last 10 min", "Baca 10 menit terakhir"), "#links");
			await window.locator(".parts li button").first().waitFor();
		});
		await tab.unroute("**/media/**");
	});

	// The browser itself writes down every answer that was a no: those above are meant.
	page.errors = page.errors.filter((one) => !one.includes("status of 422"));

	await check("the first video of a new project goes on the timeline, from a link that was only pasted", async () => {
		await steps.make(`${id}-new`, JSON.stringify(project("New", [scene("main", "Main", [], track("main", "Main", "video", [], { isMain: true }), [])])));
		equal(await tab.evaluate((id) => editor.openShared(id), `${id}-new`), true, "opened");
		await page.settle();
		await tab.evaluate(() => document.getElementById("surface").focus());
		await pastes(`${SITE}/clip`);
		await page.until(() => editor.report().clips === 1, "the video on the timeline", 15000);
		await page.settle();
	});

	await check("a pasted picture goes where the playhead is", async () => {
		await page.go(1);
		await page.settle();
		await tab.evaluate(async () => {
			const canvas = new OffscreenCanvas(64, 36);
			canvas.getContext("2d").fillRect(0, 0, 64, 36);
			await navigator.clipboard.write([new ClipboardItem({ "image/png": await canvas.convertToBlob({ type: "image/png" }) })]);
			document.getElementById("surface").focus();
		});
		await page.key("Control+v");
		await page.until(() => editor.report().clips === 2, "the picture on the timeline", 15000);
		const { scenes } = await tab.evaluate(() => JSON.parse(editor.projectText()));
		const all = scenes.flatMap(({ tracks: { main, overlay } }) => [main, ...overlay].flatMap((row) => row.elements.map(({ type, startTime }) => `${type} ${startTime}`)));
		equal(all.filter((one) => one === "image 120000").length, 1, `a picture at the playhead, of ${all.join(", ")}`);
	});

	await check("the plus of a recording of five minutes opens it to pick a part, and a shorter one goes in at once", async () => {
		const name = `${id}-parts`;
		await steps.make(name, JSON.stringify(project("Parts", [scene("main", "Main", [], track("main", "Main", "video", [], { isMain: true }), [])])));
		steps.fill(name, [
			{ id: "evening", name: "evening.wav", kind: "audio", duration: 300, audio: 1, bytes: wav(300, tone(0.2), 8000) },
			{ id: "word", name: "word.wav", kind: "audio", duration: 299, audio: 1, bytes: wav(299, tone(0.2), 8000) },
		]);
		equal(await tab.evaluate((id) => editor.openShared(id), name), true, "opened");
		await page.settle();
		await page.press("Media", "#tabs");
		const plus = (name) => tab.locator(`#bin .tile[aria-label^="${name}"] .add`).click();
		const buttons = async () => (await tab.locator('#trimmer footer button:visible:not(.signed)').allTextContents()).join();
		const lengths = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes.flatMap(({ tracks: { main, overlay, audio } }) => [main, ...overlay, ...audio].flatMap((row) => row.elements.map(({ duration }) => Math.round(duration / 120000)))).sort((a, b) => a - b).join());
		await plus("evening.wav");
		await tab.locator("#trimmer").waitFor({ timeout: 15000 });
		equal((await page.report()).clips, 0, "clips before a part is picked");
		equal(await buttons(), "In,Out,Add all", "the buttons");
		const strip = await tab.locator("#trimmer .strip").boundingBox();
		await page.click(strip.x + strip.width / 2, strip.y + strip.height / 2);
		await page.key("o");
		await page.until(() => document.querySelector('#trimmer [data-does="all"]:not([hidden])'), "the button that adds all", 5000);
		equal(await buttons(), "In,Out,Add part", "the buttons with a part");
		equal((await tab.locator("#trimmer .strip").boundingBox()).y, strip.y, "where the strip is then");
		await page.press("Add part", "#trimmer");
		await page.until(() => editor.report().clips === 1, "the part", 10000);
		await page.settle();
		equal(Math.abs(Number(await lengths()) - 150) < 4, true, `its length (${await lengths()})`);
		await page.press("Add all", "#trimmer");
		await page.until(() => editor.report().clips === 2, "all of it", 10000);
		await page.settle();
		equal((await lengths()).endsWith(",300"), true, `the lengths (${await lengths()})`);
		await page.key("Escape");
		equal(await tab.locator("#trimmer").isVisible(), false, "the window after Escape");
		await plus("word.wav");
		await page.until(() => editor.report().clips === 3, "the shorter one", 10000);
		equal(await tab.locator("#trimmer").isVisible(), false, "the window for the shorter one");
		await page.pictures("part-of-long", "#trimmer", async (say) => {
			await page.press("Media", "#tabs");
			await plus("evening.wav");
			await tab.locator("#trimmer").waitFor({ timeout: 15000 });
			const { x, y, width, height } = await tab.locator("#trimmer .strip").boundingBox();
			await page.click(x + width / 2, y + height / 2);
			await page.key("o");
			await tab.getByRole("button", { name: say("Add part", "Tambah bagian") }).waitFor();
		});
	});
}
