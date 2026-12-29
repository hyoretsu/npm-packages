import { expect, test } from "bun:test";
import { resolveProvider, whatsAppProviders } from "../src";

interface Call {
	body: Record<string, unknown>;
	headers: Headers;
	url: string;
}

async function setup(...statuses: number[]) {
	const calls: Call[] = [];
	const fetchImpl = (async (url: string, init: RequestInit) => {
		calls.push({
			body: init.body ? JSON.parse(init.body as string) : {},
			headers: new Headers(init.headers),
			url,
		});
		return Response.json({ name: "main", status: "WORKING" }, { status: statuses.shift() ?? 200 });
	}) as unknown as typeof fetch;
	const provider = await resolveProvider(
		whatsAppProviders,
		"waha",
		{ apiKey: "key", baseUrl: "http://waha.test/", session: "main" },
		fetchImpl,
	);
	return { calls, provider };
}

test("sends text to a phone without the country code, legacy chat id first", async () => {
	const { calls, provider } = await setup();
	await provider.sendText("(11) 98888-7777", "oi");
	expect(calls).toHaveLength(1);
	expect(calls[0].url).toBe("http://waha.test/api/sendText");
	expect(calls[0].headers.get("x-api-key")).toBe("key");
	expect(calls[0].body).toEqual({ chatId: "551188887777@c.us", session: "main", text: "oi" });
});

test("falls back to the current chat id and keeps the HTTP status when both fail", async () => {
	const ok = await setup(422, 201);
	await ok.provider.sendText("5511988887777", "oi");
	expect(ok.calls.map(call => call.body.chatId)).toEqual(["551188887777@c.us", "5511988887777@c.us"]);

	const failed = await setup(422, 503);
	expect(failed.provider.sendText("5511988887777", "oi")).rejects.toMatchObject({ status: 503 });
});

test("reports a failed attachment and captions only the first one", async () => {
	const file = { filename: "a.pdf", mimeType: "application/pdf" as const, url: "http://files.test/a.pdf" };
	const ok = await setup();
	await ok.provider.sendMessage("11988887777", { attachments: [file, file], text: "oi" });
	expect(ok.calls.map(call => call.body.caption)).toEqual(["oi", undefined]);

	const failed = await setup(500, 500);
	expect(
		failed.provider.sendMessage("11988887777", { attachments: [file], text: "oi" }),
	).rejects.toMatchObject({
		status: 500,
	});
});

test("does not resend after a network failure", async () => {
	let calls = 0;
	const Provider = await whatsAppProviders.waha();
	const provider = new Provider({ baseUrl: "http://waha.test", session: "main" }, (async () => {
		calls++;
		throw new Error("timeout");
	}) as unknown as typeof fetch);
	expect(provider.sendText("11988887777", "oi")).rejects.toThrow("timeout");
	await Promise.resolve();
	expect(calls).toBe(1);
});

test("rejects invalid phones and reports session status", async () => {
	const { calls, provider } = await setup(200, 404);
	expect(provider.sendText("1133334444", "oi")).rejects.toThrow("Invalid Brazilian");
	expect(calls).toHaveLength(0);
	expect(await provider.getSessionStatus()).toBe("WORKING");
	expect(await provider.getSessionStatus("other")).toBe("MISSING");
});
