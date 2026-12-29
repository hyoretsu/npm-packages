import type { LazyProvider } from "../lazy";
import type { WahaWhatsAppProvider } from "./implementations/WahaWhatsAppProvider";

export type { WahaClientOptions } from "./implementations/WahaClient";
export * from "./models";

export type WhatsAppProviderKeys = "waha";

export enum WhatsAppProvidersEnum {
	WAHA = "waha",
}

export const whatsAppProviders: Record<WhatsAppProviderKeys, LazyProvider<typeof WahaWhatsAppProvider>> = {
	waha: async () => (await import("./implementations/WahaWhatsAppProvider")).WahaWhatsAppProvider,
};
