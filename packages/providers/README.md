## A collection of useful backend providers

### Installation & drivers

Driver libraries are **optional peer dependencies** — install only what you use. The package no longer pulls every driver on install.

| Subpath                         | Drivers (install as needed)             |
| ------------------------------- | --------------------------------------- |
| `@hyoretsu/providers/cache`     | `ioredis`                               |
| `@hyoretsu/providers/hash`      | `bcrypt`, `bcryptjs`                    |
| `@hyoretsu/providers/jwt`       | `jose`, `jsonwebtoken`                  |
| `@hyoretsu/providers/mail`      | `nodemailer`, `nodemailer-sendgrid`     |
| `@hyoretsu/providers/messaging` | `amqplib` (RabbitMQ), `kafkajs`         |
| `@hyoretsu/providers/logging`   | `pino`, `pino-loki`, `@opentelemetry/*` |
| `@hyoretsu/providers/social`    | none (OAuth and APIs over `fetch`)      |
| `@hyoretsu/providers/whatsapp`  | none (WAHA over `fetch`)                |

### Lazy registries (breaking change in v2)

Each registry entry is now a **lazy loader**: `Record<Key, () => Promise<ProviderClass>>`. Calling it dynamically imports the implementation — and therefore its driver — on demand. Only the driver you actually call is ever required, so installing a single driver from a provider's list is enough.

```ts
import { hashProviders, HashProvidersEnum } from "@hyoretsu/providers/hash";

const driver = (process.env.HASH_DRIVER ?? HashProvidersEnum.BCRYPTJS) as keyof typeof hashProviders;

const HashProvider = await hashProviders[driver](); // imports only that driver here
const hasher = new HashProvider();
```

Subpath imports load only that provider's code; the root `@hyoretsu/providers` barrel still re-exports everything for back-compat.

> **Migration from v1:** registry values changed from classes to `() => Promise<class>`. Replace `new hashProviders[driver]()` with `new (await hashProviders[driver]())()`.

If you're using `tsyringe`, be sure to use `container.registerInstance()` instead of `container.registerSingleton()` and to instantiate the classes using `new Class()` for providers that have constructors.

- **`hashProviders`**

A simple provider to generate and compare hashes.

You need environment variables to use it.

> `HASH_DRIVER = "bcrypt"`

- **`mailProviders`**

A simple provider to send emails using Nodemailer. Has constructor.

You need environment variables to use it.

> `MAIL_DRIVER = "ethereal" | "gmail" | "nodemailer" | "sendgrid"`
>
> If using Gmail/Nodemailer:
>
> - `MAIL_PASS`
> - `MAIL_USER`
>
> If using Nodemailer:
>
> - `MAIL_HOST`
> - `MAIL_PORT`
>
> If using Sendgrid:
>
> - `SENDGRID_API_KEY`

- **`socialProviders`**

Social sign-in (authorization code flow) and the list of people the user knows on that network. Has constructor.

You need environment variables to use it, unless you pass the options to the constructor (`{ clientId, clientSecret }` for the others; for Apple, `{ clientId, keyId, teamId, privateKey }`).

> `APPLE_CLIENT_ID` (Services ID), `APPLE_KEY_ID`, `APPLE_TEAM_ID`, `APPLE_PRIVATE_KEY` (contents of the `.p8` key), optional `APPLE_APP_BUNDLE_IDENTIFIER`
>
> `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
>
> `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` (optional, `common`)
>
> `FACEBOOK_CLIENT_ID`, `FACEBOOK_CLIENT_SECRET`
>
> `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`

| Driver      | `listConnections` returns                   | Extra scope (`connectionScopes`) | PKCE |
| ----------- | ------------------------------------------- | -------------------------------- | ---- |
| `apple`     | nothing: Apple has no contacts API          | none                             | yes  |
| `google`    | Google Contacts, by e-mail                  | `contacts.readonly`              | yes  |
| `microsoft` | Outlook contacts, by e-mail                 | `Contacts.Read`                  | yes  |
| `facebook`  | friends who also use the app, by account id | `user_friends`                   | no   |
| `github`    | mutual follows, by account id               | none                             | yes  |

```ts
import { resolveProvider } from "@hyoretsu/providers";
import { SocialPermissionError, socialProviders } from "@hyoretsu/providers/social";

const google = await resolveProvider(socialProviders, "google");

// Keep state and codeVerifier in the user's session, then redirect.
const url = google.createAuthorizationUrl({ codeVerifier, includeConnections: true, redirectUri, state });

// In the callback, after checking state:
const tokens = await google.exchangeCode({ code, codeVerifier, redirectUri });
const profile = await google.getProfile(tokens);
try {
	const people = await google.listConnections(tokens.accessToken, { limit: 500 });
} catch (error) {
	if (error instanceof SocialPermissionError) {
		// Ask for the permission again.
	}
}
```

Only link an account by e-mail when `profile.emailVerified` is true: Microsoft and Facebook never assert it, and Apple only asserts it for some accounts. Apple's client secret is not a fixed value: the driver signs a short-lived ES256 JWT (150 days) with the team's `.p8` key on every code exchange, asks for `response_mode=form_post` (Apple answers the callback with a POST), and reads the profile from the identity token. It sends the name only on the first consent, so `profile.name` is empty and callers fall back to the e-mail. `listConnections` always returns `[]` for Apple. Ask for `includeConnections` only after the user agreed to it. Google's contacts scope and Facebook's `user_friends` need the provider's app review before the general public can grant them. Errors carry the status and the operation, never tokens or response bodies.

- **`whatsAppProviders`**

A provider to send WhatsApp messages to Brazilian mobiles through a self-hosted [WAHA](https://waha.devlike.pro) instance. Has constructor.

You need environment variables to use it.

> `WHATSAPP_DRIVER = "waha"` (read by your app to pick the registry key)
>
> If using WAHA:
>
> - `WAHA_BASE_URL`
> - `WAHA_API_KEY` (optional)
> - `WAHA_SESSION` (optional, `default`)
