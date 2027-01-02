import { spawn } from "node:child_process";
import { constants } from "node:os";

const FORWARDED_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Runs `command` with inherited stdio and `env`, forwarding termination signals. Resolves with its exit code. */
export function run(
	command: readonly string[],
	env: NodeJS.ProcessEnv,
	{ cwd }: { cwd?: string } = {},
): Promise<number> {
	return new Promise(resolve => {
		const [file, ...args] = command;
		const child = spawn(file, args, { cwd, env, stdio: "inherit" });

		const forwarders = FORWARDED_SIGNALS.map(signal => {
			const forward = () => child.kill(signal);
			process.on(signal, forward);
			return [signal, forward] as const;
		});
		const cleanup = () => {
			for (const [signal, forward] of forwarders) process.off(signal, forward);
		};

		child.on("error", error => {
			cleanup();
			console.error(`sops-run: could not run ${file}: ${error.message}`);
			resolve((error as NodeJS.ErrnoException).code === "ENOENT" ? 127 : 126);
		});
		child.on("close", (code, signal) => {
			cleanup();
			resolve(code ?? 128 + (signal ? (constants.signals[signal] ?? 0) : 0));
		});
	});
}
