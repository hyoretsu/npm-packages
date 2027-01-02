import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveEnv } from "./resolve";
import { inferFormat } from "./sops";
import { createWorkspace, hasSops } from "./test-utils";

const workspace = hasSops ? createWorkspace() : undefined;
afterAll(() => workspace?.remove());

const warnings: string[] = [];
const warn = (message: string) => void warnings.push(message);

describe("inferFormat", () => {
	test("reads the extension", () => {
		expect(inferFormat("dev.enc.env")).toBe("dotenv");
		expect(inferFormat(".env")).toBe("dotenv");
		expect(inferFormat("beta.enc.yaml")).toBe("yaml");
		expect(inferFormat("beta.enc.yml")).toBe("yaml");
		expect(inferFormat("a.enc.json")).toBe("json");
		expect(inferFormat("a.enc.ini")).toBe("ini");
		expect(inferFormat("unknown")).toBe("dotenv");
	});
});

describe("resolveEnv without sops files", () => {
	test("orders env against dotenv", () => {
		const dotenv = workspace?.plain("o.env", "A=dotenv\nB=dotenv\n") ?? "";
		if (!workspace) return;
		const env = { A: "env", PATH: "/bin" };
		expect(resolveEnv({ dotenv: [dotenv], env, files: [], order: ["env", "dotenv"] })).toMatchObject({
			A: "env",
			B: "dotenv",
		});
		expect(resolveEnv({ dotenv: [dotenv], env, files: [], order: ["dotenv", "env"] })).toMatchObject({
			A: "dotenv",
			B: "dotenv",
		});
	});

	test("keeps the machine environment when env is not ranked", () => {
		const merged = resolveEnv({ env: { PATH: "/bin" }, files: [], order: [] });
		expect(merged.PATH).toBe("/bin");
	});

	test("warns and skips missing and undecryptable files", () => {
		warnings.length = 0;
		const merged = resolveEnv({ dotenv: [], env: { A: "env" }, files: ["/nonexistent/x.enc.env"], warn });
		expect(merged).toEqual({ A: "env" });
		expect(warnings[0]).toContain("not found");
	});
});

describe.skipIf(!hasSops)("resolveEnv with sops", () => {
	test("resolves each variable by priority and ignores empty secrets", () => {
		const file = workspace!.encrypted("a.enc.env", "A=sops\nEMPTY=\n");
		const dotenv = workspace!.plain("b.env", "A=dotenv\nB=dotenv\nEMPTY=dotenv\n");
		const env = { A: "env", B: "env", C: "env", EMPTY: "env" };

		expect(resolveEnv({ dotenv: [dotenv], env, files: [file] })).toEqual({
			A: "dotenv",
			B: "dotenv",
			C: "env",
			EMPTY: "dotenv",
		});
		expect(
			resolveEnv({ dotenv: [dotenv], env, files: [file], order: ["env", "sops", "dotenv"] }),
		).toMatchObject({ A: "env", EMPTY: "env" });
		expect(
			resolveEnv({ dotenv: [dotenv], env: { PATH: "x" }, files: [file], order: ["dotenv", "sops"] }),
		).toMatchObject({
			A: "dotenv",
			B: "dotenv",
			EMPTY: "dotenv",
		});
	});

	test("drops disabled sources", () => {
		const file = workspace!.encrypted("c.enc.env", "A=sops\n");
		const dotenv = workspace!.plain("c.env", "B=dotenv\n");
		expect(
			resolveEnv({ dotenv: [dotenv], env: { PATH: "x" }, files: [file], order: ["env", "dotenv"] }).A,
		).toBeUndefined();
		expect(
			resolveEnv({ dotenv: [dotenv], env: { PATH: "x" }, files: [file], order: ["sops"] }).B,
		).toBeUndefined();
	});

	test("merges several files of different formats, later ones winning", () => {
		const yaml = workspace!.encrypted("d.enc.yaml", "A: yaml\nN: 3\nFLAG: true\nnested:\n  x: 1\n");
		const json = workspace!.encrypted("d.enc.json", '{"A": "json", "J": "only-json"}');
		const dotenv = workspace!.encrypted("d.enc.env", "A=dotenv\n");
		warnings.length = 0;

		const merged = resolveEnv({ dotenv: [], env: {}, files: [yaml, json, dotenv], warn });
		expect(merged).toEqual({ A: "dotenv", FLAG: "true", J: "only-json", N: "3" });
		expect(warnings.join("\n")).toContain("nested");
		expect(resolveEnv({ dotenv: [], env: {}, files: [dotenv, yaml], warn }).A).toBe("yaml");
	});

	test("warns when the key cannot decrypt", () => {
		const file = workspace!.encrypted("e.enc.env", "A=sops\n");
		const key = process.env.SOPS_AGE_KEY;
		process.env.SOPS_AGE_KEY =
			"AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQSTKJNW6";
		const previousFile = process.env.SOPS_AGE_KEY_FILE;
		process.env.SOPS_AGE_KEY_FILE = "/nonexistent";
		warnings.length = 0;
		try {
			const merged = resolveEnv({ dotenv: [], env: { A: "env" }, files: [file], warn });
			expect(merged.A).toBe("env");
			expect(warnings[0]).toContain("could not decrypt");
		} finally {
			process.env.SOPS_AGE_KEY = key;
			if (previousFile === undefined) delete process.env.SOPS_AGE_KEY_FILE;
			else process.env.SOPS_AGE_KEY_FILE = previousFile;
		}
	});
});

describe.skipIf(!hasSops)("resolveEnv with local.enc.env", () => {
	test("layers existing local files over the explicit ones and ignores missing ones", () => {
		if (!workspace) return;
		const shared = workspace.encrypted("shared.enc.env", "A=shared\nB=shared\n");
		const local = workspace.encrypted("local.enc.env", "A=local\n");
		const merged = resolveEnv({
			dotenv: [],
			env: {},
			files: [shared],
			local: [local, "/nonexistent/local.enc.env"],
		});
		expect(merged).toEqual({ A: "local", B: "shared" });
		expect(resolveEnv({ dotenv: [], env: {}, files: [shared], local: [] })).toEqual({
			A: "shared",
			B: "shared",
		});
	});

	test("loads local.enc.env from the working directory by default, without a warning", () => {
		if (!workspace) return;
		workspace.encrypted("local.enc.env", "ONLY_LOCAL=1\n");
		const previous = process.cwd();
		warnings.length = 0;
		process.chdir(workspace.path("."));
		try {
			expect(resolveEnv({ dotenv: [], env: {}, files: [], warn }).ONLY_LOCAL).toBe("1");
		} finally {
			process.chdir(previous);
		}
		expect(warnings).toEqual([]);
	});
});

describe("the files of an environment", () => {
	test("plaintext: .env beats the machine, which beats .env.<name>; empty values are unset", () => {
		const directory = mkdtempSync(join(tmpdir(), "sops-run-plain-"));
		try {
			writeFileSync(join(directory, ".env"), "A=person\nEMPTY=\n");
			writeFileSync(join(directory, ".env.dev"), "A=dev\nB=dev\nC=dev\nEMPTY=dev\nUNSET=\n");
			writeFileSync(join(directory, ".env.staging"), "C=staging\n");
			const env = { A: "machine", B: "machine" };
			expect(resolveEnv({ cwd: directory, env, warn })).toEqual({
				A: "person",
				B: "machine",
				C: "dev",
				EMPTY: "dev",
			});
			expect(resolveEnv({ cwd: directory, env, environment: "staging", warn })).toEqual({
				A: "person",
				B: "machine",
				C: "staging",
			});
		} finally {
			rmSync(directory, { force: true, recursive: true });
		}
	});

	test("ranks the five sources, each below the previous one", () => {
		if (!hasSops) return;
		const own = createWorkspace();
		try {
			own.encrypted("local.enc.env", "A=local\n");
			own.plain(".env", "A=dotenv\nB=dotenv\n");
			own.encrypted("dev.enc.env", "A=sops\nB=sops\nC=sops\nD=sops\n");
			own.plain(".env.dev", "A=defaults\nB=defaults\nC=defaults\nD=defaults\nE=defaults\n");
			const env = { A: "env", B: "env", C: "env" };
			warnings.length = 0;
			expect(resolveEnv({ cwd: own.path("."), env, warn })).toEqual({
				A: "local",
				B: "dotenv",
				C: "env",
				D: "sops",
				E: "defaults",
			});
			expect(warnings).toEqual([]);

			// Explicit files replace dev.enc.env, and an order without "local" keeps it right above "sops".
			const other = own.encrypted("other.enc.env", "A=other\nF=other\n");
			const explicit = resolveEnv({
				cwd: own.path("."),
				env,
				files: [other],
				order: ["sops", "env"],
				warn,
			});
			expect(explicit).toEqual({ A: "local", B: "env", C: "env", F: "other" });
		} finally {
			own.remove();
			if (workspace) process.env.SOPS_AGE_KEY = workspace.key;
		}
	});
});
