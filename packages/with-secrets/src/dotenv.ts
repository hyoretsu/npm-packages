import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

/** Parses dotenv content with Node's own parser (quotes, comments, `export`, multiline values). */
export function parseDotenv(content: string): Record<string, string> {
	return Object.fromEntries(
		Object.entries(parseEnv(content)).filter(
			(entry): entry is [string, string] => entry[1] !== undefined,
		),
	);
}

/** Merges the existing files in order, later ones overriding earlier ones. Missing files are skipped silently. */
export function loadDotenvFiles(paths: readonly string[]): Record<string, string> {
	const merged: Record<string, string> = {};
	for (const path of paths) {
		if (!existsSync(path)) continue;
		Object.assign(merged, parseDotenv(readFileSync(path, "utf8")));
	}
	return merged;
}
