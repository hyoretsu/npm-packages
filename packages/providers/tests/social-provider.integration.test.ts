import { expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { resolveProvider, type SocialProviderKeys, socialProviders } from "../src";

interface Call {
	body: URLSearchParams;
	headers: Headers;
	signal: unknown;
	url: URL;
}
type Answer = Response | unknown;

const codeVerifier = "v".repeat(43);
const redirectUri = "https://app.test/callback";

/** `answer` receives each call; anything that is not a Response is sent as JSON. */
async function setup(key: SocialProviderKeys, answer: (call: Call) => Answer = () => ({})) {
	const calls: Call[] = [];
	const fetchImpl = (async (url: string, init: RequestInit) => {
		const call = {
			body: new URLSearchParams(init.body as URLSearchParams | undefined),
			headers: new Headers(init.headers),
			signal: init.signal,
			url: new URL(url),
		};
		calls.push(call);
		const result = answer(call);
		return result instanceof Response ? result : Response.json(result);
	}) as unknown as typeof fetch;
	const provider = await resolveProvider(
		socialProviders,
		key,
		{ clientId: "client", clientSecret: "secret" },
		fetchImpl,
	);
	return { calls, provider };
}

const status = (code: number) => new Response("token-in-body", { status: code });

test("authorization URL carries state, PKCE S256 and the contacts scope only when asked", async () => {
	const { provider } = await setup("google");
	const request = { codeVerifier, redirectUri, state: "state" };
	const signIn = new URL(provider.createAuthorizationUrl({ ...request, scopes: ["extra"] })).searchParams;
	expect(signIn.get("state")).toBe("state");
	expect(signIn.get("redirect_uri")).toBe(redirectUri);
	expect(signIn.get("scope")).toBe("openid email profile extra");
	expect(signIn.get("code_challenge_method")).toBe("S256");
	expect(signIn.get("code_challenge")).toBe(createHash("sha256").update(codeVerifier).digest("base64url"));

	const contacts = new URL(provider.createAuthorizationUrl({ ...request, includeConnections: true }));
	expect(contacts.searchParams.get("scope")).toContain("contacts.readonly");
	expect(contacts.searchParams.get("include_granted_scopes")).toBe("true");
});

test("Facebook has no PKCE and asks again for a declined permission", async () => {
	const { calls, provider } = await setup("facebook", () => ({ access_token: "t" }));
	const url = new URL(
		provider.createAuthorizationUrl({ codeVerifier, includeConnections: true, redirectUri, state: "s" }),
	);
	expect(url.searchParams.has("code_challenge")).toBe(false);
	expect(url.searchParams.get("auth_type")).toBe("rerequest");
	expect(url.searchParams.get("scope")).toContain("user_friends");
	expect(await provider.exchangeCode({ code: "c", codeVerifier, redirectUri })).toEqual({
		accessToken: "t",
		scopes: [],
	});
	expect(calls[0].body.has("code_verifier")).toBe(false);
});

test("Microsoft uses the configured tenant", async () => {
	const provider = await resolveProvider(socialProviders, "microsoft", {
		clientId: "c",
		clientSecret: "s",
		tenant: "consumers",
	});
	expect(provider.createAuthorizationUrl({ codeVerifier, redirectUri, state: "s" })).toStartWith(
		"https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?",
	);
});

test("exchanges the code and normalizes the tokens", async () => {
	const { calls, provider } = await setup("github", () => ({
		access_token: "access",
		expires_in: 3600,
		id_token: "id",
		refresh_token: "refresh",
		scope: "read:user,user:email",
	}));
	const tokens = await provider.exchangeCode({ code: "code", codeVerifier, redirectUri });
	expect(tokens).toMatchObject({
		accessToken: "access",
		idToken: "id",
		refreshToken: "refresh",
		scopes: ["read:user", "user:email"],
	});
	expect(Math.abs(tokens.expiresAt!.getTime() - Date.now() - 3_600_000)).toBeLessThan(5000);
	expect(Object.fromEntries(calls[0].body)).toEqual({
		client_id: "client",
		client_secret: "secret",
		code: "code",
		code_verifier: codeVerifier,
		grant_type: "authorization_code",
		redirect_uri: redirectUri,
	});
});

test("a refused code fails without exposing the response, even with status 200 or invalid JSON", async () => {
	for (const answer of [{ error: "bad", error_description: "token-in-body" }, status(400), status(200)]) {
		const { provider } = await setup("github", () => answer);
		const error = await provider.exchangeCode({ code: "c", codeVerifier, redirectUri }).catch(e => e);
		expect(error).toMatchObject({
			name: "SocialRequestError",
			operation: "POST /login/oauth/access_token",
		});
		expect(String(error)).not.toContain("token-in-body");
	}
});

test("the e-mail is verified only when the provider asserts it", async () => {
	const tokens = { accessToken: "t" };
	for (const verified of [true, false, undefined]) {
		const google = await setup("google", () => ({
			email: "a@b.c",
			email_verified: verified,
			name: "A",
			sub: "1",
		}));
		expect(await google.provider.getProfile(tokens)).toEqual({
			email: "a@b.c",
			emailVerified: verified === true,
			id: "1",
			image: null,
			name: "A",
		});
	}
	const microsoft = await setup("microsoft", () => ({ email: "a@b.c", email_verified: true, sub: "1" }));
	expect(await microsoft.provider.getProfile(tokens)).toMatchObject({
		email: "a@b.c",
		emailVerified: false,
	});
	const facebook = await setup("facebook", () => ({ id: "1", name: "A" }));
	expect(await facebook.provider.getProfile(tokens)).toMatchObject({ email: null, emailVerified: false });
});

test("GitHub takes the primary e-mail and survives a narrowed scope", async () => {
	const user = { email: "public@b.c", id: 7, login: "login", name: null };
	const full = await setup("github", ({ url }) =>
		url.pathname === "/user"
			? user
			: [
					{ email: "other@b.c", primary: false, verified: true },
					{ email: "main@b.c", primary: true, verified: true },
				],
	);
	expect(await full.provider.getProfile({ accessToken: "t" })).toMatchObject({
		email: "main@b.c",
		emailVerified: true,
		id: "7",
		name: "login",
	});
	expect(full.calls[0].headers.get("authorization")).toBe("Bearer t");

	const narrowed = await setup("github", ({ url }) => (url.pathname === "/user" ? user : status(404)));
	expect(await narrowed.provider.getProfile({ accessToken: "t" })).toMatchObject({
		email: "public@b.c",
		emailVerified: false,
	});
});

test("Google contacts follow the pages, normalize, dedupe and stop at the limit", async () => {
	const answer = ({ url }: Call) =>
		url.searchParams.get("pageToken") === "2"
			? { connections: [{ emailAddresses: [{ value: "a@b.c" }, { value: "d@b.c" }] }] }
			: {
					connections: [{ emailAddresses: [{ value: " A@B.c " }] }, {}, { emailAddresses: [{}] }],
					nextPageToken: "2",
				};
	const all = await setup("google", answer);
	expect(await all.provider.listConnections("t")).toEqual([{ email: "a@b.c" }, { email: "d@b.c" }]);
	expect(all.calls).toHaveLength(2);
	for (const call of all.calls) expect(call.signal).toBeInstanceOf(AbortSignal);

	const one = await setup("google", answer);
	expect(await one.provider.listConnections("t", { limit: 1 })).toEqual([{ email: "a@b.c" }]);
	expect(one.calls).toHaveLength(1);

	const none = await setup("google", answer);
	expect(await none.provider.listConnections("t", { limit: 0 })).toEqual([]);
	expect(none.calls).toHaveLength(0);
});

test("endless pages stop at the request and result caps", async () => {
	const empty = await setup("google", () => ({ nextPageToken: "again" }));
	expect(await empty.provider.listConnections("t")).toEqual([]);
	expect(empty.calls).toHaveLength(50);

	let id = 0;
	const full = await setup("google", () => ({
		connections: Array.from({ length: 1000 }, () => ({ emailAddresses: [{ value: `${id++}@b.c` }] })),
		nextPageToken: "again",
	}));
	expect(await full.provider.listConnections("t", { limit: 1_000_000 })).toHaveLength(5000);
});

test("Microsoft follows nextLink only inside Graph", async () => {
	const next = "https://graph.microsoft.com/v1.0/me/contacts?$skip=100";
	const ok = await setup("microsoft", ({ url }) =>
		url.href === next
			? { value: [{ emailAddresses: [{ address: "d@b.c" }] }] }
			: { "@odata.nextLink": next, value: [{ emailAddresses: [{ address: "a@b.c" }] }] },
	);
	expect(await ok.provider.listConnections("t")).toEqual([{ email: "a@b.c" }, { email: "d@b.c" }]);

	const evil = await setup("microsoft", () => ({ "@odata.nextLink": "https://evil.test/", value: [] }));
	await expect(evil.provider.listConnections("t")).rejects.toMatchObject({ name: "SocialRequestError" });
	expect(evil.calls).toHaveLength(1);
});

test("Facebook lists friends by id with the app secret proof, never through the URL that holds the token", async () => {
	const { calls, provider } = await setup("facebook", ({ url }) => {
		if (url.pathname.endsWith("/permissions"))
			return { data: [{ permission: "user_friends", status: "granted" }] };
		return url.searchParams.get("after") === "x"
			? { data: [{ id: "2" }], paging: { cursors: { after: "y" } } }
			: {
					data: [{ id: "1" }],
					paging: { cursors: { after: "x" }, next: "https://evil.test/?access_token=t" },
				};
	});
	expect(await provider.listConnections("t")).toEqual([{ accountId: "1" }, { accountId: "2" }]);
	expect(calls.map(call => call.url.host)).toEqual(Array(3).fill("graph.facebook.com"));
	expect(calls[1].url.searchParams.get("appsecret_proof")).toBe(
		createHmac("sha256", "secret").update("t").digest("hex"),
	);
});

test("GitHub connections are the mutual follows across pages", async () => {
	const firstPage = Array.from({ length: 100 }, (_, index) => ({ id: index + 1000 }));
	const { provider } = await setup("github", ({ url }) => {
		if (url.pathname === "/user/followers") return [{ id: 1 }, { id: 2 }];
		return url.searchParams.get("page") === "1" ? firstPage : [{ id: 2 }, { id: 3 }];
	});
	expect(provider.connectionScopes).toEqual([]);
	expect(await provider.listConnections("t")).toEqual([{ accountId: "2" }]);
});

test("missing permission is a distinct error; other failures are not", async () => {
	for (const key of ["facebook", "github", "google", "microsoft"] as const) {
		for (const code of [401, 403]) {
			const { provider } = await setup(key, () => status(code));
			await expect(provider.listConnections("t")).rejects.toMatchObject({
				name: "SocialPermissionError",
				status: code,
			});
		}
		const { provider } = await setup(key, () => status(500));
		await expect(provider.listConnections("t")).rejects.toMatchObject({
			name: "SocialRequestError",
			status: 500,
		});
	}
	const declined = await setup("facebook", () => ({
		data: [{ permission: "user_friends", status: "declined" }],
	}));
	await expect(declined.provider.listConnections("t")).rejects.toMatchObject({
		name: "SocialPermissionError",
	});
});

test("credentials come from the environment", async () => {
	const Provider = await socialProviders.google();
	const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = process.env;
	try {
		delete process.env.GOOGLE_CLIENT_ID;
		expect(() => new Provider()).toThrow("GOOGLE_CLIENT_ID");
		process.env.GOOGLE_CLIENT_ID = "from-env";
		process.env.GOOGLE_CLIENT_SECRET = "s";
		expect(new Provider().createAuthorizationUrl({ codeVerifier, redirectUri, state: "s" })).toContain(
			"client_id=from-env",
		);
	} finally {
		for (const [name, value] of Object.entries({ GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret }))
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
	}
});
