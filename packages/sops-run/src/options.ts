export const SOURCES = ["local", "dotenv", "env", "sops", "defaults"] as const;
/**
 * Where a variable can come from: the per-person SOPS file, the per-person plaintext dotenv file, the machine
 * environment, the shared SOPS file of the environment or its plaintext defaults.
 */
export type Source = (typeof SOURCES)[number];

export const FORMATS = ["dotenv", "ini", "json", "yaml"] as const;
/** Input formats of SOPS files (flat key/value content). */
export type SopsFormat = (typeof FORMATS)[number];

/** Highest priority first: what belongs to the person, then the machine, then what the team shares. */
export const DEFAULT_ORDER: readonly Source[] = ["local", "dotenv", "env", "sops", "defaults"];
export const DEFAULT_ENVIRONMENT = "dev";
export const DEFAULT_DOTENV: readonly string[] = [".env"];
/** Per-person encrypted files, loaded automatically (like `.env`) when present. */
export const DEFAULT_LOCAL: readonly string[] = ["local.enc.env"];

/** Shared encrypted file of an environment: `dev.enc.env`. */
export const sharedFile = (environment: string) => `${environment}.enc.env`;
/** Plaintext, non-sensitive defaults of an environment: `.env.dev`. */
export const defaultsFile = (environment: string) => `.env.${environment}`;

export class UsageError extends Error {}

export function isSource(value: string): value is Source {
	return (SOURCES as readonly string[]).includes(value);
}

export function isFormat(value: string): value is SopsFormat {
	return (FORMATS as readonly string[]).includes(value);
}

/** An environment names files, so it cannot contain a path separator. */
export function parseEnvironment(value: string): string {
	if (!/^[A-Za-z0-9_][\w.-]*$/.test(value)) throw new UsageError(`Invalid environment name "${value}".`);
	return value;
}

/** Parses `local,env,sops`: comma separated sources, highest priority first, no duplicates. */
export function parseOrder(value: string): Source[] {
	const order: Source[] = [];
	for (const raw of value.split(",")) {
		const name = raw.trim();
		if (!isSource(name))
			throw new UsageError(`Unknown source "${name}" in --order (expected ${SOURCES.join(", ")}).`);
		if (order.includes(name)) throw new UsageError(`Source "${name}" is repeated in --order.`);
		order.push(name);
	}
	return order;
}
