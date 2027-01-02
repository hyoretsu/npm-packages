import { parseArgs } from "node:util";
import {
	DEFAULT_DOTENV,
	DEFAULT_ENVIRONMENT,
	DEFAULT_LOCAL,
	DEFAULT_ORDER,
	FORMATS,
	isFormat,
	parseEnvironment,
	parseOrder,
	type SopsFormat,
	type Source,
	UsageError,
} from "./options";

export interface CliArguments {
	command: string[];
	cwd?: string;
	dotenv: string[];
	environment: string;
	files: string[];
	format?: SopsFormat;
	help: boolean;
	local: string[];
	order: Source[];
	version: boolean;
}

export const USAGE = `Usage: sops-run [options] [file...] -- <command...>
       sops-run set <KEY> [--env <name>] [file...]

Runs <command> with the variables of the environment's files, decrypted in memory (nothing is written to disk).
\`set\` changes one variable in every SOPS file of an environment that has it (see \`sops-run set --help\`).

Each variable comes from the first of these sources that defines it; missing files are skipped:
  local     local.enc.env     per-person values, SOPS-encrypted
  dotenv    .env              per-person values, plaintext
  env                         the machine environment
  sops      <name>.enc.env    values the team shares, SOPS-encrypted; replaced by the <file>s when given
  defaults  .env.<name>       plaintext, non-sensitive defaults

Options:
  -e, --env <name>       Environment that names the last two files (default: ${DEFAULT_ENVIRONMENT})
  -C, --cwd <dir>        Directory of the files and of the command (default: the current one)
  -o, --order <sources>  Priority of the sources, highest first, comma separated (default: ${DEFAULT_ORDER.join(",")})
                         A source left out is disabled, except that the machine environment is always inherited (last)
                         and "local" ranks right above "sops" when only "sops" is listed.
  -d, --dotenv <path>    A per-person plaintext file, repeatable (default: .env)
  -l, --local <path>     A per-person SOPS file, repeatable (default: local.enc.env)
      --no-local         Do not load any per-person SOPS file
  -f, --format <format>  Format of the SOPS files: ${FORMATS.join(", ")} (default: from the extension, dotenv when unknown)
  -h, --help             Show this help
  -v, --version          Show the version

With several files of the same kind, later ones win. Empty values count as unset. A missing <file>, a missing sops or a
failed decryption only skips that file, with a warning.`;

/** Splits `[options] <file...> -- <command...>`; throws UsageError on anything malformed. */
export function parseCliArguments(argv: string[]): CliArguments {
	const separator = argv.indexOf("--");
	const own = separator === -1 ? argv : argv.slice(0, separator);
	const command = separator === -1 ? [] : argv.slice(separator + 1);

	let parsed: ReturnType<typeof parse>;
	try {
		parsed = parse(own);
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error));
	}
	const { positionals, values } = parsed;

	const result: CliArguments = {
		command,
		dotenv: values.dotenv?.length ? values.dotenv : [...DEFAULT_DOTENV],
		environment: parseEnvironment(values.env ?? DEFAULT_ENVIRONMENT),
		files: positionals,
		help: values.help === true,
		local: values["no-local"] ? [] : values.local?.length ? values.local : [...DEFAULT_LOCAL],
		order: values.order === undefined ? [...DEFAULT_ORDER] : parseOrder(values.order),
		version: values.version === true,
	};
	if (values.cwd !== undefined) result.cwd = values.cwd;

	if (values.format !== undefined) {
		if (!isFormat(values.format))
			throw new UsageError(`Unknown format "${values.format}" (expected ${FORMATS.join(", ")}).`);
		result.format = values.format;
	}
	if (result.help || result.version) return result;
	if (result.command.length === 0) throw new UsageError('Missing command: put it after "--".');
	return result;
}

function parse(args: string[]) {
	return parseArgs({
		allowPositionals: true,
		args,
		options: {
			cwd: { short: "C", type: "string" },
			dotenv: { multiple: true, short: "d", type: "string" },
			env: { short: "e", type: "string" },
			format: { short: "f", type: "string" },
			help: { short: "h", type: "boolean" },
			local: { multiple: true, short: "l", type: "string" },
			"no-local": { type: "boolean" },
			order: { short: "o", type: "string" },
			version: { short: "v", type: "boolean" },
		},
	});
}
