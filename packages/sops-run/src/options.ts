export const SOURCES = ["sops", "env", "dotenv"] as const;
/** Where a variable can come from: decrypted SOPS files, the machine environment or plaintext dotenv files. */
export type Source = (typeof SOURCES)[number];

export const FORMATS = ["dotenv", "ini", "json", "yaml"] as const;
/** Input formats of SOPS files (flat key/value content). */
export type SopsFormat = (typeof FORMATS)[number];

/** Highest priority first. */
export const DEFAULT_ORDER: readonly Source[] = ["sops", "env", "dotenv"];
export const DEFAULT_DOTENV: readonly string[] = [".env"];
/** Per-person encrypted files, loaded automatically (like `.env`) when present and layered over the explicit files. */
export const DEFAULT_LOCAL: readonly string[] = ["local.enc.env"];

export class UsageError extends Error {}

export function isSource(value: string): value is Source {
	return (SOURCES as readonly string[]).includes(value);
}

export function isFormat(value: string): value is SopsFormat {
	return (FORMATS as readonly string[]).includes(value);
}

/** Parses `sops,env,dotenv`: comma separated sources, highest priority first, no duplicates. */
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
