import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const hasSops =
	spawnSync("sops", ["--version"]).status === 0 && spawnSync("age-keygen", ["--help"]).status !== null;

export interface Workspace {
	/** Writes a file encrypted for the workspace key; the format comes from the extension. */
	encrypted(name: string, content: string): string;
	key: string;
	path(name: string): string;
	plain(name: string, content: string): string;
	remove(): void;
}

/** A temporary directory with its own age key, exported as SOPS_AGE_KEY for the current process. */
export function createWorkspace(): Workspace {
	const directory = mkdtempSync(join(tmpdir(), "with-secrets-"));
	const generated = spawnSync("age-keygen", [], { encoding: "utf8" });
	const key = generated.stdout
		.split("\n")
		.filter(line => line.startsWith("AGE-SECRET-KEY"))
		.join("");
	const recipient = /public key: (age1\w+)/.exec(generated.stderr + generated.stdout)?.[1] ?? "";
	process.env.SOPS_AGE_KEY = key;

	const path = (name: string) => join(directory, name);
	return {
		encrypted(name, content) {
			const plaintext = path(`plain-${name}`);
			writeFileSync(plaintext, content);
			const format = name.endsWith(".json")
				? "json"
				: /\.ya?ml$/.test(name)
					? "yaml"
					: name.endsWith(".ini")
						? "ini"
						: "dotenv";
			const result = spawnSync(
				"sops",
				["encrypt", "--age", recipient, "--input-type", format, "--output-type", format, plaintext],
				{
					encoding: "utf8",
				},
			);
			if (result.status !== 0) throw new Error(result.stderr);
			writeFileSync(path(name), result.stdout);
			rmSync(plaintext);
			return path(name);
		},
		key,
		path,
		plain(name, content) {
			writeFileSync(path(name), content);
			return path(name);
		},
		remove: () => rmSync(directory, { force: true, recursive: true }),
	};
}
