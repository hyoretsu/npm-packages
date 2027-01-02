import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadDotenvFiles } from "./dotenv";
import {
	DEFAULT_DOTENV,
	DEFAULT_ENVIRONMENT,
	DEFAULT_LOCAL,
	DEFAULT_ORDER,
	defaultsFile,
	sharedFile,
	type SopsFormat,
	type Source,
} from "./options";
import { decryptFile } from "./sops";

export interface ResolveOptions {
	/** Directory the files are relative to. Default: the working directory. */
	cwd?: string;
	/** Plaintext dotenv files, later ones winning. Default: `[".env"]`. */
	dotenv?: readonly string[];
	/** The machine environment. Default: `process.env`; pass `{}` to get only what the files define. */
	env?: NodeJS.ProcessEnv;
	/** Names the automatic files: `<environment>.enc.env` and `.env.<environment>`. Default: `"dev"`. */
	environment?: string;
	/**
	 * Shared SOPS files, later ones winning; a missing one warns. Default: `<environment>.enc.env`, skipped silently
	 * when absent.
	 */
	files?: readonly string[];
	/** Force the SOPS input format instead of inferring it from each extension. */
	format?: SopsFormat;
	/** Per-person SOPS files, skipped silently when absent. Default: `["local.enc.env"]`; pass `[]` to disable. */
	local?: readonly string[];
	/** Sources by priority, highest first. Default: `["local", "dotenv", "env", "sops", "defaults"]`. */
	order?: readonly Source[];
	/** Receives the skip warnings. Default: `console.warn` prefixed with `sops-run:`. */
	warn?: (message: string) => void;
}

/**
 * Builds the environment of the child: every variable resolves on its own, taking the first source of `order` that
 * defines it. Sources left out of `order` are disabled, with two exceptions: the machine environment is always
 * inherited and ranks last, and `local` ranks right above `sops` when only the latter is listed. Empty values of any
 * file count as unset, so they neither shadow another source nor reach the child.
 */
export function resolveEnv(options: ResolveOptions = {}): NodeJS.ProcessEnv {
	const { format } = options;
	const environment = options.environment ?? DEFAULT_ENVIRONMENT;
	const env = options.env ?? process.env;
	const warn = options.warn ?? ((message: string) => console.warn(`sops-run: ${message}`));
	const at = (paths: readonly string[]) => paths.map(path => resolve(options.cwd ?? ".", path));
	const present = (paths: readonly string[]) => at(paths).filter(path => existsSync(path));

	const loaders: Record<Source, () => Record<string, string | undefined>> = {
		defaults: () => filled(loadDotenvFiles(at([defaultsFile(environment)]))),
		dotenv: () => filled(loadDotenvFiles(at(options.dotenv ?? DEFAULT_DOTENV))),
		env: () => env,
		local: () => loadSops(present(options.local ?? DEFAULT_LOCAL), format, warn),
		sops: () =>
			loadSops(
				options.files?.length ? at(options.files) : present([sharedFile(environment)]),
				format,
				warn,
			),
	};

	// Lowest priority first, so higher ones overwrite.
	const merged: NodeJS.ProcessEnv = {};
	for (const source of ranked(options.order ?? DEFAULT_ORDER).reverse())
		Object.assign(merged, loaders[source]());
	return merged;
}

/** The order with its two implicit entries: `local` above `sops`, and the machine environment as the floor. */
function ranked(order: readonly Source[]): Source[] {
	const sources = order.flatMap((source): Source[] =>
		source === "sops" && !order.includes("local") ? ["local", "sops"] : [source],
	);
	return sources.includes("env") ? sources : [...sources, "env"];
}

const filled = (variables: Record<string, string>) =>
	Object.fromEntries(Object.entries(variables).filter(([, value]) => value !== ""));

function loadSops(
	files: readonly string[],
	format: SopsFormat | undefined,
	warn: (message: string) => void,
): Record<string, string> {
	const merged: Record<string, string> = {};
	for (const file of files) Object.assign(merged, filled(decryptFile(file, format, warn) ?? {}));
	return merged;
}
