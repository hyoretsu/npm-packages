import type { SocialAuthorizationRequest, SocialConnection, SocialProfile, SocialTokens } from "../models";
import {
	emailConnection,
	getSocialProviderOptions,
	OAuthSocialProvider,
	type SocialProviderOptions,
} from "./OAuthSocialProvider";

interface GoogleConnectionsPage {
	connections?: { emailAddresses?: { value?: string }[] }[];
	nextPageToken?: string;
}

/** Connections are the Google Contacts, by e-mail. Options default to the `GOOGLE_*` variables. */
export class GoogleSocialProvider extends OAuthSocialProvider {
	readonly connectionScopes = ["https://www.googleapis.com/auth/contacts.readonly"];
	protected readonly authorizationEndpoint = "https://accounts.google.com/o/oauth2/v2/auth";
	protected readonly signInScopes = ["openid", "email", "profile"];
	protected readonly tokenEndpoint = "https://oauth2.googleapis.com/token";

	constructor(
		options: SocialProviderOptions = getSocialProviderOptions("GOOGLE"),
		fetchImpl?: typeof globalThis.fetch,
	) {
		super(options, fetchImpl);
	}

	async getProfile({ accessToken }: Pick<SocialTokens, "accessToken">): Promise<SocialProfile> {
		const user = await this.get<{
			email?: string;
			email_verified?: boolean;
			name?: string;
			picture?: string;
			sub: string;
		}>("https://openidconnect.googleapis.com/v1/userinfo", accessToken);
		return {
			email: user.email ?? null,
			emailVerified: Boolean(user.email) && user.email_verified === true,
			id: user.sub,
			image: user.picture ?? null,
			name: user.name ?? "",
		};
	}

	/** Asking for the contacts later keeps what was already granted. */
	protected override authorizationParams({
		includeConnections,
	}: SocialAuthorizationRequest): Record<string, string> {
		return includeConnections ? { include_granted_scopes: "true" } : {};
	}

	protected fetchConnections(accessToken: string, limit: number): Promise<SocialConnection[]> {
		return this.collect<string>(limit, async pageToken => {
			const url = new URL("https://people.googleapis.com/v1/people/me/connections");
			url.searchParams.set("pageSize", "1000");
			url.searchParams.set("personFields", "emailAddresses");
			if (pageToken) url.searchParams.set("pageToken", pageToken);
			const page = await this.get<GoogleConnectionsPage>(url.href, accessToken);
			return {
				connections: (page.connections ?? []).flatMap(person =>
					(person.emailAddresses ?? []).flatMap(({ value }) => emailConnection(value)),
				),
				next: page.nextPageToken || undefined,
			};
		});
	}
}
