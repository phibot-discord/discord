export function heightInputs(
	partial: boolean,
	heightId: string,
	storedHeight: number | undefined,
): { heightKey?: string; height?: number } {
	if (partial) return {};
	return { heightKey: heightId, height: storedHeight };
}
