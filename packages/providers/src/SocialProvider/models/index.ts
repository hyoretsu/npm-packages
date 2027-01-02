export interface SocialAuthorizationRequest {
	/** PKCE verifier (43 to 128 characters); pass the same one to `exchangeCode`. */
	codeVerifier: string;
	/** Also asks for `connectionScopes`, which `listConnections` needs. */
	includeConnections?: boolean;
	redirectUri: string;
	/** Requested in addition to the scopes the driver needs to sign in. */
	scopes?: readonly string[];
	state: string;
}

export interface SocialCodeExchange {
	code: string;
	codeVerifier: string;
	redirectUri: string;
}

export interface SocialTokens {
	accessToken: string;
	expiresAt?: Date;
	idToken?: string;
	refreshToken?: string;
	/** Scopes the provider reports as granted; empty when it does not report them. */
	scopes: string[];
}

export interface SocialProfile {
	email: string | null;
	/** True only when the provider explicitly asserts it. Never link accounts by an unverified e-mail. */
	emailVerified: boolean;
	id: string;
	image: string | null;
	name: string;
}

/** A person the user knows, by the provider's account id or by e-mail (trimmed, lowercase). */
export interface SocialConnection {
	accountId?: string;
	email?: string;
}

export interface ListSocialConnectionsOptions {
	/** Maximum of results, up to `MAX_SOCIAL_CONNECTIONS` (the default). */
	limit?: number;
}

export const MAX_SOCIAL_CONNECTIONS = 5000;

/** Carries only the HTTP status and the operation: tokens and response bodies are never included. */
export class SocialRequestError extends Error {
	constructor(
		readonly status: number,
		readonly operation: string,
	) {
		super(`Social provider request failed (${status}): ${operation}`);
		this.name = "SocialRequestError";
	}
}

/** The access token is no longer valid or lacks `connectionScopes`: ask for the user's permission again. */
export class SocialPermissionError extends SocialRequestError {
	constructor(status: number, operation: string) {
		super(status, operation);
		this.name = "SocialPermissionError";
	}
}

export abstract class SocialProvider {
	/** Scopes `listConnections` needs on top of signing in; empty when it needs none. */
	abstract readonly connectionScopes: readonly string[];
	abstract createAuthorizationUrl(request: SocialAuthorizationRequest): string;
	abstract exchangeCode(exchange: SocialCodeExchange): Promise<SocialTokens>;
	abstract getProfile(tokens: Pick<SocialTokens, "accessToken">): Promise<SocialProfile>;
	abstract listConnections(
		accessToken: string,
		options?: ListSocialConnectionsOptions,
	): Promise<SocialConnection[]>;
}
