import { createHash } from "node:crypto";
import {
	type ListSocialConnectionsOptions,
	MAX_SOCIAL_CONNECTIONS,
	type SocialAuthorizationRequest,
	type SocialCodeExchange,
	type SocialConnection,
	SocialPermissionError,
	SocialProvider,
	SocialRequestError,
	type SocialTokens,
} from "../models";

export interface SocialProviderOptions {
	clientId: string;
	clientSecret: string;
	timeoutMs?: number;
}

export interface ConnectionPage<Cursor> {
	connections: SocialConnection[];
	/** Absent on the last page. */
	next?: Cursor;
}

interface TokenResponse {
	access_token?: string;
	expires_in?: number | string;
	id_token?: string;
	refresh_token?: string;
	scope?: string;
}

/** Bounds the requests even when pages carry no usable contact. */
const MAX_PAGES = 50;

export function getSocialProviderOptions(prefix: string): SocialProviderOptions {
	const read = (name: string) => {
		const value = process.env[name]?.trim();
		if (!value) throw new Error(`${name} is required when this social provider is enabled`);
		return value;
	};
	return { clientId: read(`${prefix}_CLIENT_ID`), clientSecret: read(`${prefix}_CLIENT_SECRET`) };
}

export const emailConnection = (address?: string | null): SocialConnection[] => {
	const email = address?.trim().toLowerCase();
	return email ? [{ email }] : [];
};

/** Authorization code flow shared by the drivers. */
export abstract class OAuthSocialProvider extends SocialProvider {
	protected abstract readonly authorizationEndpoint: string;
	protected abstract readonly tokenEndpoint: string;
	protected abstract readonly signInScopes: readonly string[];
	protected readonly supportsPkce: boolean = true;

	constructor(
		protected readonly options: SocialProviderOptions,
		private readonly fetchImpl: typeof globalThis.fetch = globalThis.fetch,
	) {
		super();
	}

	createAuthorizationUrl(request: SocialAuthorizationRequest): string {
		const scopes = new Set([
			...this.signInScopes,
			...(request.scopes ?? []),
			...(request.includeConnections ? this.connectionScopes : []),
		]);
		const url = new URL(this.authorizationEndpoint);
		url.search = new URLSearchParams({
			client_id: this.options.clientId,
			redirect_uri: request.redirectUri,
			response_type: "code",
			scope: [...scopes].join(" "),
			state: request.state,
			...(this.supportsPkce
				? {
						code_challenge: createHash("sha256").update(request.codeVerifier).digest("base64url"),
						code_challenge_method: "S256",
					}
				: {}),
			...this.authorizationParams(request),
		}).toString();
		return url.href;
	}

	async exchangeCode({ code, codeVerifier, redirectUri }: SocialCodeExchange): Promise<SocialTokens> {
		const { body, operation, status } = await this.request<TokenResponse>(this.tokenEndpoint, {
			body: new URLSearchParams({
				client_id: this.options.clientId,
				client_secret: this.options.clientSecret,
				code,
				grant_type: "authorization_code",
				redirect_uri: redirectUri,
				...(this.supportsPkce ? { code_verifier: codeVerifier } : {}),
			}),
			method: "POST",
		});
		// GitHub answers 200 to a refused code.
		if (!body.access_token) throw new SocialRequestError(status, operation);
		const expiresIn = Number(body.expires_in);
		return {
			accessToken: body.access_token,
			...(expiresIn > 0 ? { expiresAt: new Date(Date.now() + expiresIn * 1000) } : {}),
			...(body.id_token ? { idToken: body.id_token } : {}),
			...(body.refresh_token ? { refreshToken: body.refresh_token } : {}),
			scopes: body.scope?.split(/[\s,]+/).filter(Boolean) ?? [],
		};
	}

	async listConnections(
		accessToken: string,
		{ limit = MAX_SOCIAL_CONNECTIONS }: ListSocialConnectionsOptions = {},
	): Promise<SocialConnection[]> {
		const cap = Math.min(limit, MAX_SOCIAL_CONNECTIONS);
		if (!(cap > 0)) return [];
		try {
			return await this.fetchConnections(accessToken, cap);
		} catch (error) {
			if (error instanceof SocialRequestError && (error.status === 401 || error.status === 403))
				throw new SocialPermissionError(error.status, error.operation);
			throw error;
		}
	}

	protected abstract fetchConnections(accessToken: string, limit: number): Promise<SocialConnection[]>;

	protected authorizationParams(_request: SocialAuthorizationRequest): Record<string, string> {
		return {};
	}

	/** Extra headers of authenticated API calls. */
	protected apiHeaders(): Record<string, string> {
		return {};
	}

	protected async get<T>(url: string, accessToken: string): Promise<T> {
		const { body } = await this.request<T>(url, {
			headers: { ...this.apiHeaders(), Authorization: `Bearer ${accessToken}` },
		});
		return body;
	}

	/** Follows the pages until the last one, `limit` distinct connections or `MAX_PAGES`. */
	protected async collect<Cursor>(
		limit: number,
		fetchPage: (cursor?: Cursor) => Promise<ConnectionPage<Cursor>>,
	): Promise<SocialConnection[]> {
		const found = new Map<string, SocialConnection>();
		let cursor: Cursor | undefined;
		for (let page = 0; page < MAX_PAGES; page++) {
			const { connections, next } = await fetchPage(cursor);
			for (const connection of connections) {
				found.set(connection.accountId ?? connection.email ?? "", connection);
				if (found.size >= limit) return [...found.values()];
			}
			if (next === undefined) break;
			cursor = next;
		}
		return [...found.values()];
	}

	private async request<T>(
		url: string,
		init: RequestInit,
	): Promise<{ body: T; operation: string; status: number }> {
		// The path alone: queries may carry a cursor or a signature.
		const operation = `${init.method ?? "GET"} ${new URL(url).pathname}`;
		const response = await this.fetchImpl(url, {
			...init,
			headers: { Accept: "application/json", ...(init.headers as Record<string, string>) },
			signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
		});
		if (!response.ok) throw new SocialRequestError(response.status, operation);
		let body: T | null;
		try {
			body = (await response.json()) as T | null;
		} catch (error) {
			// Parser messages quote the body, which may hold tokens.
			if (error instanceof SyntaxError) throw new SocialRequestError(response.status, operation);
			throw error;
		}
		if (!body) throw new SocialRequestError(response.status, operation);
		return { body, operation, status: response.status };
	}
}
