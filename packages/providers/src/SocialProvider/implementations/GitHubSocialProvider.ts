import {
	MAX_SOCIAL_CONNECTIONS,
	type SocialConnection,
	type SocialProfile,
	SocialRequestError,
	type SocialTokens,
} from "../models";
import {
	getSocialProviderOptions,
	OAuthSocialProvider,
	type SocialProviderOptions,
} from "./OAuthSocialProvider";

interface GitHubEmail {
	email: string;
	primary: boolean;
	verified: boolean;
}

const API_URL = "https://api.github.com";
const PAGE_SIZE = 100;

/** Connections are the mutual follows, by account id. Options default to the `GITHUB_*` variables. */
export class GitHubSocialProvider extends OAuthSocialProvider {
	readonly connectionScopes: readonly string[] = [];
	protected readonly authorizationEndpoint = "https://github.com/login/oauth/authorize";
	protected readonly signInScopes = ["read:user", "user:email"];
	protected readonly tokenEndpoint = "https://github.com/login/oauth/access_token";

	constructor(
		options: SocialProviderOptions = getSocialProviderOptions("GITHUB"),
		fetchImpl?: typeof globalThis.fetch,
	) {
		super(options, fetchImpl);
	}

	async getProfile({ accessToken }: Pick<SocialTokens, "accessToken">): Promise<SocialProfile> {
		const [user, emails] = await Promise.all([
			this.get<{
				avatar_url?: string;
				email?: string | null;
				id: number;
				login: string;
				name?: string | null;
			}>(`${API_URL}/user`, accessToken),
			this.listEmails(accessToken),
		]);
		const primary = emails.find(email => email.primary);
		return {
			email: primary?.email ?? user.email ?? null,
			emailVerified: primary?.verified === true,
			id: String(user.id),
			image: user.avatar_url ?? null,
			name: user.name || user.login,
		};
	}

	protected override apiHeaders(): Record<string, string> {
		// GitHub refuses requests without a user agent.
		return {
			Accept: "application/vnd.github+json",
			"User-Agent": "hyoretsu-providers",
			"X-GitHub-Api-Version": "2026-03-10",
		};
	}

	protected async fetchConnections(accessToken: string, limit: number): Promise<SocialConnection[]> {
		const [following, followers] = await Promise.all([
			this.listUsers("/user/following", accessToken),
			this.listUsers("/user/followers", accessToken),
		]);
		const followerIds = new Set(followers.map(({ accountId }) => accountId));
		return following.filter(({ accountId }) => followerIds.has(accountId)).slice(0, limit);
	}

	private listUsers(path: string, accessToken: string): Promise<SocialConnection[]> {
		return this.collect<number>(MAX_SOCIAL_CONNECTIONS, async (page = 1) => {
			const users = await this.get<{ id: number }[]>(
				`${API_URL}${path}?per_page=${PAGE_SIZE}&page=${page}`,
				accessToken,
			);
			return {
				connections: users.map(({ id }) => ({ accountId: String(id) })),
				next: users.length === PAGE_SIZE ? page + 1 : undefined,
			};
		});
	}

	/** The user may have narrowed the scopes: the public e-mail is then used, as unverified. */
	private async listEmails(accessToken: string): Promise<GitHubEmail[]> {
		try {
			return await this.get<GitHubEmail[]>(`${API_URL}/user/emails`, accessToken);
		} catch (error) {
			if (error instanceof SocialRequestError && (error.status === 403 || error.status === 404))
				return [];
			throw error;
		}
	}
}
