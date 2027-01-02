#!/usr/bin/env node

import { createRequire } from "node:module";
import { parseCliArguments, USAGE } from "./args";
import { UsageError } from "./options";
import { resolveEnv } from "./resolve";
import { run } from "./run";
import { runSet, SET_USAGE } from "./set";

async function main(): Promise<number> {
	const argv = process.argv.slice(2);
	const editing = argv[0] === "set" && !argv.includes("--");
	try {
		if (editing) return await runSet(argv.slice(1));

		const args = parseCliArguments(argv);
		if (args.help) {
			console.log(USAGE);
			return 0;
		}
		if (args.version) {
			console.log((createRequire(import.meta.url)("../package.json") as { version: string }).version);
			return 0;
		}
		return await run(args.command, resolveEnv(args), { cwd: args.cwd });
	} catch (error) {
		if (!(error instanceof UsageError)) throw error;
		console.error(`sops-run: ${error.message}\n\n${editing ? SET_USAGE : USAGE}`);
		return 2;
	}
}

process.exit(await main());
