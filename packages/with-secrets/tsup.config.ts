import type { Options } from "tsup";

const shared: Options = {
	outDir: "dist",
	skipNodeModulesBundle: true,
	target: "node20",
};

export const tsup: Options[] = [
	{
		...shared,
		clean: true,
		dts: true,
		entry: { index: "src/index.ts" },
		format: ["cjs", "esm"],
	},
	{
		...shared,
		clean: false,
		dts: false,
		entry: { cli: "src/cli.ts" },
		format: ["esm"],
	},
];
