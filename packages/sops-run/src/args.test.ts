import { describe, expect, test } from "bun:test";
import { parseCliArguments } from "./args";
import { UsageError } from "./options";

describe("parseCliArguments", () => {
	test("splits files and command at --", () => {
		const args = parseCliArguments(["a.enc.env", "b.enc.yaml", "--", "node", "-e", "1"]);
		expect(args.files).toEqual(["a.enc.env", "b.enc.yaml"]);
		expect(args.command).toEqual(["node", "-e", "1"]);
		expect(args.order).toEqual(["local", "dotenv", "env", "sops", "defaults"]);
		expect(args.dotenv).toEqual([".env"]);
	});

	test("keeps options after the separator inside the command", () => {
		const args = parseCliArguments(["a.enc.env", "--", "tool", "--order", "x"]);
		expect(args.command).toEqual(["tool", "--order", "x"]);
		expect(args.order).toEqual(["local", "dotenv", "env", "sops", "defaults"]);
	});

	test("reads order, dotenv and format", () => {
		const args = parseCliArguments([
			"-o",
			"env,sops",
			"-d",
			"a.env",
			"--dotenv",
			"b.env",
			"-f",
			"yaml",
			"x",
			"--",
			"true",
		]);
		expect(args.order).toEqual(["env", "sops"]);
		expect(args.dotenv).toEqual(["a.env", "b.env"]);
		expect(args.format).toBe("yaml");
	});

	test("rejects malformed input", () => {
		expect(() => parseCliArguments(["a.enc.env"])).toThrow(UsageError);
		expect(() => parseCliArguments(["--order", "sops,nope", "a", "--", "true"])).toThrow(UsageError);
		expect(() => parseCliArguments(["--order", "sops,sops", "a", "--", "true"])).toThrow(UsageError);
		expect(() => parseCliArguments(["--format", "toml", "a", "--", "true"])).toThrow(UsageError);
		expect(() => parseCliArguments(["--strict", "a", "--", "true"])).toThrow(UsageError);
	});

	test("allows a command without files and reads local files", () => {
		const args = parseCliArguments(["--", "true"]);
		expect(args.files).toEqual([]);
		expect(args.local).toEqual(["local.enc.env"]);
		expect(parseCliArguments(["-l", "me.enc.env", "-l", "x.enc.env", "--", "true"]).local).toEqual([
			"me.enc.env",
			"x.enc.env",
		]);
		expect(parseCliArguments(["--no-local", "--", "true"]).local).toEqual([]);
	});

	test("help and version need neither files nor command", () => {
		expect(parseCliArguments(["--help"]).help).toBe(true);
		expect(parseCliArguments(["-v"]).version).toBe(true);
	});

	test("names the environment and the directory", () => {
		expect(parseCliArguments(["--", "true"])).toMatchObject({ environment: "dev", files: [] });
		const args = parseCliArguments(["--env", "staging", "-C", "backend", "--", "true"]);
		expect(args).toMatchObject({ cwd: "backend", environment: "staging" });
		expect(() => parseCliArguments(["--env", "../prod", "--", "true"])).toThrow(UsageError);
	});
});
