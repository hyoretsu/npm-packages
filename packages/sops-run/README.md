# @hyoretsu/with-secrets

Run any command with [SOPS](https://github.com/getsops/sops)-encrypted secrets decrypted **in memory**: no plaintext `.env` on disk. Works with Node ≥ 20.12 (no Bun required) and needs the `sops` binary on `PATH`.

```sh
npx @hyoretsu/with-secrets dev.enc.env -- npm run dev
with-secrets backend/dev.enc.env shared.enc.yaml -- node server.js
```

Each variable resolves on its own, taking the first source that defines it:

| Source   | Content                                            |
| -------- | -------------------------------------------------- |
| `sops`   | the decrypted files (empty values are ignored)     |
| `env`    | the machine environment                            |
| `dotenv` | plaintext dotenv files (`.env` by default), if any |

The default priority is `sops,env,dotenv`. A missing file, a missing `sops` or a failed decryption (for instance no key on the machine) only skips that file, with a warning, so contributors and CI without the key keep working with their own environment. There is deliberately no strict mode.

## CLI

```
with-secrets [options] <file...> -- <command...>
```

| Option                  | Description                                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-o, --order <sources>` | Priority, highest first (default `sops,env,dotenv`). `sops` and `dotenv` are disabled when left out; the machine environment is always inherited and ranks last if `env` is left out. |
| `-d, --dotenv <path>`   | Plaintext dotenv file, repeatable (default `.env`). Missing files are ignored.                                                                                                        |
| `-f, --format <format>` | `dotenv`, `ini`, `json` or `yaml`. Default: inferred from each file's extension (`dotenv` when unknown).                                                                              |

- **Several files:** later ones win over earlier ones, among SOPS files and among dotenv files.
- **Formats:** only top-level scalars (strings, numbers, booleans) become variables; nested yaml/json/ini content is ignored, with a warning.
- **Exit code:** the command's own; `127` when it cannot be found, `2` for a usage error. `SIGINT`, `SIGTERM` and `SIGHUP` are forwarded.

```sh
# the machine environment beats the encrypted file (handy to override one value in a shell)
with-secrets --order env,sops dev.enc.env -- npm test
# only the encrypted file, ignoring any .env
with-secrets -o sops dev.enc.env -- npm start
```

## API

```ts
import { resolveEnv, run } from "@hyoretsu/with-secrets";

const env = resolveEnv({ files: ["dev.enc.env"], order: ["sops", "env", "dotenv"] });
env.DERIVED = `${env.TOKEN}-suffix`; // project-specific derivations live in your own wrapper
process.exitCode = await run(["npm", "run", "dev"], env);
```

`resolveEnv` is synchronous and takes `files`, `order`, `dotenv`, `format`, `env` and `warn`; `run` returns the exit code.

## License

MIT
