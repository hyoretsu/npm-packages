import { type SocialConnection, type SocialProfile, SocialRequestError, type SocialTokens } from "../models";
import {
	emailConnection,
	getSocialProviderOptions,
	OAuthSocialProvider,
	type SocialProviderOptions,
} from "./OAuthSocialProvider";

export interface MicrosoftSocialProviderOptions extends SocialProviderOptions {
	/** Tenant id, `common` (default), `consumers` or `organizations`. */
	tenant?: string;
}

interface MicrosoftContactsPage {
	"@odata.nextLink"?: string;
	value?: { emailAddresses?: { address?: string | null }[] }[];
}

const GRAPH_ORIGIN = "https://graph.microsoft.com";

/**
 * Connections are the Outlook contacts, by e-mail. Options default to the `MICROSOFT_*` variables.
 * Microsoft lets a tenant administrator set any e-mail, so it is never reported as verified.
 */
export class MicrosoftSocialProvider extends OAuthSocialProvider {
	readonly connectionScopes = ["Contacts.Read"];
	protected readonly authorizationEndpoint: string;
	protected readonly signInScopes = ["openid", "email", "profile"];
	protected readonly tokenEndpoint: string;

	constructor(
		options: MicrosoftSocialProviderOptions = {
			...getSocialProviderOptions("MICROSOFT"),
			tenant: process.env.MICROSOFT_TENANT_ID?.trim() || undefined,
		},
		fetchImpl?: typeof globalThis.fetch,
	) {
		super(options, fetchImpl);
		const authority = `https://login.microsoftonline.com/${encodeURIComponent(options.tenant ?? "common")}/oauth2/v2.0`;
		this.authorizationEndpoint = `${authority}/authorize`;
		this.tokenEndpoint = `${authority}/token`;
	}

	/** `id` is the OIDC `sub`, which is specific to this application. */
	async getProfile({ accessToken }: Pick<SocialTokens, "accessToken">): Promise<SocialProfile> {
		const user = await this.get<{ email?: string; name?: string; sub: string }>(
			`${GRAPH_ORIGIN}/oidc/userinfo`,
			accessToken,
		);
		return {
			email: user.email ?? null,
			emailVerified: false,
			id: user.sub,
			image: null,
			name: user.name ?? "",
		};
	}

	protected fetchConnections(accessToken: string, limit: number): Promise<SocialConnection[]> {
		return this.collect<string>(
			limit,
			async (url = `${GRAPH_ORIGIN}/v1.0/me/contacts?$select=emailAddresses&$top=100`) => {
				const page = await this.get<MicrosoftContactsPage>(url, accessToken);
				const next = page["@odata.nextLink"];
				// The token only ever goes to Graph.
				if (next && new URL(next).origin !== GRAPH_ORIGIN)
					throw new SocialRequestError(200, "GET /v1.0/me/contacts");
				return {
					connections: (page.value ?? []).flatMap(contact =>
						(contact.emailAddresses ?? []).flatMap(({ address }) => emailConnection(address)),
					),
					next,
				};
			},
		);
	}
}
