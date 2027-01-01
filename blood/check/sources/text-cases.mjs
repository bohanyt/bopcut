// The texts the painter is checked with: each a set of text settings as a frame hands them over, and what
// of it shows at that moment. Names are those of `picture/defaults.blood` and `reel/README.md`.

const TALL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };

const word = (text, more = {}) => ({ text, isKey: false, isSpoken: false, shown: 1, isCut: false, ...more });
const words = (text, marks = {}) => text.split(" ").map((w, i) => word(w, marks[i] ?? {}));
const now = (kind, share, more = {}) => ({ kind, motion: null, share, step: 7, leaves: false, ...more });

const CAPTION = { fontFamily: "Arial", fontSize: 6, fontWeight: "bold", color: "#ffffffff", "stroke.outer.color": "#000000ff", "stroke.outer.width": 0.12, "caption.maxWidth": 800 };
const SAID = "ini baru gila banget sumpah";

export const CASES = [];
const add = (name, settings, more = {}) => CASES.push({ name, frame: TALL, settings, words: [], typed: 1, letters: null, scale: 1, look: 1, ...more });

// One plain line of each kind of script, to be set against the browser's own drawing of the same line.
add("plain-latin", { content: "AVATAR Wave To. final fi", fontSize: 5 }, { plain: true });
add("plain-arabic", { content: "مرحبا بالعالم الجميل", fontSize: 5 }, { plain: true });
add("plain-hindi", { content: "नमस्ते दुनिया क्षत्रिय", fontSize: 5 }, { plain: true });
add("plain-emoji", { content: "Hi 👋🏽 👨‍👩‍👧 🇮🇩 ok", fontSize: 5 }, { plain: true });
add("plain-bold-italic", { content: "Quick brown fox", fontSize: 5, fontWeight: "bold", fontStyle: "italic" }, { plain: true });

// Captions.
add("caption", { ...CAPTION, content: SAID, textCase: "upper" }, { words: words(SAID, { 2: { isKey: true } }) });
add("caption-two-rings", { ...CAPTION, content: SAID, "stroke.inner.color": "#ff2d55ff", "stroke.inner.width": 0.06, "stroke.outer.width": 0.14 }, { words: words(SAID) });
add("caption-rings-px", { ...CAPTION, content: SAID, "stroke.outer.widthPx": 24, "stroke.inner.widthPx": 8, "stroke.inner.color": "#00d1ffff" }, { words: words(SAID) });
add("caption-key-large", { ...CAPTION, content: SAID, "caption.highlightScale": 1.6, "caption.highlightColor": "#ffd400ff" }, { words: words(SAID, { 2: { isKey: true } }) });
add("caption-spoken", { ...CAPTION, content: SAID, "caption.activeColor": "#00ff6aff", "caption.activeScale": 1.3 }, { words: words(SAID, { 1: { isSpoken: true } }) });
add("caption-coming", { ...CAPTION, content: SAID, "caption.revealPop": 1.4 }, { words: words(SAID, { 2: { shown: 0.5 }, 3: { shown: 0 }, 4: { shown: 0 } }) });
add("caption-cut-word", { ...CAPTION, content: SAID }, { words: words(SAID, { 0: { isCut: true } }) });
add("caption-shadow", { ...CAPTION, content: SAID, "shadow.color": "#000000ff", "shadow.offsetX": 14, "shadow.offsetY": 14, "shadow.blur": 18, "shadow.opacity": 0.8 }, { words: words(SAID) });
add("caption-word-spacing", { ...CAPTION, content: SAID, "caption.wordSpacing": 0.6 }, { words: words(SAID) });
add("caption-orphan-kept", { ...CAPTION, content: "satu dua tiga empat lima", "caption.maxWidth": 700, "caption.noOrphan": false }, { words: words("satu dua tiga empat lima") });
add("caption-orphan-moved", { ...CAPTION, content: "satu dua tiga empat lima", "caption.maxWidth": 700, "caption.noOrphan": true }, { words: words("satu dua tiga empat lima") });
add("caption-arabic", { ...CAPTION, content: "هذا جديد جدا يا صديقي", "caption.highlightColor": "#ffd400ff" }, { words: words("هذا جديد جدا يا صديقي", { 1: { isKey: true } }) });
add("caption-mixed", { ...CAPTION, content: "قال hello world لي 123" }, { words: words("قال hello world لي 123") });
add("caption-hindi", { ...CAPTION, content: "यह बहुत अच्छा है दोस्त" }, { words: words("यह बहुत अच्छा है दोस्त", { 2: { isSpoken: true } }) });
add("caption-emoji", { ...CAPTION, content: "gila 😂 banget 🔥🔥" }, { words: words("gila 😂 banget 🔥🔥") });

// Boxes.
const BOX = { "background.enabled": true, "background.color": "#101828cc", "background.cornerRadius": 40, "background.paddingX": 40, "background.paddingY": 28 };
add("box-block", { ...CAPTION, ...BOX, content: SAID, "background.borderColor": "#ffd400ff", "background.borderWidth": 6 }, { words: words(SAID) });
add("box-line", { ...CAPTION, ...BOX, content: SAID, "background.shape": "line" }, { words: words(SAID) });
add("box-word", { ...CAPTION, ...BOX, content: SAID, "background.shape": "word", "caption.revealPop": 1.3 }, { words: words(SAID, { 3: { shown: 0.5 }, 4: { shown: 0 } }) });
add("box-offset", { content: "Label", fontSize: 7, ...BOX, "background.color": "#e11d48ff", "background.offsetX": 20, "background.offsetY": 20, "background.cornerRadius": 0 });

// Plain texts.
add("lines-left", { content: "First line\nthe second one is longer\nthird", fontSize: 5, textAlign: "left" }, { frame: WIDE });
add("lines-right", { content: "First line\nthe second one is longer\nthird", fontSize: 5, textAlign: "right", lineHeight: 2 }, { frame: WIDE });
add("spacing", { content: "Wide letters", fontSize: 6, letterSpacing: 14 }, { frame: WIDE });
add("underline", { content: "Under the line", fontSize: 6, textDecoration: "underline", "stroke.outer.width": 0.08, "stroke.outer.color": "#000000ff" }, { frame: WIDE });
add("line-through", { content: "Struck out", fontSize: 6, textDecoration: "line-through" }, { frame: WIDE });
add("lower", { content: "Shouting TEXT", fontSize: 6, textCase: "lower" }, { frame: WIDE });
add("gradient", { content: "Sunset", fontSize: 14, fontWeight: "bold", color: "linear-gradient(90deg, #ff3b30 0%, #ffd400 50%, #34c759 100%)" }, { frame: WIDE });
add("fit", { content: "How a small team built a video editor in one year", fontSize: 8, "fit.width": 840, "fit.lines": 2, ...BOX }, { frame: WIDE });
add("fit-one-word", { content: "Incomprehensibilities", fontSize: 12, "fit.width": 600, "fit.lines": 1 }, { frame: WIDE });
add("fit-rest", { content: "One and some more words than fit", fontSize: 8, "fit.width": 300, "fit.lines": 1, "background.enabled": true, "background.color": "#2060ff" }, { frame: WIDE });
add("fit-pair", { content: "WHO TOOK THE TICKETS?", fontSize: 5, fontWeight: "bold", "fit.width": 780, ...BOX, "background.shape": "line" });
// More words than its lines hold: more lines, no word outside of the frame.
const LONG = "Ternyata yang mengambil tiketnya selama ini adalah tukang roti di ujung jalan itu sendiri";
for (const fontSize of [8, 12.6, 20]) add(`fit-long-${fontSize}`, { content: LONG, fontSize, "fit.width": 810, "fit.lines": 3 }, { inside: true });
add("fit-long-word", { content: "Pertanggungjawabannya dipertanyakan", fontSize: 30, "fit.width": 810, "fit.lines": 3 }, { inside: true });
add("fit-by-hand", { content: "satu\ndua\ntiga\nempat\nlima", fontSize: 8, "fit.width": 810, "fit.lines": 3 }, { inside: true });
add("caption-too-large", { ...CAPTION, content: "mempertanggungjawabkannya sekarang", fontSize: 14 }, { words: words("mempertanggungjawabkannya sekarang"), inside: true });
add("fit-up", { content: "one two three four five six seven", fontSize: 8, "fit.width": 500, "fit.grow": "up" }, { frame: WIDE });
add("unknown-font", { content: "No such font", fontSize: 6, fontFamily: "Surely Not Installed" }, { frame: WIDE });

// Typed, and letters that come one by one.
const TITLE = { content: "Nobody saw it coming", fontSize: 8, fontWeight: "bold", "stroke.outer.width": 0.1 };
add("typed-half", { ...TITLE, typewriterCaret: true }, { frame: WIDE, typed: 0.5 });
add("typed-none", { ...TITLE, typewriterCaret: true }, { frame: WIDE, typed: 0 });
add("typed-arabic", { content: "مرحبا بالعالم الجميل", fontSize: 8, typewriterCaret: true }, { frame: WIDE, typed: 0.5 });
add("typed-caption", { ...CAPTION, content: SAID, typewriterCaret: true, ...BOX, "background.shape": "line" }, { words: words(SAID), typed: 0.6 });
add("letters-rise", TITLE, { frame: WIDE, letters: now("letters", 0.5) });
add("letters-pop", TITLE, { frame: WIDE, letters: now("letters", 0.5, { motion: "pop" }) });
add("letters-blur", TITLE, { frame: WIDE, letters: now("letters", 0.5, { motion: "blur" }) });
add("letters-leave", TITLE, { frame: WIDE, letters: now("letters", 0.5, { leaves: true }) });
add("words-rise", TITLE, { frame: WIDE, letters: now("words", 0.5) });
add("scramble", TITLE, { frame: WIDE, letters: now("scramble", 0.4) });
add("write-on", TITLE, { frame: WIDE, letters: now("write-on", 0.55) });
add("letters-hindi", { content: "यह बहुत अच्छा है", fontSize: 8 }, { frame: WIDE, letters: now("letters", 0.5) });
add("letters-arabic", { content: "مرحبا بالعالم\nsecond line", fontSize: 8 }, { frame: WIDE, letters: now("letters", 0.5) });

// The size on the screen.
add("small-preview", { ...CAPTION, content: SAID }, { words: words(SAID), scale: 0.5 });
add("grown", { ...CAPTION, content: SAID }, { words: words(SAID), look: 2 });
