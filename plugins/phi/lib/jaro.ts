/** Global flag: use it only with `.replace`, never `.test`/`.exec` (they keep `lastIndex`) */
export const JARO_PUNCT =
	/[\s~`!@#$%^&*()\-=_+[\]「」『』{}|;:'",<.>/?！￥…（）—【】、；‘’：“”，《。》？↑↓←→]/g;

let m1Buf = new Uint8Array(64);
let m2Buf = new Uint8Array(64);

/** Expects strings the caller already folded (no trim, case or punctuation handling) */
export function jaroWinkler(s1: string, s2: string): number {
	const len1 = s1.length;
	const len2 = s2.length;
	if (len1 === 0 || len2 === 0) return 0;
	if (s1 === s2) return 1;

	if (len1 > m1Buf.length) m1Buf = new Uint8Array(len1);
	if (len2 > m2Buf.length) m2Buf = new Uint8Array(len2);
	m1Buf.fill(0, 0, len1);
	m2Buf.fill(0, 0, len2);

	const range = (Math.max(len1, len2) >> 1) - 1;
	let m = 0;

	for (let i = 0; i < len1; i++) {
		const low = i >= range ? i - range : 0;
		const high = i + range < len2 ? i + range : len2 - 1;
		const ch = s1.charCodeAt(i);
		for (let j = low; j <= high; j++) {
			if (!m2Buf[j] && ch === s2.charCodeAt(j)) {
				m++;
				m1Buf[i] = 1;
				m2Buf[j] = 1;
				break;
			}
		}
	}
	if (m === 0) return 0;

	let k = 0;
	let nTrans = 0;
	for (let i = 0; i < len1; i++) {
		if (m1Buf[i]) {
			while (!m2Buf[k]) k++;
			if (s1.charCodeAt(i) !== s2.charCodeAt(k)) nTrans++;
			k++;
		}
	}

	let weight = (m / len1 + m / len2 + (m - nTrans / 2) / m) / 3;
	if (weight > 0.7) {
		const limit = Math.min(len1, len2, 4);
		let l = 0;
		while (l < limit && s1.charCodeAt(l) === s2.charCodeAt(l)) l++;
		weight += l * 0.1 * (1 - weight);
	}
	return weight;
}
