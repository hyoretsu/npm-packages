import { sign } from "node:crypto";
import type {
	SocialAuthorizationRequest,
	SocialCodeExchange,
	SocialConnection,
	SocialProfile,
	SocialTokens,
} from "../models";
import { OAuthSocialProvider, type SocialProviderOptions } from "./OAuthSocialProvider";

export interface AppleSocialProviderOptions extends SocialProviderOptions {
	/** Key id of the Sign in with Apple private key (`.p8`). */
	keyId: string;
	/** Apple Developer team id (`iss` of the client secret). */
	teamId: string;
	/** Contents of the `.p8` file, PEM encoded. Literal `\n` escapes are accepted. */
	privateKey: string;
	/** App that also accepts the identity token as audience; optional. */
	appBundleIdentifier?: string;
}

const APPLE_AUDIENCE = "https://appleid.apple.com";
const APPLE_AUTHORIZATION_ENDPOINT = "https://appleid.apple.com/auth/authorize";
const APPLE_TOKEN_ENDPOINT = "https://appleid.apple.com/auth/token";
/** Apple refuses a client secret valid for more than 6 months. */
const CLIENT_SECRET_SECONDS = 150 * 24 * 60 * 60;

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

export const getAppleProviderOptions = (): AppleSocialProviderOptions => {
	const read = (name: string) => {
		const value = process.env[name]?.trim();
		if (!value) throw new Error(`${name} is required when this social provider is enabled`);
		return value;
	};
	const clientId = read("APPLE_CLIENT_ID");
	const keyId = read("APPLE_KEY_ID");
	const teamId = read("APPLE_TEAM_ID");
	const privateKey = read("APPLE_PRIVATE_KEY");
	return {
		appBundleIdentifier: process.env.APPLE_APP_BUNDLE_IDENTIFIER?.trim() || undefined,
		clientId,
		clientSecret: createAppleClientSecret({ clientId, keyId, privateKey, teamId }),
		keyId,
		privateKey,
		teamId,
	};
};

/** The client secret is a short-lived ES256 JWT signed with the `.p8` key; it names the key and team and the Services ID. */
export function createAppleClientSecret({
	clientId,
	keyId,
	privateKey,
	teamId,
	now = Math.floor(Date.now() / 1000),
}: {
	clientId: string;
	keyId: string;
	privateKey: string;
	teamId: string;
	now?: number;
}): string {
	const header = base64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
	const payload = base64url(
		JSON.stringify({
			aud: APPLE_AUDIENCE,
			exp: now + CLIENT_SECRET_SECONDS,
			iat: now,
			iss: teamId,
			sub: clientId,
		}),
	);
	const signature = sign("sha256", Buffer.from(`${header}.${payload}`), {
		dsaEncoding: "ieee-p1363",
		key: privateKey.replaceAll("\\n", "\n"),
	});
	return `${header}.${payload}.${base64url(signature)}`;
}

const isVerified = (value: unknown) => value === true || value === "true";

/**
 * Sign in with Apple. The client secret is generated from the team's `.p8` key (`APPLE_*` variables by default).
 * Apple has no contacts API: `listConnections` always returns an empty list.
 */
export class AppleSocialProvider extends OAuthSocialProvider {
	readonly connectionScopes: readonly string[] = [];
	protected readonly authorizationEndpoint = APPLE_AUTHORIZATION_ENDPOINT;
	protected readonly signInScopes = ["name", "email"];
	protected readonly tokenEndpoint = APPLE_TOKEN_ENDPOINT;

	constructor(
		options: AppleSocialProviderOptions = getAppleProviderOptions(),
		fetchImpl?: typeof globalThis.fetch,
	) {
		super(options, fetchImpl);
	}

	protected override authorizationParams(_request: SocialAuthorizationRequest): Record<string, string> {
		// Apple answers with a POST to the callback; `form_post` is required whenever scopes are requested.
		// `response_type` replaces the base `code`: Apple then returns the identity token in the same redirect.
		return { response_mode: "form_post", response_type: "code id_token" };
	}

	override async exchangeCode(exchange: SocialCodeExchange): Promise<SocialTokens> {
		// A fresh secret on every exchange: the process may outlive the 150-day validity of the previous one.
		this.options.clientSecret = createAppleClientSecret(this.options as AppleSocialProviderOptions);
		return super.exchangeCode(exchange);
	}

	/**
	 * Reads the identity token. Its signature is not checked: the token came straight from Apple's token endpoint
	 * over TLS, never from the browser.
	 */
	async getProfile(tokens: Pick<SocialTokens, "accessToken" | "idToken">): Promise<SocialProfile> {
		const claims = tokens.idToken?.split(".")[1];
		if (!claims) {
			// The base profile contract needs an id; without an identity token there is nothing trustworthy to read.
			return { email: null, emailVerified: false, id: "", image: null, name: "" };
		}
		const payload = JSON.parse(Buffer.from(claims, "base64url").toString("utf8")) as {
			email?: string;
			email_verified?: unknown;
			sub?: string;
		};
		return {
			email: payload.email ?? null,
			emailVerified: isVerified(payload.email_verified),
			id: payload.sub ?? "",
			image: null,
			// Apple sends the name only on the first consent, never in the identity token.
			name: "",
		};
	}

	protected fetchConnections(_accessToken: string, _limit: number): Promise<SocialConnection[]> {
		return Promise.resolve([]);
	}
}
