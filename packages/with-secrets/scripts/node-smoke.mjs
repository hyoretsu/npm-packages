// Runs the built CLI under Node (not Bun): plaintext sources only, so it needs no sops.
/* global console, process, URL */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "with-secrets-smoke-"));
try {
	writeFileSync(join(directory, ".env"), "A=dotenv\nB=dotenv\n");
	const { B: _b, ...base } = process.env;
	const result = spawnSync(
		process.execPath,
		[
			cli,
			"missing.enc.env",
			"--",
			process.execPath,
			"-e",
			"console.log(process.env.A + ',' + process.env.B)",
		],
		{ cwd: directory, encoding: "utf8", env: { ...base, A: "env" } },
	);
	if (result.status !== 0 || result.stdout.trim() !== "env,dotenv") {
		console.error(result.stdout, result.stderr);
		process.exit(1);
	}
	console.log("node smoke ok");
} finally {
	rmSync(directory, { force: true, recursive: true });
}
