// voxnote — voice notes for Pebble Time 2 (emery) and Round 2 (gabbro).
// Poco drawing, Alloy. The app opens on the list; tap the screen or pick
// NEW NOTE to speak. An optional setting starts dictation on launch.
// Plum-on-paper UI, Oswald + IBM Plex Mono, short wipe/slide/toggle motion.
import Poco from "commodetto/Poco";
import parseBMF from "commodetto/parseBMF";
import parseRLE from "commodetto/parseRLE";
import Button from "pebble/button";
import Dictation from "pebble/dictation";
import Vibes from "pebble/vibes";

const render = new Poco(screen);
const W = render.width, H = render.height;
const STRIP = 32;          // header band height
const MAX_NOTES = 50;
const ROUND = !!screen.round;   // gabbro: 260x260 circular display
const GUTTER = ROUND ? 34 : 8;  // horizontal text inset in rows and headings
const LIST_TOP_PAD = ROUND ? 12 : 0;
const LIST_BOTTOM_PAD = ROUND ? 42 : 0;   // the circle chord narrows near the bezel

// motion: one animation at a time, ~25 fps, all-or-nothing timings
const ANIM_TICK = 40;
const ANIM_SCALE = 1;       // raise to slow everything down while inspecting frames

// ---------- palette (on emery's 64-colour table, sampled from apps/techlab) ----------
const paper = render.makeColor(255, 255, 255);
const ink = render.makeColor(0, 0, 0);
const purple = render.makeColor(170, 0, 170);      // plum (#955694): header, selection
const purpleDeep = render.makeColor(85, 0, 85);    // ink-plum (#482748): labels, hairlines

// ---------- fonts ----------
function loadTtf(name, size) {
	const f = parseBMF(new Resource(`${name}-${size}.fnt`));
	f.bitmap = parseRLE(new Resource(`${name}-${size}-alpha.bm4`));
	return f;
}
const fWord = loadTtf("Oswald-Medium", 18);
const fDisplay = loadTtf("Oswald-Light", 30);
const fMono = loadTtf("IBMPlexMono-Regular", 14);
const fBody = new render.Font("Gothic-Regular", 18);

// ---------- storage ----------
function readJson(key, fallback) {
	try {
		const s = localStorage.getItem(key);
		return s ? JSON.parse(s) : fallback;
	} catch (e) {
		return fallback;
	}
}
let notes = readJson("notes", []);
if (!Array.isArray(notes)) notes = [];
notes = notes.filter(n => n && typeof n.text === "string" && typeof n.at === "number" && isFinite(n.at));
if (notes.length > MAX_NOTES) notes.length = MAX_NOTES;
let prefs = readJson("prefs", {});
if (!prefs || typeof prefs !== "object" || typeof prefs.startInCapture !== "boolean") prefs = { startInCapture: false };

function saveNotes() {
	try {
		localStorage.setItem("notes", JSON.stringify(notes));
		return true;
	} catch (e) {
		return false;
	}
}
function savePrefs() {
	try {
		localStorage.setItem("prefs", JSON.stringify(prefs));
	} catch (e) {}
}

// ---------- state ----------
let view = "list";     // list | read | settings | capture
let sel = 0;             // index into items()
let listScroll = 0;
let readIndex = -1;
let readTop = 0;
let readLines = [];
let flash = "";          // short header-right message (SAVED / NOT SAVED / DELETED)
let notice = "";         // banner under the strip (FULL - DELETE A NOTE)

// list layout cache for touch hit-testing
let lastRows = [];
let lastTopY = STRIP;
let lastScroll = 0;

// empty-state cursor blink (a few seconds after arriving, then solid)
let cursorOn = true;
let blinkUntil = 0;

// ---------- small motion engine ----------
let anim = null;         // { kind, p, raw, ... } while an animation runs
let animTimer = null;
function easeOutCubic(t) { const u = 1 - t; return 1 - u * u * u; }
function cancelAnim() {
	if (animTimer) { clearTimeout(animTimer); animTimer = null; }
	anim = null;
}
function animate(kind, dur, extra, done) {
	cancelAnim();
	const a = extra || {};
	a.kind = kind;
	a.start = Date.now();
	a.dur = Math.max(1, dur * ANIM_SCALE);
	a.done = done || null;
	a.p = 0;
	anim = a;
	const tick = () => {
		if (anim !== a) return;
		const raw = Math.min(1, (Date.now() - a.start) / a.dur);
		a.raw = raw;
		a.p = easeOutCubic(raw);
		draw();
		if (raw >= 1) {
			anim = null;
			animTimer = null;
			if (a.done) a.done(); else draw();
			return;
		}
		animTimer = setTimeout(tick, ANIM_TICK);
	};
	tick();
}
function startWipe(sweep) {
	animate("wipe", sweep ? 260 : 170, { sweep: !!sweep });
}

// ---------- text helpers ----------
function pad2(n) { return n < 10 ? "0" + n : "" + n; }
function trackedWidth(text, font, gap) {
	let w = 0;
	for (let i = 0; i < text.length; i++) w += render.getTextWidth(text[i], font) + gap;
	return w - (text.length ? gap : 0);
}
function drawTracked(text, font, color, x, y, gap) {
	if (gap === undefined) gap = 1;
	let cx = x;
	for (let i = 0; i < text.length; i++) {
		render.drawText(text[i], font, color, cx, y);
		cx += render.getTextWidth(text[i], font) + gap;
	}
}
function fitText(text, font, maxW) {
	if (render.getTextWidth(text, font) <= maxW) return text;
	let s = text;
	while (s.length > 1 && render.getTextWidth(s + "...", font) > maxW) s = s.slice(0, -1);
	return s.replace(/\s+$/, "") + "...";
}
function wrapText(text, font, maxW) {
	const out = [];
	const paras = String(text || "").split("\n");
	for (const para of paras) {
		const words = para.split(/\s+/).filter(w => w.length);
		let line = "";
		for (let w of words) {
			const test = line ? line + " " + w : w;
			if (render.getTextWidth(test, font) <= maxW) { line = test; continue; }
			if (line) out.push(line);
			while (render.getTextWidth(w, font) > maxW) {
				let k = w.length;
				while (k > 1 && render.getTextWidth(w.slice(0, k), font) > maxW) k--;
				out.push(w.slice(0, k));
				w = w.slice(k);
			}
			line = w;
		}
		out.push(line);
	}
	return out;
}

// ---------- dates ----------
const DOW = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
function startOfDay(ts) {
	const d = new Date(ts);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
function dayFull(ts) {
	const d = new Date(ts);
	return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`;
}
function dayLabel(ts) {
	const today = startOfDay(Date.now());
	const d = startOfDay(ts);
	if (d === today) return "TODAY";
	const yd = new Date(today);
	yd.setDate(yd.getDate() - 1);
	if (d === startOfDay(yd.getTime())) return "YESTERDAY";
	return dayFull(ts);
}
function fmtTime(ts) {
	const d = new Date(ts);
	return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// ---------- items & layout ----------
function items() {
	const out = [{ kind: "new" }];
	for (let i = 0; i < notes.length; i++) out.push({ kind: "note", index: i });
	out.push({ kind: "settings" });
	return out;
}

function layoutRows(topY) {
	const rows = [];
	const it = items();
	let y = 0;
	if (notes.length === 0) {
		rows.push({ kind: "new", sel: 0, y, h: 30 }); y += 30;
		const emptyH = Math.max(60, (H - LIST_BOTTOM_PAD) - topY - 60);
		rows.push({ kind: "empty", y, h: emptyH }); y += emptyH;
		rows.push({ kind: "settings", sel: 1, y, h: 30 }); y += 30;
		return { rows, total: y, items: it };
	}
	let lastDay = null;
	for (let i = 0; i < it.length; i++) {
		const item = it[i];
		if (item.kind === "new") {
			rows.push({ kind: "new", sel: i, y, h: 30 }); y += 30;
		} else if (item.kind === "note") {
			const note = notes[item.index];
			const label = dayLabel(note.at);
			if (label !== lastDay) {
				rows.push({ kind: "day", label, y, h: 22 }); y += 22;
				lastDay = label;
			}
			rows.push({ kind: "note", sel: i, index: item.index, y, h: 32 }); y += 32;
		} else {
			rows.push({ kind: "settings", sel: i, y, h: 30 }); y += 30;
		}
	}
	return { rows, total: y, items: it };
}

function scrollToSelection(layout, topY) {
	const viewH = (H - LIST_BOTTOM_PAD) - topY;
	const row = layout.rows.find(r => r.sel === sel);
	if (row) {
		if (row.y - listScroll < 0) listScroll = row.y;
		if (row.y + row.h - listScroll > viewH) listScroll = row.y + row.h - viewH;
	}
	const maxScroll = Math.max(0, layout.total - viewH);
	if (listScroll > maxScroll) listScroll = maxScroll;
	if (listScroll < 0) listScroll = 0;
}

// ---------- shared chrome ----------
// The mark: a paper square with three waveform bars (short / tall / short), as in the app icon.
function drawMark(x, y) {
	render.fillRectangle(paper, x, y, 16, 16);
	render.fillRectangle(purple, x + 3, y + 6, 2, 5);
	render.fillRectangle(purple, x + 7, y + 3, 2, 10);
	render.fillRectangle(purple, x + 11, y + 6, 2, 5);
}
function drawStrip(left, right, top) {
	if (top === undefined) top = 0;
	render.fillRectangle(purple, 0, top, W, STRIP);
	if (ROUND) {
		// no title on the round screen: one centred mono status (or SETTINGS)
		const label = right || (left === "SETTINGS" ? "SETTINGS" : "");
		if (label) {
			const lw = trackedWidth(label, fMono, 0);
			drawTracked(label, fMono, paper, Math.round((W - lw) / 2),
				top + Math.round((STRIP - fMono.height) / 2), 0);
		}
	} else {
		if (left) {
			drawMark(8, top + 8);
			drawTracked(left, fWord, paper, 31, top + Math.round((STRIP - fWord.height) / 2), 1);
		}
		if (right) {
			const rw = trackedWidth(right, fMono, 1);
			drawTracked(right, fMono, paper, W - 8 - rw, top + Math.round((STRIP - fMono.height) / 2), 1);
		}
	}
	// the save sweep: a paper hairline crossing the strip bottom left to right
	if (top === 0 && anim && anim.kind === "wipe" && anim.sweep) {
		const w = Math.round(W * anim.p);
		if (w > 0) render.fillRectangle(paper, 0, STRIP - 2, w, 2);
	}
}

// ---------- list ----------
function drawList() {
	render.fillRectangle(paper, 0, 0, W, H);
	const topY = STRIP + (notice ? (ROUND ? 26 : 20) : LIST_TOP_PAD);
	const bottomY = H - LIST_BOTTOM_PAD;
	const lay = layoutRows(topY);
	if (sel < 0) sel = 0;
	if (sel > lay.items.length - 1) sel = lay.items.length - 1;
	scrollToSelection(lay, topY);
	lastRows = lay.rows; lastTopY = topY; lastScroll = listScroll;

	if (notice) {
		const gap = ROUND ? 0 : 1;
		const nw = trackedWidth(notice, fMono, gap);
		drawTracked(notice, fMono, purpleDeep, Math.round((W - nw) / 2), STRIP + (ROUND ? 8 : 3), gap);
	}

	const wiping = anim && anim.kind === "wipe";
	const blockW = wiping ? Math.max(0, Math.round(W * anim.p)) : W;

	for (const r of lay.rows) {
		const y = topY + r.y - listScroll;
		if (y < topY || y + r.h > bottomY) continue;   // never draw a clipped row
		const selected = r.sel !== undefined && r.sel === sel;

		if (r.kind === "day") {
			drawTracked(r.label, fMono, purpleDeep, GUTTER, y + 4, 1);
			continue;
		}
		if (r.kind === "empty") {
			const title = "NOTHING YET";
			const tw = render.getTextWidth(title, fDisplay);
			const tx = Math.round((W - tw) / 2);
			const ty = y + 30;
			render.drawText(title, fDisplay, ink, tx, ty);
			if (cursorOn) {
				// terminal cursor block after the title
				render.fillRectangle(purple, tx + tw + 6, ty + fDisplay.height - 22, 10, 20);
			}
			const h1 = "TAP TO SPEAK";
			const h1w = trackedWidth(h1, fMono, 1);
			drawTracked(h1, fMono, purpleDeep, Math.round((W - h1w) / 2), y + 78, 1);
			const h2 = "OR PRESS SELECT";
			const h2w = trackedWidth(h2, fMono, 1);
			drawTracked(h2, fMono, purpleDeep, Math.round((W - h2w) / 2), y + 96, 1);
			continue;
		}

		if (selected && blockW > 0) render.fillRectangle(purple, 0, y, blockW, r.h);

		if (r.kind === "new") {
			drawTracked("+ NEW NOTE", fWord, selected ? paper : purpleDeep, GUTTER,
				y + Math.round((r.h - fWord.height) / 2), 1);
		} else if (r.kind === "note") {
			const note = notes[r.index];
			const time = fmtTime(note.at);
			const tw = render.getTextWidth(time, fMono);
			const previewMax = W - 2 * GUTTER - tw - 8;
			const preview = fitText(String(note.text).replace(/\s+/g, " ").trim(), fBody, previewMax);
			render.drawText(preview, fBody, selected ? paper : ink, GUTTER,
				y + Math.round((r.h - fBody.height) / 2));
			render.drawText(time, fMono, selected ? paper : purpleDeep, W - GUTTER - tw,
				y + Math.round((r.h - fMono.height) / 2));
			if (!selected) render.fillRectangle(purpleDeep, GUTTER, y + r.h - 1, W - 2 * GUTTER, 1);
		} else if (r.kind === "settings") {
			const label = "SETTINGS";
			const lw = trackedWidth(label, fMono, 1);
			drawTracked(label, fMono, selected ? paper : purpleDeep, W - GUTTER - lw,
				y + Math.round((r.h - fMono.height) / 2), 1);
		}
	}

	drawStrip("VOXNOTE", flash || pad2(notes.length), 0);
}

// ---------- read ----------
function bodyMetrics() {
	const lh = fBody.height + 4;
	const top = STRIP + 32;
	const x = ROUND ? 36 : 8;
	const maxW = ROUND ? W - 2 * x : W - 16 - 6;
	const bottom = H - (ROUND ? 42 : 2);
	return { lh, top, maxW, x, bottom, view: bottom - top };
}
function openRead(index) {
	readIndex = index;
	readTop = 0;
	view = "read";
	const m = bodyMetrics();
	readLines = wrapText(notes[index].text, fBody, m.maxW);
	animate("read-in", 190);
}
function closeRead() {
	if (view !== "read") return;
	animate("read-out", 130, null, () => {
		view = "list";
		draw();
	});
}
function scrollRead(deltaLines) {
	const m = bodyMetrics();
	const visible = Math.max(1, Math.floor(m.view / m.lh));
	const maxTop = Math.max(0, readLines.length - visible);
	readTop += deltaLines;
	if (readTop < 0) readTop = 0;
	if (readTop > maxTop) readTop = maxTop;
	draw();
}
// off = vertical offset of the sheet: 0 while reading, up to H while sliding
function drawRead(off) {
	if (off >= H) return;
	const note = notes[readIndex];
	if (!note) return;
	render.fillRectangle(paper, 0, off, W, H - off);
	const m = bodyMetrics();
	readLines = wrapText(note.text, fBody, m.maxW);
	const visible = Math.max(1, Math.floor(m.view / m.lh));
	const maxTop = Math.max(0, readLines.length - visible);
	if (readTop > maxTop) readTop = maxTop;

	const date = dayFull(note.at);
	const dw = trackedWidth(date, fMono, 1);
	const dx = ROUND ? Math.round((W - dw) / 2) : 8;
	drawTracked(date, fMono, purpleDeep, dx, off + STRIP + 6, 1);
	const lineX = ROUND ? 36 : 8;
	render.fillRectangle(purpleDeep, lineX, off + STRIP + 26, W - 2 * lineX, 1);

	let y = off + m.top;
	for (let i = readTop; i < readLines.length; i++) {
		if (y + m.lh > off + m.bottom) break;
		render.drawText(readLines[i], fBody, ink, m.x, y);
		y += m.lh;
	}

	if (readLines.length > visible) {
		const track = m.bottom - m.top;
		const thumb = Math.max(10, Math.round((track * visible) / readLines.length));
		const pos = maxTop ? Math.round(((track - thumb) * readTop) / maxTop) : 0;
		render.fillRectangle(purpleDeep, ROUND ? W - 28 : W - 4, off + m.top + pos, 2, thumb);
	}

	drawStrip("VOXNOTE", fmtTime(note.at), off);
}

// ---------- settings ----------
const TOGGLE_W = 72, TOGGLE_INSET = 4, KNOB = 26;
const STATE_W = Math.max(render.getTextWidth("ON", fDisplay), render.getTextWidth("OFF", fDisplay));
function toggleX() { return ROUND ? Math.round((W - (TOGGLE_W + 12 + STATE_W)) / 2) : 8; }
function knobOffX() { return toggleX() + TOGGLE_INSET; }
function knobOnX() { return toggleX() + TOGGLE_W - TOGGLE_INSET - KNOB; }
function drawTrackedCentered(text, font, color, y, gap) {
	const w = trackedWidth(text, font, gap);
	drawTracked(text, font, color, Math.round((W - w) / 2), y, gap);
}
function toggleSetting() {
	const was = prefs.startInCapture;
	prefs.startInCapture = !was;
	savePrefs();
	animate("toggle", 160, {
		fromX: was ? knobOnX() : knobOffX(),
		toX: was ? knobOffX() : knobOnX()
	});
}
function drawSettings() {
	render.fillRectangle(paper, 0, 0, W, H);
	if (ROUND) drawTrackedCentered("CAPTURE ON LAUNCH", fMono, purpleDeep, STRIP + 14, 1);
	else drawTracked("CAPTURE ON LAUNCH", fMono, purpleDeep, 8, STRIP + 14, 1);

	const on = prefs.startInCapture;
	const ty = STRIP + 34, th = 34;
	const tx = toggleX();
	const lineCol = on ? purple : purpleDeep;

	// square switch: 2 px frame, a knob that slides between the ends
	render.fillRectangle(lineCol, tx, ty, TOGGLE_W, 2);
	render.fillRectangle(lineCol, tx, ty + th - 2, TOGGLE_W, 2);
	render.fillRectangle(lineCol, tx, ty, 2, th);
	render.fillRectangle(lineCol, tx + TOGGLE_W - 2, ty, 2, th);

	let kx = on ? knobOnX() : knobOffX();
	if (anim && anim.kind === "toggle") kx = anim.fromX + (anim.toX - anim.fromX) * anim.p;
	render.fillRectangle(lineCol, Math.round(kx), ty + Math.round((th - KNOB) / 2), KNOB, KNOB);

	const state = on ? "ON" : "OFF";
	render.drawText(state, fDisplay, lineCol, tx + TOGGLE_W + 12,
		ty + Math.round((th - fDisplay.height) / 2) + 1);

	const ruleX = ROUND ? 36 : 8;
	render.fillRectangle(purpleDeep, ruleX, STRIP + 88, W - 2 * ruleX, 1);

	const hints = [
		["OPENS IN DICTATION.", purpleDeep, 102],
		["TAP TO SPEAK ANYTIME.", purpleDeep, 120],
		["TAP OR PRESS SELECT", ink, 148],
		["TO TOGGLE.", ink, 166]
	];
	for (const h of hints) {
		if (ROUND) drawTrackedCentered(h[0], fMono, h[1], STRIP + h[2], 1);
		else drawTracked(h[0], fMono, h[1], 8, STRIP + h[2], 1);
	}

	drawStrip("SETTINGS", "", 0);
}

// ---------- capture ----------
function drawCapture() {
	render.fillRectangle(paper, 0, 0, W, H);
	const label = "LISTENING";
	const lw = trackedWidth(label, fMono, 1);
	drawTracked(label, fMono, purpleDeep, Math.round((W - lw) / 2), 100, 1);
	drawStrip("VOXNOTE", "", 0);
}

function draw() {
	if (view === "read" && !notes[readIndex]) view = "list";
	render.begin();
	try {
		if (view === "list") drawList();
		else if (view === "read") {
			if (anim && anim.kind === "read-in") {
				drawList();
				drawRead(Math.round((1 - anim.p) * H));
			} else if (anim && anim.kind === "read-out") {
				drawList();
				drawRead(Math.round(anim.p * H));
			} else drawRead(0);
		} else if (view === "settings") drawSettings();
		else drawCapture();
	} catch (e) {
		render.fillRectangle(paper, 0, 0, W, H);
		render.drawText("VOXNOTE ERROR", fMono, purpleDeep, 8, 8);
		render.drawText(String(e).slice(0, 96), fMono, ink, 8, 28);
	}
	render.end();
}

// ---------- dictation ----------
let captureActive = false;   // between startCapture() and the dictation callback
const dict = new Dictation({
	byteLength: 512,
	onReadable() {
		captureActive = false;
		const text = String(this.read() || "").trim();
		if (text && notes.length < MAX_NOTES) {
			const at = Date.now();
			notes.unshift({ id: at, at, text });
			const saved = saveNotes();
			view = "list";
			sel = 1;
			listScroll = 0;
			flash = saved ? "SAVED" : "UNSAVED";
			notice = "";
			try { Vibes.shortPulse(); } catch (e) {}
			startWipe(true);
		} else {
			cancelAnim();
			view = "list";
			if (text) { flash = ""; notice = "FULL - DELETE A NOTE"; }
			draw();
		}
		// the dictation window can still be up when onReadable fires; repaint once
		// it has closed so the list is what remains on screen
		setTimeout(() => { if (view !== "capture" && !anim) draw(); }, 320);
	},
	onError(e) {
		captureActive = false;
		cancelAnim();
		view = "list";
		sel = 0;
		flash = "UNSAVED";
		notice = "";
		if (notes.length === 0) blinkUntil = Date.now() + 4000;
		draw();
		// repaint again after the dictation window has closed (same reason as above)
		setTimeout(() => { if (view === "list" && !anim) draw(); }, 320);
	}
});

function startCapture() {
	cancelAnim();
	if (notes.length >= MAX_NOTES) {
		view = "list";
		flash = "";
		notice = "FULL - DELETE A NOTE";
		draw();
		return;
	}
	flash = "";
	notice = "";
	view = "capture";
	captureActive = true;
	draw();
	// start from a clean task rather than from a button/touch handler
	setImmediate(() => {
		if (view !== "capture") return;
		try {
			dict.start();
		} catch (e) {
			captureActive = false;
			view = "list";
			flash = "UNSAVED";
			draw();
		}
	});
}

// ---------- navigation actions ----------
function backAction() {
	if (view === "read") { closeRead(); return; }
	flash = ""; notice = "";
	if (view === "settings") {
		view = "list";
		draw();
		return;
	}
	if (view === "list") {
		try { watch.exit(); } catch (e) {}
	}
}
function deleteAt(index) {
	if (index < 0 || index >= notes.length) return;
	notes.splice(index, 1);
	saveNotes();
	readIndex = -1;
	if (notes.length === 0) sel = 0;
	else if (sel > notes.length) sel = notes.length;   // last note item index = notes.length
	if (sel < 0) sel = 0;
	flash = "DELETED";
	notice = "";
	view = "list";
	if (notes.length === 0) blinkUntil = Date.now() + 4000;
	try { Vibes.doublePulse(); } catch (e) {}
	startWipe(false);
}
function selectRow() {
	const it = items();
	const item = it[sel];
	if (!item) return;
	if (item.kind === "new") startCapture();
	else if (item.kind === "note") openRead(item.index);
	else if (item.kind === "settings") { cancelAnim(); view = "settings"; draw(); }
}
function shortSelect() {
	flash = ""; notice = "";
	if (view === "list") selectRow();
	else if (view === "read") scrollRead(1);
	else if (view === "settings") toggleSetting();
}
function longSelect() {
	if (view === "read") deleteAt(readIndex);
	else if (view === "list") {
		const it = items();
		const item = it[sel];
		if (item && item.kind === "note") deleteAt(item.index);
	}
}
function moveSelection(delta) {
	if (view === "list") {
		flash = ""; notice = "";
		const it = items();
		let next = sel + delta;
		if (next < 0) next = 0;
		if (next > it.length - 1) next = it.length - 1;
		if (next !== sel) { sel = next; startWipe(false); }
	} else if (view === "read") {
		scrollRead(delta);
	}
}

// ---------- touch ----------
let touchDown = false, touchX = 0, touchY = 0, touchMoved = false;
function hitRow(x, y) {
	if (y < lastTopY) return null;
	for (const r of lastRows) {
		const ry = lastTopY + r.y - lastScroll;
		if (ry < lastTopY || ry + r.h > H - LIST_BOTTOM_PAD) continue;  // row not drawn
		if (y >= ry && y < ry + r.h) return r;
	}
	return null;
}
function handleTap(x, y) {
	if (view === "capture") return;
	if (view === "list") {
		const r = hitRow(x, y);
		if (r && r.kind === "note") { sel = r.sel; openRead(r.index); return; }
		if (r && r.kind === "settings") { sel = r.sel; cancelAnim(); view = "settings"; draw(); return; }
		if (r && r.kind === "new") { sel = r.sel; startCapture(); return; }
		startCapture();
	} else if (view === "read") {
		if (anim) return;
		if (y < STRIP) { closeRead(); return; }
		const m = bodyMetrics();
		const page = Math.max(1, Math.floor(m.view / m.lh) - 1);
		scrollRead(y > (H + STRIP) / 2 ? page : -page);
	} else if (view === "settings") {
		if (anim) return;
		if (y < STRIP) { view = "list"; draw(); return; }
		toggleSetting();
	}
}
try {
	new device.sensor.Touch({
		onSample() {
			const pts = this.sample();
			if (!pts) return;
			if (pts.length === 0) {
				if (touchDown) {
					touchDown = false;
					if (!touchMoved) handleTap(touchX, touchY);
				}
				return;
			}
			const p = pts[0];
			if (!touchDown) {
				touchDown = true; touchX = p.x; touchY = p.y; touchMoved = false;
			} else if (Math.abs(p.x - touchX) > 10 || Math.abs(p.y - touchY) > 10) {
				touchMoved = true;
			}
		}
	});
} catch (e) {}

// ---------- buttons (raw press/release; long select = delete) ----------
const LONG_MS = 650;
let pressMode = null, pressAt = 0, repeatDelay = null, repeatTimer = null;

function stopRepeat() {
	if (repeatDelay) { clearTimeout(repeatDelay); repeatDelay = null; }
	if (repeatTimer) { clearInterval(repeatTimer); repeatTimer = null; }
}

new Button({
	types: ["up", "down", "select", "back"],
	raw: true,
	onPush(down, type) {
		if (view === "capture") {
			// the system dictation window owns Select/Back while it is up; if our own
			// LISTENING screen ever ends up on top, Back still escapes cleanly
			if (type === "back" && !down) {
				captureActive = false;
				try { dict.stop(); } catch (e) {}
				view = "list";
				flash = "UNSAVED";
				notice = "";
				if (notes.length === 0) blinkUntil = Date.now() + 4000;
				draw();
			}
			return;
		}
		if (type === "up" || type === "down") {
			if (down) {
				const delta = type === "up" ? -1 : 1;
				moveSelection(delta);
				stopRepeat();
				repeatDelay = setTimeout(() => {
					repeatDelay = null;
					repeatTimer = setInterval(() => moveSelection(delta), 150);
				}, 400);
			} else {
				stopRepeat();
			}
			return;
		}
		if (type === "select") {
			if (down) { pressMode = "select"; pressAt = Date.now(); }
			else if (pressMode === "select") {
				pressMode = null;
				const held = Date.now() - pressAt;
				if (held >= LONG_MS) longSelect(); else shortSelect();
			}
			return;
		}
		if (type === "back" && !down) backAction();
	}
});

// the empty-state cursor: blink for a few seconds when the list becomes empty,
// then settle solid so the panel is not refreshing while idle
setInterval(() => {
	if (view !== "list" || notes.length > 0) {
		if (!cursorOn) cursorOn = true;
		return;
	}
	if (Date.now() < blinkUntil) {
		cursorOn = !cursorOn;
		if (!anim) draw();
	} else if (!cursorOn) {
		cursorOn = true;
		if (!anim) draw();
	}
}, 650);

watch.addEventListener("didFocus", () => {
	if (view !== "capture" && !anim) draw();
});

draw();
setImmediate(() => {
	if (prefs.startInCapture) startCapture();
	else {
		if (notes.length === 0) blinkUntil = Date.now() + 4000;
		startWipe(false);
	}
});
