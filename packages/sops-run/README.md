# sops-run

Run any command with [SOPS](https://github.com/getsops/sops)-encrypted secrets decrypted **in memory**: no plaintext `.env` on disk. Works with Node ≥ 20.12 (no Bun required) and needs the `sops` binary on `PATH`.

```sh
npx sops-run -- npm run dev                # local.enc.env, .env, the machine, dev.enc.env, .env.dev
sops-run --env staging -- node server.js   # the same, with staging.enc.env and .env.staging
sops-run set DATABASE_URL --env prod       # change a secret in every production file that has it
```

Each variable resolves on its own, taking the first source that defines it:

| Source     | File             | Content                                                                |
| ---------- | ---------------- | ---------------------------------------------------------------------- |
| `local`    | `local.enc.env`  | per-person values, SOPS-encrypted; keep it out of Git                  |
| `dotenv`   | `.env`           | per-person values, plaintext; keep it out of Git                       |
| `env`      |                  | the machine environment                                                |
| `sops`     | `<name>.enc.env` | values the team shares, SOPS-encrypted; replaced by the files you name |
| `defaults` | `.env.<name>`    | plaintext, non-sensitive defaults                                      |

`<name>` is the environment, `dev` unless `--env` says otherwise. None of the files has to exist. Empty values count as unset in all of them. A named file that is missing, a missing `sops` or a failed decryption (for instance no key on the machine) only skips that file, with a warning, so contributors and CI without the key keep working with their own environment. There is deliberately no strict mode.

## CLI

```
sops-run [options] [file...] -- <command...>
```

| Option                  | Description                                                                                                                                                                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-e, --env <name>`      | Environment that names `<name>.enc.env` and `.env.<name>` (default `dev`).                                                                                                                                                         |
| `-C, --cwd <dir>`       | Directory of the files and of the command.                                                                                                                                                                                         |
| `-o, --order <sources>` | Priority, highest first (default `local,dotenv,env,sops,defaults`). A source left out is disabled, except that the machine environment is always inherited (last) and `local` ranks right above `sops` when only `sops` is listed. |
| `-d, --dotenv <path>`   | Per-person plaintext file, repeatable (default `.env`).                                                                                                                                                                            |
| `-l, --local <path>`    | Per-person SOPS file, repeatable (default `local.enc.env`). `--no-local` disables it.                                                                                                                                              |
| `-f, --format <format>` | `dotenv`, `ini`, `json` or `yaml`. Default: inferred from each file's extension (`dotenv` when unknown).                                                                                                                           |

- **Several files:** later ones win over earlier ones of the same kind.
- **Formats:** only top-level scalars (strings, numbers, booleans) become variables; nested yaml/json/ini content is ignored, with a warning.
- **Exit code:** the command's own; `127` when it cannot be found, `2` for a usage error. `SIGINT`, `SIGTERM` and `SIGHUP` are forwarded.

```sh
# the encrypted file beats the machine environment and .env
sops-run --order sops,env,dotenv dev.enc.env -- npm test
# only the encrypted files, over the machine environment
sops-run -o sops -- npm start
```

## Changing a secret

```
sops-run set <KEY> [--env <name>] [--cwd <dir>] [file...]
```

Changes the variable in every SOPS file of the environment that already has it, through `sops set`, so comments and recipients stay as they are. The value is asked without being shown, or read from stdin (`sops-run set KEY < file`, the way to store several lines). It is never an argument, so it reaches neither the shell history nor `ps`.

The files are the `*.enc.*` ones of the Git repository whose name or folder is the environment, such as `dev.enc.env`, `.github/secrets/prod.enc.yaml`, `production.enc.env` or `overlays/prod/secret.enc.yaml` (`prod` and `production` are the same, and so are `dev` and `development`). In `dev`, a `local.enc.env` that has the variable is changed instead of the shared file beside it, because it wins over that file. Kubernetes `SopsSecret` documents are changed under `stringData`. Either every file is changed or none is.

A variable that no file has is refused: add it with `sops <file>`.

## API

```ts
import { resolveEnv, run } from "sops-run";

const env = resolveEnv({ cwd: "backend", environment: "dev" });
env.DERIVED = `${env.TOKEN}-suffix`; // project-specific derivations live in your own wrapper
process.exitCode = await run(["npm", "run", "dev"], env, { cwd: "backend" });
```

`resolveEnv` is synchronous and takes `cwd`, `environment`, `files`, `local`, `dotenv`, `env`, `order`, `format` and `warn`; pass `env: {}` to get only what the files define. `run` returns the exit code. `findTargets` and `setVariable` are what `set` uses.

## Upgrading from 1.x

- **The machine environment now beats the shared encrypted file.** `local.enc.env` and `.env` still beat both. Pass `--order sops,dotenv,env` for the order of 1.2.
- `dev.enc.env` and `.env.dev` are loaded without being named.
- Empty values of plaintext files are unset instead of empty strings.

## License

MIT
