// Replaces phi-plugin's `pvis` shrinker (Takumi runs no scripts); ASCII widths: the wider of PHI and NotoSansSC
// Compact LUT for ASCII 32..126 (~60 lines shorter and faster than string-keyed map)
const ASCII_LUT = new Float64Array(128).fill(1);
for (const [i, w] of [
	0.23, 0.33, 0.48, 0.8, 0.56, 0.93, 0.74, 0.28, 0.34, 0.34, 0.47, 0.56, 0.28,
	0.35, 0.28, 0.4, 0.68, 0.56, 0.61, 0.61, 0.65, 0.62, 0.66, 0.57, 0.69, 0.66,
	0.28, 0.28, 0.56, 0.56, 0.56, 0.51, 0.95, 0.69, 0.69, 0.64, 0.69, 0.61, 0.57,
	0.69, 0.74, 0.3, 0.54, 0.68, 0.55, 0.91, 0.74, 0.75, 0.66, 0.75, 0.69, 0.63,
	0.6, 0.73, 0.67, 0.99, 0.68, 0.61, 0.61, 0.34, 0.4, 0.34, 0.56, 0.56, 0.61,
	0.57, 0.62, 0.51, 0.62, 0.56, 0.38, 0.6, 0.61, 0.28, 0.28, 0.56, 0.29, 0.93,
	0.61, 0.61, 0.62, 0.62, 0.39, 0.5, 0.38, 0.61, 0.53, 0.82, 0.55, 0.6, 0.51,
	0.34, 0.27, 0.34, 0.56,
].entries()) {
	ASCII_LUT[32 + i] = w;
}

function cpEm(cp: number): number {
	if (cp < 128) return ASCII_LUT[cp]!;
	// Accented Latin, Greek and Cyrillic letters (not × or ÷)
	if (cp >= 0xc0 && cp <= 0x52f && cp !== 0xd7 && cp !== 0xf7) return 0.8;
	if (cp >= 0xff61 && cp <= 0xff9f) return 0.5; // halfwidth kana
	if (cp >= 0x2000 && cp <= 0x206f) return 1.06; // general punctuation, e.g. …
	// Other symbols, CJK, kana, hangul and fullwidth forms fall back to square glyphs
	return 1;
}

export function textEm(text: string): number {
	let em = 0;
	for (let i = 0; i < text.length; ) {
		const cp = text.codePointAt(i)!;
		em += cpEm(cp);
		i += cp > 0xffff ? 2 : 1;
	}
	return em;
}

/** The longest start of `text` within `maxEm`, and whether anything was cut */
export function clipEm(text: string, maxEm: number) {
	let em = 0;
	let i = 0;
	while (i < text.length) {
		const cp = text.codePointAt(i)!;
		em += cpEm(cp);
		if (em > maxEm) return { text: text.slice(0, i), cut: true };
		i += cp > 0xffff ? 2 : 1;
	}
	return { text, cut: false };
}

export function fitEm(em: number, widthPx: number, maxPx: number) {
	if (em <= 0) return maxPx;
	return Math.min(maxPx, Math.floor((widthPx / em) * 10) / 10);
}

export function fitFontPx(text: string, widthPx: number, maxPx: number) {
	return fitEm(textEm(text), widthPx, maxPx);
}

/** O(N) prefix-sum two-line balanced split */
export function splitTwoLines(text: string): [string, string] {
	const n = text.length;
	if (n < 2) return [text, ""];
	const offsets: number[] = [];
	const prefix: number[] = [0];
	const spaces: number[] = [];
	let acc = 0;
	for (let i = 0; i < n; ) {
		const cp = text.codePointAt(i)!;
		const idx = offsets.length;
		offsets.push(i);
		if (cp === 32) spaces.push(idx);
		acc += cpEm(cp);
		prefix.push(acc);
		i += cp > 0xffff ? 2 : 1;
	}
	offsets.push(n);
	const len = offsets.length - 1;
	const isWs = (k: number) =>
		/\s/.test(text.slice(offsets[k]!, offsets[k + 1]!));
	const hasSpaces = spaces.length > 0;
	const total = prefix[len]!;
	let bestCut = -1;
	let bestWidth = Number.POSITIVE_INFINITY;
	if (hasSpaces) {
		for (let s = 0; s < spaces.length; s++) {
			const cut = spaces[s]!;
			let hEnd = cut;
			while (hEnd > 0 && isWs(hEnd - 1)) hEnd--;
			let tStart = cut + 1;
			while (tStart < len && isWs(tStart)) tStart++;
			if (hEnd <= 0 || tStart >= len) continue;
			const wHead = prefix[hEnd]!;
			const wTail = total - prefix[tStart]!;
			const width = Math.max(wHead, wTail);
			if (width < bestWidth) {
				bestWidth = width;
				bestCut = cut;
			}
		}
	} else {
		for (let cut = 1; cut < len; cut++) {
			const wHead = prefix[cut]!;
			const wTail = total - wHead;
			const width = Math.max(wHead, wTail);
			if (width < bestWidth) {
				bestWidth = width;
				bestCut = cut;
			}
		}
	}
	if (bestCut < 0) return [text, ""];
	const head = text.slice(0, offsets[bestCut]!).trimEnd();
	const tail = text
		.slice(offsets[hasSpaces ? bestCut + 1 : bestCut]!)
		.trimStart();
	return [head, tail];
}
