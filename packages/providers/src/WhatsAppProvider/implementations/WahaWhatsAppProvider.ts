import { type WhatsAppMessage, WhatsAppProvider } from "../models";
import { getWahaClientOptions, WahaClient, type WahaClientOptions, WahaRequestError } from "./WahaClient";

/** Requires a running WAHA instance with an authenticated session. Options default to the `WAHA_*` variables. */
export class WahaWhatsAppProvider extends WhatsAppProvider {
	private readonly client: WahaClient;

	constructor(options: WahaClientOptions = getWahaClientOptions(), fetchImpl?: typeof globalThis.fetch) {
		super();
		this.client = new WahaClient(options, fetchImpl);
	}

	sendMessage(phone: string, message: WhatsAppMessage, sessionName?: string): Promise<void> {
		return this.client.sendMessage(phone, message, sessionName);
	}

	async getSessionStatus(sessionName?: string): Promise<string> {
		try {
			return (await this.client.getSession(sessionName)).status;
		} catch (error) {
			if (error instanceof WahaRequestError && error.status === 404) return "MISSING";
			throw error;
		}
	}
}
