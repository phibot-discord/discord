import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PREFIXES = ["CLOUDFLARE_", "PHI_", "TAP_"];

for (const name of Object.keys(process.env)) {
	if (PREFIXES.some((p) => name.startsWith(p))) delete process.env[name];
}

const illCache = mkdtempSync(join(tmpdir(), "phi-test-"));
const radarCache = mkdtempSync(join(tmpdir(), "phi-test-"));
process.env.PHI_ILL_CACHE = illCache;
process.env.PHI_RADAR_CACHE = radarCache;

process.on("exit", () => {
	for (const dir of [illCache, radarCache]) {
		rmSync(dir, { recursive: true, force: true });
	}
});
