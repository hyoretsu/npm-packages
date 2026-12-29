import type { WhatsAppMessage } from "../models";

export interface WahaClientOptions {
	apiKey?: string;
	baseUrl: string;
	session: string;
	timeoutMs?: number;
}

export interface WahaSessionInfo {
	name: string;
	status: string;
}

export class InvalidWhatsAppPhoneError extends Error {
	constructor() {
		super("Invalid Brazilian WhatsApp phone number");
		this.name = "InvalidWhatsAppPhoneError";
	}
}

export class WahaRequestError extends Error {
	constructor(
		readonly status: number,
		readonly operation: string,
	) {
		super(`WAHA request failed (${status}): ${operation}`);
		this.name = "WahaRequestError";
	}
}

/** Accepts a Brazilian mobile with or without the country code; returns 55 + DDD + 9 digits. */
export function normalizeBrazilianWhatsAppPhone(phone: string): string {
	const digits = phone.replace(/\D/g, "");
	const full = digits.length === 11 ? `55${digits}` : digits;
	if (!/^55\d{11}$/.test(full)) throw new InvalidWhatsAppPhoneError();
	return full;
}

/** WAHA resolves most Brazilian contacts by the legacy JID, without the mobile ninth digit, so it goes first. */
export function getWahaBrazilianChatIds(phone: string): [string, string] {
	const digits = normalizeBrazilianWhatsAppPhone(phone);
	return [`${digits.slice(0, 4)}${digits.slice(5)}@c.us`, `${digits}@c.us`];
}

export function getWahaClientOptions(): WahaClientOptions {
	const baseUrl = process.env.WAHA_BASE_URL?.trim();
	if (!baseUrl) throw new Error("WAHA_BASE_URL is required when WAHA is enabled");
	return {
		apiKey: process.env.WAHA_API_KEY?.trim() || undefined,
		baseUrl,
		session: process.env.WAHA_SESSION?.trim() || "default",
	};
}

export class WahaClient {
	constructor(
		private readonly options: WahaClientOptions,
		private readonly fetchImpl: typeof globalThis.fetch = globalThis.fetch,
	) {}

	async getSession(session = this.options.session): Promise<WahaSessionInfo> {
		const response = await this.request("GET", `/api/sessions/${encodeURIComponent(session)}`);
		return response.json() as Promise<WahaSessionInfo>;
	}

	/** The text is the caption of the first attachment, when there is one. */
	async sendMessage(
		phone: string,
		message: WhatsAppMessage,
		session = this.options.session,
	): Promise<void> {
		if (!message.attachments?.length) {
			await this.sendToPhone(phone, "/api/sendText", { session, text: message.text });
			return;
		}
		for (const [index, { filename, mimeType, url }] of message.attachments.entries()) {
			await this.sendToPhone(phone, "/api/sendFile", {
				...(index === 0 && message.text ? { caption: message.text } : {}),
				file: { filename, mimetype: mimeType, url },
				session,
			});
		}
	}

	/** Tries the second chat id only when WAHA answered with an error: after a timeout the first may have been sent. */
	private async sendToPhone(phone: string, path: string, body: Record<string, unknown>): Promise<void> {
		const [legacy, current] = getWahaBrazilianChatIds(phone);
		try {
			await this.request("POST", path, { ...body, chatId: legacy });
		} catch (error) {
			if (!(error instanceof WahaRequestError)) throw error;
			await this.request("POST", path, { ...body, chatId: current });
		}
	}

	private async request(method: string, path: string, body?: unknown): Promise<Response> {
		const response = await this.fetchImpl(`${this.options.baseUrl.replace(/\/+$/, "")}${path}`, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: {
				...(this.options.apiKey ? { "X-Api-Key": this.options.apiKey } : {}),
				...(body === undefined ? {} : { "Content-Type": "application/json" }),
				Accept: "application/json",
			},
			method,
			signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
		});
		if (!response.ok) throw new WahaRequestError(response.status, `${method} ${path}`);
		return response;
	}
}
