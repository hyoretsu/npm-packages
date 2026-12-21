import { parseArgs } from "node:util";
import {
	DEFAULT_DOTENV,
	DEFAULT_LOCAL,
	DEFAULT_ORDER,
	FORMATS,
	isFormat,
	parseOrder,
	type SopsFormat,
	type Source,
	UsageError,
} from "./options";

export interface CliArguments {
	command: string[];
	dotenv: string[];
	files: string[];
	format?: SopsFormat;
	help: boolean;
	local: string[];
	order: Source[];
	version: boolean;
}

export const USAGE = `Usage: sops-run [options] [file...] -- <command...>

Runs <command> with the variables of the SOPS-encrypted <file>s decrypted in memory (nothing is written to disk).
\`local.enc.env\` is loaded automatically when it exists, so no <file> is needed for it.

Options:
  -o, --order <sources>  Priority of the sources, highest first, comma separated (default: sops,dotenv,env)
                           sops    the decrypted files (empty values are ignored)
                           env     the machine environment
                           dotenv  the plaintext dotenv files below
                         "sops" and "dotenv" are disabled when left out; the machine environment is always
                         inherited and ranks last when "env" is left out.
  -d, --dotenv <path>    A plaintext dotenv file, repeatable (default: .env). Missing files are ignored.
  -l, --local <path>     A per-person SOPS file, repeatable (default: local.enc.env). Loaded when present, silently
                         skipped otherwise, and layered over the <file>s, so it wins over them.
      --no-local         Do not load any per-person file
  -f, --format <format>  Format of the SOPS files: ${FORMATS.join(", ")} (default: from the extension, dotenv when unknown)
  -h, --help             Show this help
  -v, --version          Show the version

With several files of the same kind, later ones win. A missing file, a missing sops or a failed decryption only
skips that file, with a warning.`;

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
		files: positionals,
		help: values.help === true,
		local: values["no-local"] ? [] : values.local?.length ? values.local : [...DEFAULT_LOCAL],
		order: values.order === undefined ? [...DEFAULT_ORDER] : parseOrder(values.order),
		version: values.version === true,
	};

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
			dotenv: { multiple: true, short: "d", type: "string" },
			format: { short: "f", type: "string" },
			help: { short: "h", type: "boolean" },
			local: { multiple: true, short: "l", type: "string" },
			"no-local": { type: "boolean" },
			order: { short: "o", type: "string" },
			version: { short: "v", type: "boolean" },
		},
	});
}
