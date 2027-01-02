import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { belongsTo, findKey, findTargets, setVariable } from "./set";
import { createWorkspace, hasSops, type Workspace } from "./test-utils";

describe("belongsTo", () => {
	test("reads the environment from the file name or a folder", () => {
		const files = [
			"backend/dev.enc.env",
			"backend/local.enc.env",
			".github/secrets/prod.enc.yaml",
			"infra/compose/production.enc.env",
			"infra/kubernetes/overlays/prod/secret.enc.yaml",
			"infra/kubernetes/overlays/staging/secret.enc.yaml",
			"infra/cloud/bootstrap.enc.env",
			"products/device.enc.env",
		];
		expect(files.filter(file => belongsTo(file, "dev"))).toEqual(files.slice(0, 2));
		expect(files.filter(file => belongsTo(file, "prod"))).toEqual(files.slice(2, 5));
		expect(files.filter(file => belongsTo(file, "production"))).toEqual(files.slice(2, 5));
		expect(files.filter(file => belongsTo(file, "staging"))).toEqual([files[5]!]);
	});
});

test("findKey only accepts variables: top level or the stringData of a Secret", () => {
	const secret = {
		metadata: { name: "x" },
		spec: { secretTemplates: [{ name: "x", stringData: { A: "1" } }] },
	};
	expect(findKey(secret, "A")).toEqual([["spec", "secretTemplates", 0, "stringData", "A"]]);
	expect(findKey(secret, "name")).toEqual([]);
	expect(findKey({ A: "1", nested: { A: "2" } }, "A")).toEqual([["A"]]);
});

describe.skipIf(!hasSops)("set", () => {
	let workspace: Workspace;
	const cli = new URL("./cli.ts", import.meta.url).pathname;
	const secret = (value: string) =>
		`kind: SopsSecret\nmetadata:\n  name: app\nspec:\n  secretTemplates:\n    - name: app\n      stringData:\n        # note\n        URL: ${value}\n`;
	const write = (file: string, content: string) => {
		mkdirSync(dirname(workspace.path(file)), { recursive: true });
		workspace.encrypted(file, content);
	};
	const decrypt = (file: string) =>
		spawnSync("sops", ["decrypt", workspace.path(file)], { encoding: "utf8" }).stdout;
	const set = (args: string[], input: string) =>
		spawnSync("bun", [cli, "set", ...args], { cwd: workspace.path("."), encoding: "utf8", input });
	const files = (environment: string, cwd = ".") =>
		findTargets("URL", { cwd: workspace.path(cwd), environment }).map(({ file }) => file);

	beforeEach(() => {
		workspace = createWorkspace();
		spawnSync("git", ["init", "-q"], { cwd: workspace.path(".") });
		workspace.plain(".gitignore", "local.enc.env\n");
		write("api/dev.enc.env", "TOKEN=a\nURL=shared\n");
		write("api/local.enc.env", "URL=mine\n");
		write("sql/dev.enc.env", "URL=shared\n");
		write("web/dev.enc.env", "OTHER=x\n");
		write("ci/prod.enc.yaml", "URL: old\n");
		write("compose/production.enc.env", "# note\nURL=old\n");
		write("overlays/prod/secret.enc.yaml", secret("old"));
		write("overlays/staging/secret.enc.yaml", secret("old"));
	});
	afterEach(() => workspace.remove());

	test("finds the files that have the variable, the per-person one hiding the shared one beside it", () => {
		expect(files("dev")).toEqual(["api/local.enc.env", "sql/dev.enc.env"]);
		expect(files("prod")).toEqual([
			"ci/prod.enc.yaml",
			"compose/production.enc.env",
			"overlays/prod/secret.enc.yaml",
		]);
		expect(files("prod", "overlays/prod")).toEqual(["secret.enc.yaml"]);
	});

	test("changes every file of the environment and nothing else, without printing the value", () => {
		const result = set(["URL", "--env", "prod"], "postgres://u:p$1@h/db\n");
		expect(result.status).toBe(0);
		expect(result.stdout + result.stderr).not.toContain("postgres://");
		expect(decrypt("ci/prod.enc.yaml")).toBe("URL: postgres://u:p$1@h/db\n");
		expect(decrypt("compose/production.enc.env")).toBe("# note\nURL=postgres://u:p$1@h/db\n");
		expect(decrypt("overlays/prod/secret.enc.yaml")).toContain(
			"# note\n            URL: postgres://u:p$1@h/db",
		);
		expect(decrypt("overlays/staging/secret.enc.yaml")).toContain("URL: old");
		expect(decrypt("api/local.enc.env")).toBe("URL=mine\n");
	});

	test("defaults to dev and keeps several lines", () => {
		expect(set(["URL", "-C", "api"], "one\ntwo\n").status).toBe(0);
		expect(
			JSON.parse(
				spawnSync("sops", ["decrypt", "--output-type", "json", workspace.path("api/local.enc.env")], {
					encoding: "utf8",
				}).stdout,
			),
		).toEqual({ URL: "one\ntwo" });
		expect(decrypt("api/dev.enc.env")).toContain("URL=shared");
		expect(decrypt("sql/dev.enc.env")).toContain("URL=shared");
	});

	test("refuses an unknown variable, an empty value and a value passed as argument", () => {
		const before = readFileSync(workspace.path("api/local.enc.env"), "utf8");
		const unknown = set(["NOPE"], "x");
		expect(unknown.status).toBe(1);
		expect(unknown.stderr).toContain("NOPE is not in");
		expect(set(["URL"], "").status).toBe(1);
		expect(set(["URL=secret"], "x").status).toBe(2);
		expect(readFileSync(workspace.path("api/local.enc.env"), "utf8")).toBe(before);
	});

	test("restores the files already written when a later one fails", () => {
		const targets = findTargets("URL", { cwd: workspace.path("."), environment: "prod" });
		const before = readFileSync(workspace.path(targets[0]!.file), "utf8");
		workspace.plain("compose/production.enc.env", "not sops\n");
		expect(() => setVariable(targets, "new", workspace.path("."))).toThrow("nothing was changed");
		expect(readFileSync(workspace.path(targets[0]!.file), "utf8")).toBe(before);
	});

	test("in a terminal, never shows what is typed and refuses a paste of several lines", async () => {
		const type = async (keys: string) => {
			let screen = "";
			let sent = false;
			const child = Bun.spawn(["bun", cli, "set", "URL", "-C", "api"], {
				cwd: workspace.path("."),
				// Not inherited by default once changed: the workspace sets its key at run time.
				env: process.env,
				terminal: {
					data(terminal, chunk) {
						screen += new TextDecoder().decode(chunk);
						if (sent || !screen.includes("hidden")) return;
						sent = true;
						terminal.write(keys);
					},
				},
			});
			const code = await child.exited;
			await Bun.sleep(50);
			child.terminal?.close();
			return { code, screen };
		};
		const typed = await type("s3cret\r");
		expect(typed.code).toBe(0);
		expect(typed.screen).not.toContain("s3cret");
		expect(decrypt("api/local.enc.env")).toBe("URL=s3cret\n");

		const pasted = await type("line1\rline2\r");
		expect(pasted.code).toBe(1);
		expect(pasted.screen).not.toContain("line2");
		expect(decrypt("api/local.enc.env")).toBe("URL=s3cret\n");
	});
});
