import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createWorkspace, hasSops } from "./test-utils";

const workspace = hasSops ? createWorkspace() : undefined;
afterAll(() => workspace?.remove());

const cli = new URL("./cli.ts", import.meta.url).pathname;
const print = ["node", "-e", "console.log(JSON.stringify([process.env.A, process.env.B]))"];

function exec(args: string[], env: Record<string, string> = {}) {
	const { A: _a, B: _b, ...base } = process.env;
	return spawnSync("bun", [cli, ...args], {
		cwd: workspace?.path("."),
		encoding: "utf8",
		env: { ...base, ...env },
	});
}

describe("sops-run CLI", () => {
	test("shows usage with exit code 2 when malformed", () => {
		const result = exec(["x"]);
		expect(result.status).toBe(2);
		expect(result.stderr).toContain("Usage:");
	});

	test("propagates the exit code and runs without any file present", () => {
		const result = spawnSync(
			"bun",
			[cli, "/nonexistent.enc.env", "--", "node", "-e", "process.exit(7)"],
			{ encoding: "utf8" },
		);
		expect(result.status).toBe(7);
		expect(result.stderr).toContain("not found");
	});

	test("reports a missing command", () => {
		const result = spawnSync("bun", [cli, "/nonexistent.enc.env", "--", "definitely-not-a-command"], {
			encoding: "utf8",
		});
		expect(result.status).toBe(127);
	});

	test("injects decrypted variables honouring --order", () => {
		if (!workspace) return;
		const file = workspace.encrypted("cli.enc.env", "A=sops\n");
		workspace.plain(".env", "A=dotenv\nB=dotenv\n");

		expect(JSON.parse(exec([file, "--", ...print], { A: "env" }).stdout)).toEqual(["dotenv", "dotenv"]);
		expect(
			JSON.parse(exec(["--order", "env,sops,dotenv", file, "--", ...print], { A: "env" }).stdout),
		).toEqual(["env", "dotenv"]);
		expect(JSON.parse(exec(["-o", "sops", file, "--", ...print], { A: "env", B: "env" }).stdout)).toEqual(
			["sops", "env"],
		);
	});

	test("--cwd moves both the files and the command", () => {
		if (!workspace) return;
		mkdirSync(workspace.path("package"));
		workspace.plain("package/.env.staging", "STAGE=staging\n");
		const script = "console.log(process.env.STAGE, process.cwd().endsWith('package'))";
		const result = exec(["-C", "package", "-e", "staging", "--", "node", "-e", script]);
		expect(result.stdout.trim()).toBe("staging true");
	});
});
