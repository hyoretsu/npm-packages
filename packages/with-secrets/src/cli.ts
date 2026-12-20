#!/usr/bin/env node

import { createRequire } from "node:module";
import { parseCliArguments, USAGE } from "./args";
import { UsageError } from "./options";
import { resolveEnv } from "./resolve";
import { run } from "./run";

async function main(): Promise<number> {
	let args: ReturnType<typeof parseCliArguments>;
	try {
		args = parseCliArguments(process.argv.slice(2));
	} catch (error) {
		if (!(error instanceof UsageError)) throw error;
		console.error(`with-secrets: ${error.message}\n\n${USAGE}`);
		return 2;
	}

	if (args.help) {
		console.log(USAGE);
		return 0;
	}
	if (args.version) {
		console.log((createRequire(import.meta.url)("../package.json") as { version: string }).version);
		return 0;
	}

	const env = resolveEnv({
		dotenv: args.dotenv,
		files: args.files,
		format: args.format,
		order: args.order,
	});
	return run(args.command, env);
}

process.exit(await main());
