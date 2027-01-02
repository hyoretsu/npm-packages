import type { LazyProvider } from "../lazy";
import type { FacebookSocialProvider } from "./implementations/FacebookSocialProvider";
import type { GitHubSocialProvider } from "./implementations/GitHubSocialProvider";
import type { GoogleSocialProvider } from "./implementations/GoogleSocialProvider";
import type { MicrosoftSocialProvider } from "./implementations/MicrosoftSocialProvider";

export type { MicrosoftSocialProviderOptions } from "./implementations/MicrosoftSocialProvider";
export type { SocialProviderOptions } from "./implementations/OAuthSocialProvider";
export * from "./models";

export type SocialProviderKeys = "facebook" | "github" | "google" | "microsoft";

export enum SocialProvidersEnum {
	FACEBOOK = "facebook",
	GITHUB = "github",
	GOOGLE = "google",
	MICROSOFT = "microsoft",
}

export const socialProviders = {
	facebook: async () => (await import("./implementations/FacebookSocialProvider")).FacebookSocialProvider,
	github: async () => (await import("./implementations/GitHubSocialProvider")).GitHubSocialProvider,
	google: async () => (await import("./implementations/GoogleSocialProvider")).GoogleSocialProvider,
	microsoft: async () =>
		(await import("./implementations/MicrosoftSocialProvider")).MicrosoftSocialProvider,
} satisfies {
	facebook: LazyProvider<typeof FacebookSocialProvider>;
	github: LazyProvider<typeof GitHubSocialProvider>;
	google: LazyProvider<typeof GoogleSocialProvider>;
	microsoft: LazyProvider<typeof MicrosoftSocialProvider>;
};
