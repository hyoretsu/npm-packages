export interface WhatsAppAttachment {
	filename: string;
	mimeType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
	url: string;
}

export interface WhatsAppMessage {
	attachments?: WhatsAppAttachment[];
	text: string;
}

export abstract class WhatsAppProvider {
	/** Raw driver status of a session; `MISSING` when it does not exist. */
	abstract getSessionStatus(sessionName?: string): Promise<string>;
	abstract sendMessage(phone: string, message: WhatsAppMessage, sessionName?: string): Promise<void>;

	sendText(phone: string, text: string, sessionName?: string): Promise<void> {
		return this.sendMessage(phone, { text }, sessionName);
	}
}
