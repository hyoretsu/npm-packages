import { createHmac } from "node:crypto";
import {
	type SocialConnection,
	SocialPermissionError,
	type SocialProfile,
	type SocialTokens,
} from "../models";
import {
	getSocialProviderOptions,
	OAuthSocialProvider,
	type SocialProviderOptions,
} from "./OAuthSocialProvider";

interface FacebookFriendsPage {
	data?: { id: string }[];
	paging?: { cursors?: { after?: string }; next?: string };
}

const API_VERSION = "v26.0";
const GRAPH_URL = `https://graph.facebook.com/${API_VERSION}`;

/**
 * Connections are the friends who also use the application, by app-scoped account id. Options default to the
 * `FACEBOOK_*` variables. The server-side login flow documents no PKCE: the client secret protects the exchange.
 */
export class FacebookSocialProvider extends OAuthSocialProvider {
	readonly connectionScopes = ["user_friends"];
	protected readonly authorizationEndpoint = `https://www.facebook.com/${API_VERSION}/dialog/oauth`;
	protected readonly signInScopes = ["public_profile", "email"];
	protected override readonly supportsPkce = false;
	protected readonly tokenEndpoint = `${GRAPH_URL}/oauth/access_token`;

	constructor(
		options: SocialProviderOptions = getSocialProviderOptions("FACEBOOK"),
		fetchImpl?: typeof globalThis.fetch,
	) {
		super(options, fetchImpl);
	}

	async getProfile({ accessToken }: Pick<SocialTokens, "accessToken">): Promise<SocialProfile> {
		const user = await this.get<{
			email?: string;
			id: string;
			name?: string;
			picture?: { data?: { url?: string } };
		}>(this.graphUrl("/me", accessToken, { fields: "id,name,email,picture" }), accessToken);
		return {
			email: user.email ?? null,
			emailVerified: false,
			id: user.id,
			image: user.picture?.data?.url ?? null,
			name: user.name ?? "",
		};
	}

	/** Declining is a choice of the login dialog, which then does not ask again unless told to. */
	protected override authorizationParams({
		includeConnections,
	}: {
		includeConnections?: boolean;
	}): Record<string, string> {
		return includeConnections ? { auth_type: "rerequest" } : {};
	}

	protected async fetchConnections(accessToken: string, limit: number): Promise<SocialConnection[]> {
		// Without the permission the friends edge answers an empty list instead of an error.
		const { data: permissions = [] } = await this.get<{
			data?: { permission: string; status: string }[];
		}>(this.graphUrl("/me/permissions", accessToken), accessToken);
		if (
			!permissions.some(
				({ permission, status }) => permission === "user_friends" && status === "granted",
			)
		)
			throw new SocialPermissionError(403, `GET /${API_VERSION}/me/friends`);

		return this.collect<string>(limit, async after => {
			const page = await this.get<FacebookFriendsPage>(
				this.graphUrl("/me/friends", accessToken, {
					fields: "id",
					limit: "100",
					...(after ? { after } : {}),
				}),
				accessToken,
			);
			return {
				connections: (page.data ?? []).map(({ id }) => ({ accountId: id })),
				// `paging.next` embeds the access token, so only its cursor is used.
				next: page.paging?.next ? page.paging.cursors?.after : undefined,
			};
		});
	}

	/** The proof is accepted by every app and required by those that enforce it. */
	private graphUrl(path: string, accessToken: string, query: Record<string, string> = {}): string {
		const proof = createHmac("sha256", this.options.clientSecret).update(accessToken).digest("hex");
		return `${GRAPH_URL}${path}?${new URLSearchParams({ ...query, appsecret_proof: proof })}`;
	}
}
