// What both editors are given: upright projects of 1080x1920 at 30, written as the ops of the editor before this one
// (docs/agent on `main`). A project has slots, one after another; each is a case with the seconds of it that are looked at.
//
//   slot(name, seconds, times, ops, allow)    times and the starts in the ops are counted from the slot
//   allow                                     { share, why }: how many points may be another picture, and why, where the
//                                             usual is not enough

import { FILES, OWN } from "./files.mjs";

const asset = (name) => ({ path: FILES[name][0], type: FILES[name][1], name });
export const slot = (name, seconds, times, ops, allow) => ({ name, seconds, times, ops: [ops].flat(), ...(allow && { allow }) });
/** A clip on a track of its own. `from` and `long` are its seconds. */
const add = (track, type, element) => ({ op: "add", track: { name: track, ...(type && { type }) }, element });
export const clip = (file, { from = 0, long = 2, track = "Over", id = file, ...more } = {}) => add(track, FILES[file][1] === "audio" ? "audio" : "video", { agent_id: id, name: id, asset: asset(file), start: from, duration: long, ...more });
export const text = (words, params = {}, { from = 0, long = 2, track = "Titles", id = "title", ...more } = {}) => add(track, "text", { agent_id: id, name: id, text: words, start: from, duration: long, params, ...more });
export const keys = (path, ...all) => all.map(([time, value, easing]) => ({ path, time, value, ...(easing && { easing }) }));
export const place = (x, y, more) => ({ "transform.positionX": x, "transform.positionY": y, ...more });
export const size = (x, y = x) => ({ "transform.scaleX": x, "transform.scaleY": y });
const LAST = (seconds) => seconds - 1 / 30;

// Captions: words that are said one after another.

const said = (words, long) => words.split(/\s+/).map((word, i, all) => ({ text: word, start: (i * long) / all.length, end: ((i + 1) * long) / all.length }));
export const caption = (words, style = {}, { from = 0, long = 2, track = "Captions", id = "said", marked = [], highlight, params, ...more } = {}) =>
	add(track, "text", { agent_id: id, name: id, start: from, duration: long, caption: { text: words, words: said(words, long).map((word, i) => ({ ...word, ...(marked.includes(i) && { highlight: true }) })), style, ...(highlight && { highlight }) }, ...(params && { params }), ...more });
const LINE = "so this is how we did it";
const ringed = { "stroke.inner.color": "#000000", "stroke.inner.width": 0.08, "stroke.outer.color": "#e02060", "stroke.outer.width": 0.16 };
const shaded = { "shadow.color": "#00c0ff", "shadow.offsetX": 14, "shadow.offsetY": 18, "shadow.blur": 12, "shadow.opacity": 0.9 };
const boxed = { "background.enabled": true, "background.color": "#2040c0", "background.paddingX": 30, "background.paddingY": 16, "background.cornerRadius": 30 };

const captions = [
	slot("plain", 2, [0, 1, LAST(2)], caption(LINE)),
	slot("own-font", 2, [0.9], caption(LINE, { fontFamily: OWN, fontSize: 7 })),
	slot("big-wraps", 2, [0.2, 1.2], caption("everything here has to break into several lines", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 9, lineHeight: 1 })),
	slot("active", 2, [0, 0.5, 1.9], caption(LINE, { fontFamily: "Montserrat", fontWeight: "bold", fontSize: 7 }, { highlight: { color: "#ffd400", scale: 1.15 } })),
	slot("marked", 2, [0.1, 1.5], caption(LINE, { fontFamily: "Anton", fontSize: 8, "caption.highlightColor": "#40ff80", "caption.highlightScale": 1.4 }, { marked: [2, 5] })),
	slot("reveal", 2, [0, 0.05, 0.35, 1, 1.9], caption(LINE, { fontFamily: "Anton", fontSize: 8, "caption.reveal": true, "caption.revealFade": 0.2, "caption.revealPop": 1.5 })),
	slot("rings", 2, [1], caption(LINE, { fontFamily: "Poppins", fontWeight: "bold", fontSize: 8, ...ringed })),
	slot("rings-px", 2, [1], caption(LINE, { fontFamily: "Poppins", fontWeight: "bold", fontSize: 8, ...ringed, "stroke.inner.widthPx": 6, "stroke.outer.widthPx": 22 })),
	slot("shadow", 2, [1], caption(LINE, { fontFamily: OWN, fontSize: 9, ...shaded })),
	slot("rings-shadow", 2, [1], caption(LINE, { fontFamily: OWN, fontSize: 9, ...ringed, ...shaded }, { highlight: { color: "#ffd400" } })),
	slot("box", 2, [1], caption(LINE, { fontFamily: "Poppins", fontWeight: "bold", fontSize: 7, ...boxed })),
	slot("box-line", 2, [0.1, 1], caption("so this is how we did it in the end", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 7, ...boxed, "background.shape": "line" })),
	slot("box-line-reveal", 2, [0.4, 1.2], caption("so this is how we did it in the end", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 7, ...boxed, "background.shape": "line", "caption.reveal": true })),
	slot("box-word", 2, [0.1, 1], caption(LINE, { fontFamily: OWN, fontSize: 8, ...boxed, "background.paddingX": 12, "background.shape": "word" }, { highlight: { color: "#ffd400", scale: 1.2 } })),
	slot("box-clear", 2, [1], caption(LINE, { fontFamily: "Poppins", fontWeight: "bold", fontSize: 7, ...boxed, "background.color": "#ff000080", "background.borderWidth": 6, "background.borderColor": "#ffffff" })),
	slot("narrow", 2, [1], caption(LINE, { fontSize: 7, "caption.maxWidth": 420, "caption.noOrphan": true, textAlign: "left" })),
	slot("no-orphan", 2, [1], caption("one two three four five", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 9, "caption.noOrphan": true })),
	slot("orphan", 2, [1], caption("one two three four five", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 9, "caption.noOrphan": false })),
	slot("word-space", 2, [1], caption(LINE, { fontFamily: "Poppins", fontWeight: "bold", fontSize: 6, "caption.wordSpacing": 0.5, letterSpacing: 4, lineHeight: 1.8 })),
	slot("tight", 2, [1], caption("TWO\nLINES here", { fontFamily: "Anton", fontSize: 14, lineHeight: 0.8, letterSpacing: -2 })),
	slot("no-wrap", 2, [1], caption("longer than the picture is wide by far", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 8, "caption.maxWidth": 0 }), { share: 0.1, why: "no word lies outside of the frame here: what is too wide gets smaller (web/sources/README.md)" }),
	slot("long-word", 2, [1], caption("an unbelievablyhugelongword stays", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 11 }), { share: 0.1, why: "no word lies outside of the frame here: what is too wide gets smaller (web/sources/README.md)" }),
	slot("low-turned", 2, [1], caption(LINE, { fontFamily: "Poppins", fontWeight: "bold", fontSize: 7, ...boxed }, { params: place(120, 560, { "transform.rotate": -12, ...size(1.4) }) })),
	slot("small", 2, [1], caption(LINE, { fontFamily: "Poppins", fontWeight: "bold", fontSize: 2.5, ...ringed })),
	slot("accents", 2, [1], caption("déjà vu, ngga? “Ya!” – 100%", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 8 })),
	slot("kerned", 2, [1], caption("A Yak To AVA y A", { fontFamily: "Arial", fontSize: 8 })),
	slot("letters-and-said", 2, [0.3, 0.9, 1.5], caption("home and nobody", { fontFamily: "Montserrat", fontWeight: "bold", fontSize: 7, ...boxed, "background.shape": "word" }, { highlight: { color: "#ffd400", scale: 1.3 }, animate: { in: { type: "letters-pop", duration: 1.2 } } })),
	slot("emoji", 2, [1], caption("so good 🔥 wow 👍🏽", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 9 })),
	slot("pop-in", 2, [0, 0.1, 0.2, 1.85], caption(LINE, { fontFamily: OWN, fontSize: 9, ...ringed }, { animate: { in: "pop", out: "fade" } })),
	slot("weight", 2, [1], caption(LINE, { fontFamily: "Poppins", fontSize: 8 }), { share: 0.04, why: "only the bold of this font comes along; the plain one is fetched when the project is taken over, where there is a network for it" }),
	slot("made-small", 2, [1], caption("longer than the picture is wide at its own size", { fontFamily: OWN, fontSize: 20, "caption.maxWidth": 2400 }, { params: size(0.35) })),
	slot("trimmed", 2, [0, 0.6, LAST(2)], caption(LINE, { fontFamily: "Poppins", fontWeight: "bold", fontSize: 7 }, { long: 2, highlight: { color: "#ffd400" } })),
	slot("keyed", 2, [0, 0.5, 1.5], caption(LINE, { fontFamily: "Poppins", fontWeight: "bold", fontSize: 6 }, { keyframes: [...keys("fontSize", [0, 4, "ease-in-out"], [2, 9]), ...keys("letterSpacing", [0, 0], [2, 10]), ...keys("color", [0, "#ffffff"], [2, "#ff2020"])] })),
];

// The line at the top that types itself.

const typed = (name, words, params, seconds, times, more) => slot(name, seconds, times, text(words, { "animation.in": "typewriter", "animation.inDuration": 1, ...params }, { long: seconds, ...more }));
const titles = [
	slot("plain", 2, [0, 1, LAST(2)], text("A day out")),
	slot("kerned", 2, [1], text("A Yak\nTo AVA y A", { fontSize: 10 })),
	slot("sizes", 2, [1], [text("Small", { fontSize: 3, ...place(0, -700) }, { id: "a", track: "A" }), text("Middle", { fontSize: 12 }, { id: "b", track: "B" }), text("Big", { fontSize: 40, ...place(0, 500) }, { id: "c", track: "C" })]),
	slot("several-lines", 2, [1], text("Three lines\nthat are not\nas long", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 9, lineHeight: 1.1 })),
	slot("left", 2, [1], text("Three lines\nthat are not\nas long", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 8, textAlign: "left", ...place(-300, 0) })),
	slot("right", 2, [1], text("Three lines\nthat are not\nas long", { fontFamily: OWN, fontSize: 8, textAlign: "right", ...place(300, 0), ...boxed })),
	slot("italic", 2, [1], text("Leaning over", { fontFamily: "Newsreader", fontStyle: "italic", fontSize: 11, textDecoration: "underline" })),
	slot("struck", 2, [1], text("Struck out", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 11, textDecoration: "line-through" })),
	typed("types", "How we got lost in town", { fontFamily: OWN, fontSize: 7, ...place(0, -640) }, 2, [0, 1 / 30, 0.2, 0.5, 0.8, 0.97, 1, 1.5]),
	typed("types-box", "How we got lost\nin the old town", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 7, ...boxed, ...place(0, -600) }, 2, [0, 0.3, 0.7, 1.2]),
	typed("types-box-line", "How we got lost\nin the old town", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 7, ...boxed, "background.shape": "line", ...place(0, -600) }, 2, [0, 0.3, 0.7, 1.2]),
	...["letters", "words", "letters-pop", "words-pop"].flatMap((kind) => ["line", "word"].map((shape) => slot(`box-${shape}-${kind}`, 1, [1 / 30, 0.1, 0.3, 0.5, 0.7, 0.9], text("Here they\ncome one by one", { fontFamily: OWN, fontSize: 7, ...boxed, "background.shape": shape }, { long: 1, animate: { in: { type: kind, duration: 0.9 } } }), shape === "line" && { share: 0.008, why: "the right edge of a line's box is up to a twentieth of the width elsewhere while the later words come in: how it goes there was not found out" }))),
	typed("types-left", "How we got lost\nin the old town", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 7, textAlign: "left", ...place(-400, -600) }, 2, [0.3, 0.7]),
	typed("types-out", "Typed and gone", { fontFamily: OWN, fontSize: 9, "animation.out": "typewriter", "animation.outDuration": 0.6 }, 2, [0.5, 1.45, 1.6, 1.8, LAST(2)]),
	typed("types-short", "Hi", { fontSize: 15, "animation.inDuration": 0.4 }, 1, [0, 0.1, 0.25, 0.5]),
	typed("types-long", "This one goes on and on, over several rows, for as long as it takes", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 6, "fit.width": 800, "animation.inDuration": 1.5 }, 2, [0.4, 0.9, 1.4, 1.8]),
	slot("cut-off", 2, [1], text("Over the side", { fontFamily: OWN, fontSize: 18, ...place(430, -860) })),
	slot("turned", 2, [1], text("Turned\nround", { fontFamily: OWN, fontSize: 12, "transform.rotate": 90, ...boxed })),
	slot("mirrored", 2, [1], text("Mirror", { fontFamily: OWN, fontSize: 14, ...size(-1.2, 0.6) })),
	slot("fit", 2, [1], text("This has to fit in a room of its own", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 12, "fit.width": 700, "fit.lines": 2 }), { share: 0.07, why: "a text that is too long at half its size gets more rows, so that none runs out of its room (web/sources/README.md)" }),
	...["fade", "pop", "impact", "push", "blur", "letters", "words", "letters-pop", "words-pop", "letters-blur", "words-blur", "scramble", "write-on"].map((kind) =>
		slot(`in-${kind}`, 1.5, kind === "scramble" ? [0.95] : [0, 0.1, 0.25, 0.6], text("Coming in now", { fontFamily: OWN, fontSize: 11 }, { long: 1.5, animate: { in: { type: kind, duration: kind === "write-on" ? 1.4 : 0.9 } } }), kind === "write-on" && { share: 0.01, why: "the pen of the new one goes another way around some letters" }),
	),
	...["fade", "fall", "dissolve", "letters", "words", "letters-pop", "letters-blur", "write-on"].map((kind) =>
		slot(`out-${kind}`, 1.5, [0.7, 0.9, 1.2, LAST(1.5)], text("Going out now", { fontFamily: OWN, fontSize: 11 }, { long: 1.5, animate: { out: { type: kind, duration: 0.8 } } }), kind === "write-on" && { share: 0.01, why: "as in-write-on" }),
	),
];

// Pictures and muted films over the film, with keyframes and curves.

const EASINGS = ["linear", "ease", "ease-in", "ease-out", "ease-in-out", "out-back", "bounce", [0.2, 1.4, 0.6, 1]];
const overlays = [
	slot("film", 2, [0, 1 / 30, 1, LAST(2)], clip("film", { trimStart: 1.5 })),
	slot("film-tall", 2, [0, 1, LAST(2)], clip("tall", { trimStart: 0.1 })),
	slot("film-main", 2, [0, 1], clip("film", { track: "Main" })),
	slot("photo-main", 2, [1], clip("photo", { track: "Main" })),
	slot("picture", 2, [1], clip("photo")),
	slot("card", 2, [1], clip("card")),
	slot("sticker", 2, [1], [clip("film", { track: "Main" }), clip("sticker", { params: { ...size(0.4), ...place(200, -500) } })]),
	slot("small", 2, [1], clip("photo", { params: { ...size(0.05), ...place(-400, 800) } })),
	slot("large", 2, [1], clip("photo", { params: { ...size(6), ...place(900, -400) } })),
	slot("stretched", 2, [1], clip("card", { params: size(0.8, 0.3) })),
	slot("mirrored", 2, [1], clip("card", { params: size(-0.7, 0.7) })),
	slot("upside-down", 2, [1], clip("card", { params: size(0.7, -0.7) })),
	slot("turned", 2, [1], clip("card", { params: { ...size(0.6), "transform.rotate": 33, ...place(200, 300) } })),
	slot("turned-far", 2, [1], clip("card", { params: { ...size(0.6), "transform.rotate": -450 } })),
	slot("half-outside", 2, [1], clip("card", { params: { ...size(0.8), ...place(-540, 960) } })),
	slot("outside", 2, [1], clip("card", { params: { ...size(0.3), ...place(2000, 0) } })),
	slot("half-seen", 2, [1], [clip("film", { track: "Main" }), clip("card", { params: { ...size(0.7), opacity: 0.5 } })]),
	slot("keyed-place", 2, [0, 0.3, 0.5, 1, 1.5, LAST(2)], clip("card", { params: size(0.4), keyframes: [...keys("transform.positionX", [0, -700, "ease-in-out"], [1, 300, "ease-out"], [2, 0]), ...keys("transform.positionY", [0, 0, "ease-in"], [2, 700])] })),
	slot("keyed-size", 2, [0, 0.25, 0.9, 1.9], clip("photo", { keyframes: [...keys("transform.scaleX", [0, 0.1, "out-back"], [1, 1], [2, 2]), ...keys("transform.scaleY", [0, 0.1, "out-back"], [1, 1], [2, 0.5])] })),
	slot("keyed-turn", 2, [0, 0.4, 1.1, 1.9], clip("card", { params: size(0.5), keyframes: keys("transform.rotate", [0, 0, "ease-in-out"], [1.2, 370], [2, 180]) })),
	slot("keyed-late", 2, [0, 0.49, 0.6, 1.6], clip("card", { keyframes: [...keys("scale", [0.5, 0.3, "ease"], [1.5, 0.8]), ...keys("opacity", [0.5, 0.2], [1, 1])] })),
	...EASINGS.map((easing) => slot(`curve-${Array.isArray(easing) ? "own" : easing}`, 1, [0.1, 0.35, 0.6, 0.85], clip("sticker", { long: 1, params: size(0.3), keyframes: [...keys("transform.positionY", [0, -700, easing], [1, 700]), ...keys("transform.positionX", [0, -300], [1, 300])] }))),
	slot("hold", 1, [0.45, 0.5, 0.9], clip("sticker", { long: 1, params: size(0.3), keyframes: [{ path: "transform.positionY", time: 0, value: -500, interpolation: "hold" }, { path: "transform.positionY", time: 0.5, value: 500, interpolation: "hold" }, { path: "transform.positionY", time: 1, value: 0 }] })),
	slot("sway", 2, [0.3, 1.1, 1.8], clip("card", { params: size(0.4), rules: { "transform.positionY": { kind: "sway", amount: 200, seconds: 1.5 }, "transform.rotate": { kind: "sway", amount: 20, seconds: 2 } } })),
	slot("wiggle", 2, [0.3, 1.1, 1.8], clip("card", { params: size(0.4), rules: { "transform.positionY": { kind: "wiggle", amount: 200, perSecond: 2, seed: 7 } } })),
	slot("loop-spring", 2, [0.3, 1.1, 1.8], clip("card", { params: size(0.3), keyframes: [...keys("transform.positionY", [0, -400], [0.5, 400]), ...keys("transform.positionX", [0, -300], [0.5, 200])], rules: { "transform.positionY": { kind: "loop", mode: "mirror" }, "transform.positionX": { kind: "spring", past: 0.4, settle: 0.6 } } })),
	slot("sizes-over", 2, [1], clip("sticker", { params: size(0.5), animate: { in: "pop", out: "fall" } })),
	slot("comes", 2, [0, 0.1, 0.2, 1.6, 1.9], clip("card", { params: size(0.5), animate: { in: "pop", out: "fall" } })),
	slot("comes-impact", 2, [0, 0.1, 0.2, 1.6, 1.9], clip("card", { params: size(0.5), animate: { in: "impact", out: "dissolve" } })),
	slot("comes-blur", 2, [0, 0.1, 0.3, 1.8], clip("card", { params: size(0.5), animate: { in: "blur", out: "fade" } })),
	slot("comes-push", 2, [0, 0.5, 0.95], clip("card", { params: size(0.5), animate: { in: "push" } })),
	slot("fades", 2, [0, 0.1, 0.25, 1.75, LAST(2)], clip("film", { animate: { in: { type: "fade", duration: 0.5 }, out: { type: "fade", duration: 0.5 } } })),
	slot("fast", 2, [0, 0.5, 1.9], clip("film", { speed: 2.5 })),
	slot("slow", 2, [0, 0.5, 1.9], clip("film", { speed: 0.3, trimStart: 2 })),
	slot("ramp", 2, [0, 0.5, 1, 1.9], clip("film", { trimStart: 1, speed: [{ at: 1, rate: 1 }, { at: 2, rate: 3 }, { at: 4, rate: 0.5 }] })),
	slot("attached", 2, [0, 0.9, 1.9], [clip("photo", { params: size(0.6), keyframes: [...keys("transform.positionX", [0, -200], [2, 200]), ...keys("transform.rotate", [0, 0], [2, 45])] }), clip("sticker", { track: "On it", params: { ...size(0.2), ...place(100, -100) }, attachTo: "photo" })]),
	slot("blends", 2, [1], [clip("film", { track: "Main" }), ...["multiply", "screen", "overlay", "difference"].map((blendMode, i) => clip("card", { track: `B${i}`, id: blendMode, params: { ...size(0.25), ...place(-400 + i * 260, 0), blendMode } }))]),
	slot("masks", 2, [1], [clip("photo", { params: { ...size(0.9), ...place(0, -500) }, masks: [{ type: "ellipse", params: { width: 0.6, height: 0.8, feather: 0 } }] }), clip("card", { track: "Two", params: { ...size(0.5), ...place(0, 400), "transform.rotate": 20 }, masks: [{ type: "rectangle", params: { centerX: 0.1, centerY: -0.1, width: 0.7, height: 0.5, feather: 20, rotation: 15 } }] })]),
	slot("box", 2, [1], clip("photo", { params: { "box.shape": 1, "box.fit": "cover" } })),
	slot("line-around", 2, [1], clip("photo", { params: size(0.8), masks: [{ type: "rectangle", params: { width: 0.8, height: 0.8, strokeWidth: 12, strokeColor: "#ffffff" } }] })),
];

// Motion blur: what moves fast, what turns and what grows.

const fast = { motionBlur: true };
const blur = [
	slot("across", 1, [0.2, 0.5, 0.8], clip("card", { long: 1, params: { ...fast, ...size(0.3) }, keyframes: keys("transform.positionX", [0, -2000], [1, 2000]) })),
	slot("in-pop", 1, [0, 0.05, 0.1, 0.2], clip("card", { long: 1, params: { ...fast, ...size(0.6) }, animate: { in: "impact" } })),
	slot("turns", 1, [0.2, 0.5], clip("card", { long: 1, params: { ...fast, ...size(0.5) }, keyframes: keys("transform.rotate", [0, 0], [1, 1080]) })),
	slot("grows", 1, [0.2, 0.5], clip("sticker", { long: 1, params: fast, keyframes: keys("scale", [0, 0.1], [1, 4]) })),
	slot("text", 1, [0.1, 0.3, 0.9], text("FLY IN", { ...fast, fontFamily: OWN, fontSize: 16 }, { long: 1, keyframes: keys("transform.positionY", [0, -1400, "ease-out"], [0.6, 0]) })),
	slot("fades-too", 1, [0.1, 0.2], clip("card", { long: 1, params: { ...fast, ...size(0.4) }, keyframes: [...keys("transform.positionY", [0, 1500], [0.4, 0]), ...keys("opacity", [0, 0], [0.4, 1])] })),
	slot("film", 1, [0.3], clip("film", { long: 1, params: { ...fast, ...size(0.5) }, keyframes: keys("transform.positionY", [0, -1200], [1, 1200]) })),
	slot("still", 1, [0.5], clip("card", { long: 1, params: fast })),
	slot("first-and-last", 1, [0, LAST(1)], clip("card", { long: 1, params: { ...fast, ...size(0.3) }, keyframes: keys("transform.positionX", [0, -400], [1, 2400]) })),
];

// Blur and other effects, as a layer and on a clip.

const layer = (effect, effectParams, { from = 0, long = 2, id = effect, ...more } = {}) => add("Looks", "effect", { agent_id: id, name: id, effect, effectParams, start: from, duration: long, ...more });
const under = () => [clip("tall", { track: "Main", id: "under" })];
const on = (type, params, more = {}) => clip("photo", { track: "Main", effects: [{ type, params }], ...more });
/** Measured on a white square: 0.11 and 0.36 pixels for each step across and down there, 0.2 both ways here. */
const BLURS = "a blur is as wide across as down here; in the older editor an upright picture is blurred three times as far down as across, by as much in the mean";
const effects = [
	...[1, 10, 30, 60, 100].map((intensity) => slot(`blur-layer-${intensity}`, 2, [1], [...under(), layer("blur", { intensity })], { share: 0.006, why: BLURS })),
	...[5, 50, 100].map((intensity) => slot(`blur-clip-${intensity}`, 2, [1], on("blur", { intensity }, { params: size(0.6) }))),
	slot("blur-text", 2, [1], text("Soft words", { fontFamily: OWN, fontSize: 14 }, { effects: [{ type: "blur", params: { intensity: 30 } }] })),
	slot("blur-keyed", 2, [0, 0.5, 1.5], [...under(), layer("blur", { intensity: 0 }, { keyframes: keys("intensity", [0, 80, "ease-out"], [1.5, 0]) })], { share: 0.006, why: BLURS }),
	slot("blur-part-time", 2, [0.4, 0.6, 1.6], [...under(), layer("blur", { intensity: 50 }, { from: 0.5, long: 1 })]),
	slot("blur-half-seen", 2, [1], [...under(), layer("blur", { intensity: 60 }, { params: { opacity: 0.5 } })]),
	slot("zoom", 2, [0, 0.1, 1], [...under(), layer("zoom", { amount: 180, centerX: 30, centerY: 70, ease: 0.3 })]),
	slot("color", 2, [1], [...under(), layer("color-adjust", { brightness: 20, contrast: 30, saturation: -40, temperature: 50, tint: -20 })]),
	slot("sharpen", 2, [1], [...under(), layer("sharpen", { intensity: 80, radius: 3 })]),
	slot("glow", 2, [1], [...under(), layer("glow", { intensity: 80, radius: 40, threshold: 40 })]),
	slot("vignette", 2, [1], [...under(), layer("vignette", { intensity: 80, size: 60 })]),
	slot("black-white", 2, [1], [...under(), layer("black-white", { intensity: 100, contrast: 30 })]),
	slot("rgb-split", 2, [1], [...under(), layer("rgb-split", { distance: 60, angle: 30 })]),
	slot("pixelate", 2, [1], [...under(), layer("pixelate", { size: 60 })]),
	slot("mirror", 2, [1], [...under(), layer("mirror", { side: "left", position: 40 })]),
	slot("outline", 2, [1], clip("sticker", { params: size(0.5), effects: [{ type: "outline", params: { width: 30, color: "#00ffff" } }] })),
	slot("outline-text", 2, [1], text("Line", { fontFamily: OWN, fontSize: 16 }, { effects: [{ type: "outline", params: { width: 12, color: "#ff00ff" } }] })),
];

// Cuts: a flash and the others, with the curve of their own.

const cut = (type, more = {}, times = [0.7, 0.9, 1, 1 + 1 / 30, 1.1, 1.25, 1.4, 1.45, 1.5]) =>
	slot(type + (more.name ?? ""), 2, times, [clip("film", { track: "Main", id: "one", long: 1 }), clip("tall", { track: "Main", id: "two", from: 1, long: 1, trimStart: 3 }), { op: "transition", match: { agentId: "two" }, type, duration: 0.5, ...more.op }], /burn/.test(type) && { share: 0.6, why: "its patches and its light come from noise of our own, at the same pace" });
const cuts = [
	cut("flash"),
	cut("flash", { name: "-short", op: { duration: 0.2 } }, [0.87, 0.93, 1 - 1 / 30, 1, 1.03, 1.1]),
	cut("flash", { name: "-curve", op: { easing: "ease-in-out", color: "#ffd0d0" } }),
	cut("dip"),
	cut("crossfade"),
	cut("slide-left", { op: { easing: "ease-in-out" } }),
	cut("slide-up"),
	cut("whip", { op: { easing: "ease-in-out" } }),
	cut("blur"),
	cut("zoom-in"),
	cut("zoom-out"),
	cut("spin"),
	...["wipe", "circle", "cross-zoom", "glitch", "film-burn", "warp", "pixelize", "ripple", "burn", "cube"].map((type) => cut(type, {}, [1, 1 + 1 / 30, 1.1, 1.25, 1.4, 1.45, 1.5])),
	slot("flash-first", 1, [0, 0.1, 0.3], [clip("film", { track: "Main", long: 1 }), { op: "transition", match: { agentId: "film" }, type: "flash" }]),
];

// Shapes and a clip made of clips.

export const drawn = (definitionId, params, { from = 0, long = 2, track = "Shapes", id = definitionId, place: at = {}, ...more } = {}) => add(track, "graphic", { agent_id: id, name: id, graphic: { definitionId, params }, start: from, duration: long, params: at, ...more });
const inside = (elements, { track = "Main", from = 0, long = 2, ...more } = {}) => ({ op: "compound", agent_id: "group", name: "Group", start: from, duration: long, track: { name: track, type: "video" }, ...more, elements });
const part = (op) => ({ ...op.element, track: op.track });
const filled = drawn("arrow", { stroke: "#ff4040", strokeWidth: 20, headStyle: "triangle", headSize: 30 }, { place: size(0.8, 0.5), keyframes: keys("drawProgress", [0, 0], [0.5, 1]) });
const shapes = [
	slot("rectangle", 2, [1], drawn("rectangle", { fill: "#e04040", stroke: "#ffffff", strokeWidth: 12, cornerRadius: 20 }, { place: size(1.2, 0.4) })),
	slot("ellipse", 2, [1], drawn("ellipse", { fill: "#40e040" }, { place: { ...size(0.5), opacity: 0.6, "transform.rotate": 30 } })),
	slot("rectangle-round", 2, [1], drawn("rectangle", { fill: "#e04040", stroke: "#ffffff", strokeWidth: 30, cornerRadius: 30 }, { place: size(0.9, 0.3) })),
	...["inside", "outside"].map((strokeAlign) => slot(`rectangle-line-${strokeAlign}`, 2, [1], drawn("rectangle", { fill: "#e04040", stroke: "#ffffff", strokeWidth: 40, strokeAlign }, { place: size(0.5) }))),
	slot("polygon", 2, [1], drawn("polygon", { fill: "#e04040", sides: 6, cornerRadius: 20 }, { place: size(0.8, 0.5) })),
	slot("star", 2, [1], drawn("star", { fill: "#ffd400" })),
	slot("star-deep", 2, [1], drawn("star", { fill: "#ffd400", points: 7, depth: 80 })),
	slot("star-flat", 2, [1], drawn("star", { fill: "#ffd400", depth: 15 })),
	slot("morph", 2, [1], drawn("rectangle", { fill: "#ffd400", morphTo: "star", morph: 0.5 }, { place: size(0.8) })),
	slot("arrow", 2, [0.1, 0.2, 0.3, 0.4, 0.45, 1], drawn("arrow", { stroke: "#ff4040", strokeWidth: 20 }, { keyframes: keys("drawProgress", [0, 0], [0.5, 1]) })),
	slot("arrow-filled-begins", 2, [0.1, 0.2, 0.3], filled),
	slot("arrow-filled", 2, [0.4, 1], filled, { share: 0.01, why: "the head is filled here; in the older editor one of its sides is missing" }),
	slot("line", 2, [0.2, 1], drawn("line", { stroke: "#ff4040", strokeWidth: 20, dash: 40 }, { place: { ...size(0.8), "transform.rotate": 40 }, keyframes: keys("drawProgress", [0, 0], [0.5, 1]) })),
	slot("path", 2, [0.2, 1], drawn("path", { stroke: "#ff4040", strokeWidth: 10, d: "M 10 80 C 30 10 70 10 90 80" }, { keyframes: keys("drawProgress", [0, 0], [0.5, 1]) })),
	slot("group", 2, [0, 1, 1.9], inside([part(clip("film", { track: "Film" })), part(text("Inside", { fontFamily: OWN, fontSize: 14 }, { animate: { in: "pop" } })), part(clip("sticker", { track: "On", params: { ...size(0.3), ...place(300, 300) } }))])),
	slot("group-turned", 2, [1], inside([part(clip("film", { track: "Film" })), part(text("Inside", { fontFamily: OWN, fontSize: 14 }))], { track: "Over", params: { ...size(0.5), "transform.rotate": 20, opacity: 0.7, ...place(100, 200) } })),
	slot("group-blurred", 2, [0.3], inside([part(clip("card", { track: "Film", params: { ...size(0.3), ...fast }, keyframes: keys("transform.positionX", [0, -900], [1, 900]) }))])),
	slot("group-moves", 2, [0.3, 1.5], inside([part(clip("card", { track: "Film" }))], { params: size(0.5), keyframes: keys("transform.positionY", [0, -600, "ease-in-out"], [2, 600]) })),
];

// 3D: scenes with models that act, letters, lights and a camera with keyframes; and a model and letters by themselves.

const model = (file, params = {}, own = {}, more = {}) => ({ ...part(clip(file, { track: more.id ?? file, ...more, params })), model3d: { params: own } });
const spot = (x, y, z, more) => ({ "transform.positionX": x, "transform.positionY": y, "transform.positionZ": z, ...more });
const thing = (kind, id, params, at = {}, more = {}) => part(drawn(kind, params, { id, track: id, place: at, ...more }));
const floor = thing("ground3d", "floor", { groundShow: "color", groundColor: "#9098a8" }, spot(0, 500, 0));
const sun = thing("light3d", "sun", { lightIntensity: 3, lightColor: "#ffe8c8", lightShadow: true }, spot(-500, -700, 500));
const dim = thing("light3d", "dim", { lightKind: "ambient", lightIntensity: 0.6 });
const camera = (params, more) => thing("camera3d", "camera", { cameraElevation: 10, cameraOrbit: -15, cameraDistance: 4.5, ...params }, {}, more);
const solid = (words, params, at = {}, more = {}) => part(text(words, { fontFamily: OWN, fontSize: 14, color: "#ffd24a", "text3d.enabled": true, "text3d.depth": 40, "text3d.sideColor": "#a8452a", ...params, ...at }, { id: "solid", track: "Solid", ...more }));
/** One of these by itself, not in a scene. */
const alone = ({ track: own, ...element }) => ({ op: "add", track: own, element });
const scene = (...elements) => inside(elements, { space: "3d" });
const acting = { keyframes: [...keys("part.ArmR.rotationX", [0, 0, "ease-in-out"], [0.6, -150], [1.4, -60]), ...keys("part.Head.rotationY", [0, -30], [1, 40]), ...keys("part.Chest.rotationY", [0, 0], [1, 25]), ...keys("part.LegL.rotationX", [0, 0], [0.5, -50])] };
const space = [
	slot("model", 2, [0, 1], alone(model("dice", {}, { cameraOrbit: 35, cameraElevation: 25, modelScale: 0.8 }))),
	slot("person", 2, [0, 0.5, 1.5], alone({ ...model("person"), ...acting })),
	slot("letters", 2, [1], alone(solid("Game\nover", { rotationY: 26, rotationX: 6 }))),
	slot("usual", 2, [1], scene(model("person"), model("dice", spot(300, 300, 0, size(0.3))))),
	slot("acts", 2, [0, 0.3, 0.6, 1.5, LAST(2)], scene(floor, { ...model("person", spot(-100, 0, 0)), ...acting }, model("dice", spot(330, 380, 60, size(0.25)), { rotationY: 35 }), sun, dim, camera())),
	slot("words", 2, [0, 1], scene(floor, solid("LOST", {}, spot(0, -300, -100, { "transform.rotateY": 20 })), model("person", spot(0, 100, 0, size(0.8))), sun, dim, camera())),
	slot("words-flat", 2, [1], scene(floor, part(text("flat\nwords", { fontFamily: "Poppins", fontWeight: "bold", fontSize: 12, ...spot(0, -100, 0, { "transform.rotateY": -25 }) })), sun, dim, camera())),
	slot("camera-moves", 2, [0, 0.5, 1, 1.7], scene(floor, model("person"), solid("HERE", {}, spot(0, -650, 0)), sun, dim, camera({}, { keyframes: [...keys("cameraOrbit", [0, -60, "ease-in-out"], [2, 50]), ...keys("cameraDistance", [0, 7, "ease-out"], [1.5, 3]), ...keys("cameraElevation", [0, 2], [2, 30])] }))),
	slot("camera-cuts", 2, [0.9, 1, 1.5], scene(floor, model("person"), sun, dim, camera({}, { long: 1 }), thing("camera3d", "second", { cameraOrbit: 70, cameraDistance: 2.5, cameraElevation: 20 }, {}, { from: 1, long: 1 }))),
	slot("camera-target", 2, [1], scene(floor, model("person"), sun, dim, thing("camera3d", "camera", { cameraFov: 25, cameraRoll: 12, cameraOrbit: 20 }, spot(150, -250, 100)))),
	slot("lamps", 2, [1], scene(floor, model("person"), thing("light3d", "red", { lightKind: "point", lightColor: "#ff4020", lightIntensity: 3 }, spot(-400, -200, 300)), thing("light3d", "spot", { lightKind: "spot", lightIntensity: 5, lightAngle: 40, lightShadow: true }, spot(200, -700, 400)), dim, camera())),
	slot("lamp-keyed", 2, [0, 1, 1.9], scene(floor, model("person"), thing("light3d", "sun", { lightColor: "#ffffff", lightShadow: true }, spot(-500, -700, 500), { keyframes: [...keys("lightIntensity", [0, 0], [2, 4]), ...keys("transform.positionX", [0, -900], [2, 900])] }), dim, camera())),
	slot("film-in-it", 2, [0, 1], scene(floor, part(clip("film", { track: "Screen", params: spot(0, -200, -400, { "transform.rotateY": 15 }) })), model("person"), sun, dim, camera())),
	slot("moves-in-it", 2, [0.3, 1.2], scene(floor, { ...model("person"), keyframes: [...keys("transform.positionX", [0, -500, "ease-in-out"], [2, 500]), ...keys("transform.rotateY", [0, 90], [2, 0]), ...keys("transform.positionZ", [0, -400], [2, 300])] }, sun, dim, camera())),
	slot("blurs", 2, [0.3], scene(floor, { ...model("dice", { ...size(0.5), ...fast }), keyframes: keys("transform.positionX", [0, -900], [0.6, 900]) }, sun, dim, camera())),
	slot("crane", 2, [0.5, 1.7], scene(floor, model("crane"), sun, dim, camera())),
	slot("lens", 2, [1], scene(floor, model("person"), sun, dim, camera({ cameraBlur: 45, cameraGlow: 30, cameraCorners: 80, cameraTone: "film" }))),
	slot("seen-in-part", 2, [1], [clip("film", { track: "Main", id: "under" }), { ...scene(model("person"), sun, dim, camera()), track: { name: "Over", type: "video" }, params: { ...size(0.5), opacity: 0.6, ...place(200, 300) } }]),
];

// All of it together, as a short has it.

const together = [
	slot("short", 8, [0, 0.4, 1, 1.9, 2, 2.1, 3, 3.95, 4, 4.3, 5, 6.5, LAST(8)], [
		clip("tall", { track: "Main", id: "one", long: 2, sourceAudio: true }),
		clip("film", { track: "Main", id: "two", from: 2, long: 2, trimStart: 4, params: size(3.2), sourceAudio: true }),
		{ ...scene(floor, { ...model("person", {}, {}, { long: 2 }), ...acting }, solid("LOST", {}, spot(0, -560, 0), { long: 2 }), sun, dim, camera({}, { long: 2, keyframes: keys("cameraOrbit", [0, -40, "ease-in-out"], [2, 40]) })), start: 4 },
		clip("photo", { track: "Main", id: "four", from: 6, long: 2, params: size(2.2), keyframes: keys("scale", [0, 1, "ease-in-out"], [2, 1.3]) }),
		{ op: "transition", match: { agentId: "two" }, type: "flash", duration: 0.3 },
		clip("card", { track: "Over", from: 2.5, long: 1.2, params: { ...size(0.4), ...fast }, keyframes: [...keys("transform.positionX", [0, 900, "ease-out"], [0.4, 200]), ...keys("transform.rotate", [0, 40, "ease-out"], [0.4, -6])] }),
		layer("blur", { intensity: 0 }, { from: 6, long: 2, keyframes: keys("intensity", [0, 0], [1, 60]) }),
		text("How we got lost in town", { fontFamily: OWN, fontSize: 6, ...place(0, -700), ...boxed, "animation.in": "typewriter", "animation.inDuration": 1.5 }, { long: 8 }),
		...["so this is how", "we got lost there", "in the old town", "and never came back"].map((line, i) => caption(line, { fontFamily: OWN, fontSize: 7, ...ringed, ...shaded }, { from: i * 2, id: `said-${i}`, highlight: { color: "#ffd400", scale: 1.1 }, params: place(0, 480) })),
		clip("voice", { track: "Voice", long: 8, params: { volume: -3 } }),
		clip("song", { track: "Music", long: 8, params: { volume: -18, fadeIn: 1, fadeOut: 2 } }),
		clip("hit", { track: "Hits", from: 2, long: 1, params: { volume: -8 } }),
	]),
];

// What a project says of all its clips: what lies behind them, and how long the shutter is open.

const ground = [
	slot("film", 2, [0, 1], clip("film", { track: "Main" })),
	slot("film-small", 2, [1], clip("film", { track: "Main", params: { ...size(0.5), ...place(100, 300) } })),
	slot("moves", 2, [0.5, 1.5], clip("photo", { track: "Main", params: size(0.5), keyframes: keys("transform.positionX", [0, -400], [2, 400]) })),
	slot("nothing-on-main", 2, [1], clip("card", { params: size(0.5) })),
	slot("text", 2, [1], [clip("photo", { track: "Main" }), text("Over it", { fontFamily: OWN, fontSize: 12 })]),
	slot("group", 2, [1], inside([part(clip("film", { track: "Main" })), part(text("Inside", { fontFamily: OWN, fontSize: 14 }))])),
	slot("group-late", 2, [1], { ...inside([part(clip("film", { track: "Main", long: 4 })), part(text("Inside", { fontFamily: OWN, fontSize: 14 }))]), trimStart: 0.5 }),
	slot("group-other-track", 2, [1], inside([part(clip("film", { track: "Film", params: size(0.6) }))])),
	slot("space", 2, [1], scene(part(clip("film", { track: "Main" })), model("dice", spot(0, 500, 200, size(0.3))))),
	slot("turned", 2, [1], clip("film", { track: "Main", params: { "transform.rotate": 30, opacity: 0.6 } })),
	slot("cut", 2, [0.9, 1, 1.1, 1.3], [clip("film", { track: "Main", id: "one", long: 1 }), clip("photo", { track: "Main", id: "two", from: 1, long: 1 }), { op: "transition", match: { agentId: "two" }, type: "crossfade", duration: 0.5 }]),
];

// Anything at once, by chance, and the same each time. SEED=2 makes others.

let chance = Number(process.env.SEED ?? 1) * 7919;
const dice = () => {
	chance = (Math.imul(chance, 1103515245) + 12345) & 0x7fffffff;
	return (chance >> 8) / 0x800000;
};
const some = (low, high, digits = 2) => Number((low + (high - low) * dice()).toFixed(digits));
const oneOf = (...all) => all[Math.floor(dice() * all.length)];
const maybe = (share, made) => (dice() < share ? made() : {});
const paint = () => `#${Math.floor(dice() * 0xffffff).toString(16).padStart(6, "0")}`;
const FONTS = [{ fontFamily: OWN }, { fontFamily: "Poppins", fontWeight: "bold" }, { fontFamily: "Montserrat", fontWeight: "bold" }, { fontFamily: "Anton" }, { fontFamily: "Bebas Neue" }, { fontFamily: "Arial" }];
const WORDS = "the night we lost our way home and nobody had told them that a door was open until morning came".split(" ");
const styled = () => ({
	...oneOf(...FONTS), fontSize: some(3, 9), color: paint(), lineHeight: some(0.9, 1.6), ...maybe(0.4, () => ({ letterSpacing: some(-3, 12, 0) })), ...maybe(0.3, () => ({ textAlign: oneOf("left", "right") })), ...maybe(0.3, () => ({ textCase: oneOf("upper", "lower") })),
	...maybe(0.5, () => ({ "stroke.inner.color": paint(), "stroke.inner.width": some(0.02, 0.12), "stroke.outer.color": paint(), "stroke.outer.width": some(0.12, 0.25) })),
	...maybe(0.5, () => ({ "shadow.color": paint(), "shadow.offsetX": some(-30, 30, 0), "shadow.offsetY": some(-30, 30, 0), "shadow.blur": some(0, 40, 0), "shadow.opacity": some(0.2, 1) })),
	...maybe(0.5, () => ({ "background.enabled": true, "background.color": paint(), "background.shape": oneOf("block", "line", "word"), "background.paddingX": some(0, 60, 0), "background.paddingY": some(0, 40, 0), "background.cornerRadius": some(0, 100, 0), "background.borderWidth": oneOf(0, 0, some(1, 12, 0)), "background.borderColor": paint(), "background.offsetX": some(-20, 20, 0), "background.offsetY": some(-20, 20, 0) })),
});
const spoken = () => {
	const from = Math.floor(dice() * 10);
	const line = WORDS.slice(from, from + 3 + Math.floor(dice() * 6)).join(" ");
	return caption(line, { ...styled(), "caption.maxWidth": oneOf(810, some(500, 950, 0)), "caption.noOrphan": dice() < 0.5, ...maybe(0.3, () => ({ "caption.wordSpacing": some(0, 0.5) })), ...maybe(0.4, () => ({ "caption.reveal": true, "caption.revealFade": some(0, 0.4), "caption.revealPop": some(0.5, 1.8) })), ...maybe(0.4, () => ({ "caption.highlightScale": some(1, 1.8), "caption.highlightColor": paint() })) }, {
		marked: [Math.floor(dice() * 4)], ...maybe(0.5, () => ({ highlight: { color: paint(), scale: some(1, 1.4) } })), params: { ...place(some(-60, 60, 0), some(-500, 500, 0)), "transform.rotate": oneOf(0, 0, some(-30, 30)), opacity: oneOf(1, 1, some(0.3, 1)), ...size(oneOf(1, some(0.4, 1.3))) },
		...maybe(0.4, () => ({ animate: { in: { type: oneOf("fade", "pop", "blur", "letters", "words", "typewriter", "words-pop"), duration: some(0.2, 1) } } })),
	});
};
const MOVES = { "transform.positionX": [-900, 900], "transform.positionY": [-1300, 1300], "transform.rotate": [-200, 200], "transform.scaleX": [0.1, 1.5], "transform.scaleY": [0.1, 1.5], opacity: [0, 1] };
const moved = (i) => {
	const move = ([path, [low, high]]) => keys(path, [0, some(low, high), oneOf(...EASINGS.filter((e) => e !== "bounce"))], [some(0.6, 1.2), some(low, high), oneOf(...EASINGS.filter((e) => e !== "bounce"))], [2, some(low, high)]);
	return clip(oneOf("photo", "card", "sticker", "film", "tall"), {
		track: `Over ${i}`, id: `clip-${i}`, params: { ...size(some(0.2, 0.9)), ...place(some(-400, 400, 0), some(-700, 700, 0)), "transform.rotate": some(-60, 60), ...maybe(0.3, () => fast), ...maybe(0.3, () => ({ blendMode: oneOf("multiply", "screen", "overlay", "lighten", "soft-light") })) },
		keyframes: Object.entries(MOVES).filter(() => dice() < 0.4).flatMap(move),
		...maybe(0.3, () => ({ effects: [{ type: "blur", params: { intensity: some(2, 60, 0) } }] })),
		...maybe(0.3, () => ({ masks: [{ type: oneOf("rectangle", "ellipse", "diamond", "heart"), params: { width: some(0.3, 0.9), height: some(0.3, 0.9), feather: some(0, 60, 0), rotation: some(0, 360, 0), strokeWidth: oneOf(0, some(4, 30, 0)), strokeColor: paint() } }] })),
		...maybe(0.3, () => ({ animate: { in: oneOf("fade", "pop", "impact", "blur"), out: oneOf("fade", "fall", "dissolve") } })),
	});
};
const random = Array.from({ length: 24 }, (_, i) => slot(`${i + 1}`, 2, [0, 0.3, 1.1, LAST(2)], i % 2 ? [clip("film", { track: "Main", params: { ...size(3.2), opacity: 0.4 } }), moved(1), moved(2)] : spoken(), i % 2 && { share: 0.004, why: BLURS }));

// Sound. Nothing is looked at; `heard` are the stretches whose loudness is compared.

export const sound = (name, seconds, ops, allow) => ({ ...slot(name, seconds, [], ops, allow), heard: true });
const sounds = [
	sound("plain", 2, clip("voice", { track: "Voice" })),
	sound("volume 12", 2, clip("voice", { track: "Voice", params: { volume: 12 } }), { most: 13, mean: 1, why: "over the top both hold it under, each with a limiter of its own; the older one begins 50 ms before" }),
	...[-30, -12, -3, 6].map((volume) => sound(`volume ${volume}`, 2, clip("voice", { track: "Voice", params: { volume } }))),
	sound("fades", 3, clip("song", { track: "Music", long: 3, params: { volume: -6, fadeIn: 1, fadeOut: 1.5 } })),
	sound("volume keyed", 3, clip("song", { track: "Music", long: 3, keyframes: keys("volume", [0, -40, "ease-in-out"], [1.5, 0], [3, -20]) })),
	sound("volume held", 3, clip("song", { track: "Music", long: 3, keyframes: [{ path: "volume", time: 0, value: 0, interpolation: "hold" }, { path: "volume", time: 1.5, value: -18 }, { path: "volume", time: 2, value: 0 }] })),
	sound("own sound", 2, clip("film", { track: "Main", sourceAudio: true, params: { volume: -6 } })),
	sound("muted film", 2, clip("film", { track: "Main" })),
	sound("fast", 2, clip("song", { track: "Music", speed: 2 })),
	sound("slow", 2, clip("song", { track: "Music", speed: 0.5 })),
	sound("fast same pitch", 2, clip("song", { track: "Music", speed: 2, maintainPitch: true })),
	sound("trimmed", 2, clip("voice", { track: "Voice", trimStart: 3.25 })),
	sound("together", 3, [clip("voice", { track: "Voice", long: 3 }), clip("song", { track: "Music", long: 3, params: { volume: -12 } }), clip("hit", { track: "Hits", from: 1.2, long: 1 })]),
	sound("loud", 2, [clip("hit", { track: "Hits", long: 1, params: { volume: 12 } }), clip("song", { track: "Music", params: { volume: 12 } })]),
	sound("in a group", 2, { ...inside([part(clip("voice", { track: "Voice", params: { volume: -6 } }))]), params: { volume: -6 }, track: { name: "Main", type: "video" } }),
];

export const projects = { captions, titles, overlays, blur, effects, cuts, shapes, space, together, sounds, random, "ground-blur": ground, "ground-soft": ground.slice(0, 2), "ground-color": ground.slice(0, 2), "shutter-wide": blur, "shutter-short": blur.slice(0, 5) };

/** What such a project says for all of its clips, where that is not as usual. */
export const settings = {
	"ground-blur": { background: { type: "blur", blurIntensity: 30 } },
	"ground-soft": { background: { type: "blur", blurIntensity: 8 } },
	"ground-color": { background: { type: "color", color: "#3a7a50" } },
	"shutter-wide": { shutterAngle: 360 },
	"shutter-short": { shutterAngle: 45 },
};

/** Where each slot begins, in seconds. Its times are those of pictures: one between two of them is rounded by each editor in its own way. */
export function laidOut(slots) {
	let at = 0;
	return slots.map((slot) => {
		const from = at;
		at += slot.seconds;
		return { ...slot, from, times: slot.times.map((time) => Math.round(time * 30 + 1e-6) / 30) };
	});
}
