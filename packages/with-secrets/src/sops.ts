import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, extname } from "node:path";
import type { SopsFormat } from "./options";

/** Infers the SOPS input format from the file name (`dev.enc.env`, `beta.enc.yaml`, `.env`); dotenv when unknown. */
export function inferFormat(path: string): SopsFormat {
	const name = basename(path).toLowerCase();
	switch (extname(name)) {
		case ".json":
			return "json";
		case ".yaml":
		case ".yml":
			return "yaml";
		case ".ini":
			return "ini";
		default:
			return "dotenv";
	}
}

/** Decrypts `path` with `sops decrypt`, in memory. Returns undefined (after warning) when it cannot be read. */
export function decryptFile(
	path: string,
	format: SopsFormat | undefined,
	warn: (message: string) => void,
): Record<string, string> | undefined {
	if (!existsSync(path)) {
		warn(`${path} not found; skipping it`);
		return undefined;
	}

	const result = spawnSync(
		"sops",
		["decrypt", "--input-type", format ?? inferFormat(path), "--output-type", "json", path],
		{
			encoding: "utf8",
			maxBuffer: 64 * 1024 * 1024,
		},
	);
	if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
		warn("sops is not installed; skipping the encrypted files");
		return undefined;
	}
	if (result.error || result.status !== 0) {
		const reason = result.error?.message ?? result.stderr.trim().split("\n")[0];
		warn(`could not decrypt ${path}: ${reason}; skipping it`);
		return undefined;
	}

	return flatten(path, JSON.parse(result.stdout) as Record<string, unknown>, warn);
}

/** Keeps top-level scalars as strings; nested objects and arrays (yaml/json/ini sections) are not variables. */
function flatten(
	path: string,
	data: Record<string, unknown>,
	warn: (message: string) => void,
): Record<string, string> {
	const variables: Record<string, string> = {};
	const ignored: string[] = [];
	for (const [key, value] of Object.entries(data)) {
		if (typeof value === "string") variables[key] = value;
		else if (typeof value === "number" || typeof value === "boolean") variables[key] = String(value);
		else if (value !== null) ignored.push(key);
	}
	if (ignored.length > 0) warn(`${path}: ignoring non-scalar keys (${ignored.join(", ")})`);
	return variables;
}
