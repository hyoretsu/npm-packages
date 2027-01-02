import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import { DEFAULT_ENVIRONMENT, DEFAULT_LOCAL, parseEnvironment, UsageError } from "./options";
import { inferFormat } from "./sops";

export const SET_USAGE = `Usage: sops-run set <KEY> [--env <name>] [--cwd <dir>] [file...]

Changes one variable in every SOPS file of an environment that already has it. The value is asked without being shown,
or read from stdin when it is piped; it is never an argument, so it reaches neither the shell history nor \`ps\`.

Without <file>s, the files are the \`*.enc.*\` ones of the Git repository under the directory whose name or folder is the
environment: dev.enc.env, prod.enc.yaml, production.enc.env, overlays/prod/secret.enc.yaml. For ${DEFAULT_ENVIRONMENT}, a
local.enc.env that has the variable is changed instead of the shared file beside it, because it wins over that file.
Kubernetes SopsSecret documents are changed under \`stringData\`.

Options:
  -e, --env <name>  Environment to change (default: ${DEFAULT_ENVIRONMENT})
  -C, --cwd <dir>   Only look under this directory (default: the current one)
  -h, --help        Show this help`;

/** Spellings of one environment in file and folder names. */
const ALIASES = [
	["dev", "development"],
	["prod", "production"],
];

const spellings = (environment: string) =>
	ALIASES.find(names => names.includes(environment)) ?? [environment];
const isLocal = (file: string) => DEFAULT_LOCAL.includes(basename(file));

/** Whether the path of a SOPS file names `environment`; the per-person files belong to the development one. */
export function belongsTo(file: string, environment: string): boolean {
	const names = spellings(environment);
	if (isLocal(file)) return names.includes(DEFAULT_ENVIRONMENT);
	const parts = file.split(/[\\/]/);
	const name = (parts.pop() ?? "").replace(/\.enc\..*$/, "");
	return [...parts, name].some(part => names.includes(part));
}

function git(args: string[], cwd: string): string {
	const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
	if (result.status !== 0)
		throw new UsageError("Not in a Git repository: name the files to change after the variable.");
	return result.stdout;
}

/** SOPS files of `environment` under `cwd` in its repository, ignored per-person ones included, relative to `cwd`. */
export function findSopsFiles(cwd: string, environment: string): string[] {
	// `cwd` itself may be the folder that names the environment.
	const prefix = git(["rev-parse", "--show-prefix"], cwd).trim();
	const args = ["ls-files", "-z", "--cached", "--others", "--exclude=node_modules", "--", "*.enc.*"];
	return [...new Set(git(args, cwd).split("\0").filter(Boolean))]
		.filter(file => belongsTo(prefix + file, environment) && existsSync(resolve(cwd, file)))
		.sort();
}

type Path = (number | string)[];

/** Where a decrypted document holds `key`: at the top level, or in the `stringData` of a Kubernetes Secret. */
export function findKey(document: unknown, key: string, parents: Path = []): Path[] {
	if (typeof document !== "object" || document === null) return [];
	return Object.entries(document).flatMap(([name, value]) => {
		const path = [...parents, Array.isArray(document) ? Number(name) : name];
		if (typeof value === "object" && value !== null) return findKey(value, key, path);
		return name === key && (parents.length === 0 || parents.at(-1) === "stringData") ? [path] : [];
	});
}

export interface Target {
	file: string;
	paths: Path[];
}

const sops = (args: string[], cwd: string, input?: string) => {
	const result = spawnSync("sops", args, { cwd, encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 });
	if (result.error) throw new Error(`could not run sops: ${result.error.message}`);
	if (result.status !== 0) throw new Error(result.stderr.trim().split("\n")[0]);
	return result.stdout;
};

export interface SetOptions {
	cwd?: string;
	environment?: string;
	/** The files to change, instead of looking for the ones of the environment. */
	files?: readonly string[];
}

/** The files `setVariable` would change, with the place of `key` in each. Throws when one of them cannot be read. */
export function findTargets(key: string, options: SetOptions = {}): Target[] {
	const cwd = resolve(options.cwd ?? ".");
	const environment = options.environment ?? DEFAULT_ENVIRONMENT;
	const files = options.files?.length ? options.files : findSopsFiles(cwd, environment);
	// SOPS keeps names readable, so only the files that mention the variable have to be decrypted.
	const mentions = new RegExp(`^[\\s{,-]*"?${key}"?\\s*[:=]`, "m");
	const targets = files.flatMap((file): Target[] => {
		if (!mentions.test(readFileSync(resolve(cwd, file), "utf8"))) return [];
		const args = ["decrypt", "--input-type", inferFormat(file), "--output-type", "json", file];
		let document: unknown;
		try {
			document = JSON.parse(sops(args, cwd));
		} catch (error) {
			throw new Error(`cannot open ${file}: ${(error as Error).message}`);
		}
		const paths = findKey(document, key);
		return paths.length ? [{ file, paths }] : [];
	});
	if (options.files?.length) return targets;
	const overridden = new Set(targets.filter(({ file }) => isLocal(file)).map(({ file }) => dirname(file)));
	return targets.filter(({ file }) => isLocal(file) || !overridden.has(dirname(file)));
}

/** Writes `value` in every target through `sops set`, or leaves all of them as they were when one fails. */
export function setVariable(targets: readonly Target[], value: string, cwd = "."): void {
	const originals = targets.map(({ file }) => {
		const path = resolve(cwd, file);
		return { content: readFileSync(path), path };
	});
	try {
		for (const { file, paths } of targets)
			for (const path of paths) {
				const index = path.map(part => `[${JSON.stringify(part)}]`).join("");
				sops(["set", "--value-stdin", file, index], resolve(cwd), JSON.stringify(value));
			}
	} catch (error) {
		for (const { content, path } of originals) writeFileSync(path, content);
		throw new Error(`nothing was changed: ${(error as Error).message}`);
	}
}

async function readValue(question: string): Promise<string> {
	if (!process.stdin.isTTY) {
		const chunks: Buffer[] = [];
		for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
		return Buffer.concat(chunks)
			.toString("utf8")
			.replace(/\r?\n$/, "");
	}
	const output = new Writable({ write: (_chunk, _encoding, done) => done() });
	const terminal = createInterface({ input: process.stdin, output, terminal: true });
	// Only now: creating the interface turns the terminal's own echo off.
	process.stderr.write(question);
	return new Promise((done, fail) => {
		const lines: string[] = [];
		terminal.on("line", line => {
			// The other lines of a paste arrive right after the first; closing at once would hand them to the shell.
			if (lines.push(line) === 1) setTimeout(() => terminal.close(), 100);
		});
		// Also reached without an answer, on Ctrl-C and Ctrl-D.
		terminal.once("close", () => {
			process.stderr.write("\n");
			if (lines.length > 1)
				fail(new Error("the value has several lines: pipe it in (`sops-run set KEY < file`)"));
			else done(lines[0] ?? "");
		});
	});
}

/** `sops-run set`: resolves with the exit code. */
export async function runSet(argv: string[]): Promise<number> {
	let parsed: ReturnType<typeof parse>;
	try {
		parsed = parse(argv);
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error));
	}
	const { positionals, values } = parsed;
	if (values.help) {
		console.log(SET_USAGE);
		return 0;
	}
	const [key, ...files] = positionals;
	if (!key) throw new UsageError("Missing the variable to change.");
	if (!/^[A-Za-z_]\w*$/.test(key))
		throw new UsageError("Pass only the name of the variable; its value is asked or read from stdin.");
	const environment = parseEnvironment(values.env ?? DEFAULT_ENVIRONMENT);

	try {
		const targets = findTargets(key, { cwd: values.cwd, environment, files });
		if (targets.length === 0) {
			const where = files.length ? files.join(", ") : `the SOPS files of "${environment}"`;
			console.error(`sops-run: ${key} is not in ${where}. Add it first with \`sops <file>\`.`);
			return 1;
		}
		console.error(`${key} (${environment}):\n${targets.map(({ file }) => `  ${file}`).join("\n")}`);
		const value = await readValue("New value (hidden): ");
		if (value === "") {
			console.error("sops-run: no value given; nothing was changed.");
			return 1;
		}
		setVariable(targets, value, values.cwd);
		console.error(`Changed ${targets.length} file${targets.length === 1 ? "" : "s"}.`);
		return 0;
	} catch (error) {
		if (error instanceof UsageError) throw error;
		console.error(`sops-run: ${error instanceof Error ? error.message : String(error)}`);
		return 1;
	}
}

function parse(args: string[]) {
	return parseArgs({
		allowPositionals: true,
		args,
		options: {
			cwd: { short: "C", type: "string" },
			env: { short: "e", type: "string" },
			help: { short: "h", type: "boolean" },
		},
	});
}
