import { existsSync } from "node:fs";
import { loadDotenvFiles } from "./dotenv";
import { DEFAULT_DOTENV, DEFAULT_LOCAL, DEFAULT_ORDER, type SopsFormat, type Source } from "./options";
import { decryptFile } from "./sops";

export interface ResolveOptions {
	/** Plaintext dotenv files, later ones winning. Default: `[".env"]`. */
	dotenv?: readonly string[];
	/** The machine environment. Default: `process.env`. */
	env?: NodeJS.ProcessEnv;
	/** SOPS files, later ones winning. */
	files: readonly string[];
	/** Force the SOPS input format instead of inferring it from each extension. */
	format?: SopsFormat;
	/**
	 * Per-person SOPS files, layered over `files` (they win) and skipped silently when absent, like `.env`.
	 * Default: `["local.enc.env"]`; pass `[]` to disable.
	 */
	local?: readonly string[];
	/** Sources by priority, highest first. Default: `["sops", "dotenv", "env"]`. */
	order?: readonly Source[];
	/** Receives the skip warnings. Default: `console.warn` prefixed with `sops-run:`. */
	warn?: (message: string) => void;
}

/**
 * Builds the environment of the child: every variable resolves on its own, taking the first source of `order` that
 * defines it. "sops" and "dotenv" are disabled when left out of `order`; the machine environment is always inherited
 * and ranks last when "env" is left out. The `local` files are optional extras of the "sops" source. Empty values of the SOPS files are ignored (they keep optional features off).
 */
export function resolveEnv(options: ResolveOptions): NodeJS.ProcessEnv {
	const { files, format } = options;
	const dotenv = options.dotenv ?? DEFAULT_DOTENV;
	const env = options.env ?? process.env;
	const local = (options.local ?? DEFAULT_LOCAL).filter(path => existsSync(path));
	const order = options.order ?? DEFAULT_ORDER;
	const warn = options.warn ?? ((message: string) => console.warn(`sops-run: ${message}`));

	const loaders: Record<Source, () => Record<string, string | undefined>> = {
		dotenv: () => loadDotenvFiles(dotenv),
		env: () => env,
		sops: () => loadSops([...files, ...local], format, warn),
	};

	// Lowest priority first, so higher ones overwrite; the machine environment is the floor when it is not ranked.
	const ranked = [...order].reverse();
	const layers = order.includes("env") ? ranked : ["env" as const, ...ranked];
	const merged: NodeJS.ProcessEnv = {};
	for (const source of layers) Object.assign(merged, loaders[source]());
	return merged;
}

function loadSops(
	files: readonly string[],
	format: SopsFormat | undefined,
	warn: (message: string) => void,
): Record<string, string> {
	const merged: Record<string, string> = {};
	for (const file of files) {
		const variables = decryptFile(file, format, warn);
		if (!variables) continue;
		for (const [key, value] of Object.entries(variables)) if (value !== "") merged[key] = value;
	}
	return merged;
}
