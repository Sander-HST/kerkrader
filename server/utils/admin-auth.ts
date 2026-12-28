import * as oidc from "openid-client";
import {
	createError,
	getMethod,
	getRequestHeader,
	getRequestURL,
	setHeader,
	useSession,
} from "h3";
import type { H3Event } from "h3";
import { loadAdminSecrets } from "./admin-secrets.ts";

const ADMIN_COOKIE = "kerkrader_admin";
const ADMIN_SESSION_SECONDS = 8 * 60 * 60;
const OAUTH_SESSION_SECONDS = 10 * 60;
const GOOGLE_ISSUER = "https://accounts.google.com";

interface AdminIdentity {
	sub: string;
	email: string;
	name: string;
}

interface OAuthTransaction {
	state: string;
	nonce: string;
	codeVerifier: string;
	expiresAt: number;
}

interface AdminSession {
	identity?: AdminIdentity;
	csrfToken?: string;
	expiresAt?: number;
	oauthTransaction?: OAuthTransaction;
}

export interface AdminPrincipal {
	identity: AdminIdentity;
	csrfToken: string;
}

type RuntimeAuthConfig = {
	appSecret: string;
	appURL: string;
	adminEmails: string;
	oauth: {
		google: {
			clientId: string;
			clientSecret: string;
		};
	};
};

let googleConfiguration: {
	clientId: string;
	clientSecret: string;
	promise: Promise<oidc.Configuration>;
} | undefined;
const requestConfig = new WeakMap<H3Event, Promise<RuntimeAuthConfig>>();

function authConfig(event: H3Event): Promise<RuntimeAuthConfig> {
	let settings = requestConfig.get(event);
	if (!settings) {
		settings = (async () => {
			const config = useRuntimeConfig(event) as RuntimeAuthConfig;
			const secretId = process.env.NUXT_ADMIN_SECRET_ID;
			if (secretId) {
				const secret = await loadAdminSecrets(secretId);
				return { ...secret, appURL: config.appURL };
			}
			if (
				typeof config.appSecret !== "string" ||
				config.appSecret.length < 32 ||
				config.appSecret !== process.env.NUXT_APP_SECRET
			) {
				throw createError({ statusCode: 503, statusMessage: "Admin authentication is unavailable." });
			}
			return config;
		})();
		requestConfig.set(event, settings);
	}
	return settings;
}

function publicOrigin(config: RuntimeAuthConfig): URL {
	let url: URL;
	try {
		url = new URL(config.appURL);
	} catch {
		throw createError({ statusCode: 503, statusMessage: "Admin authentication is unavailable." });
	}
	if (
		(url.protocol !== "https:" && url.protocol !== "http:") ||
		url.username ||
		url.password ||
		url.pathname !== "/" ||
		url.search ||
		url.hash
	) {
		throw createError({ statusCode: 503, statusMessage: "Admin authentication is unavailable." });
	}
	return url;
}

async function sessionConfig(event: H3Event, maxAge: number) {
	const config = await authConfig(event);
	const secure =
		process.env.NODE_ENV === "production" ||
		getRequestURL(event).protocol === "https:";
	return {
		name: ADMIN_COOKIE,
		password: config.appSecret,
		maxAge,
		sessionHeader: false as const,
		cookie: {
			httpOnly: true,
			secure,
			sameSite: "lax" as const,
			path: "/",
		},
	};
}

export async function getAdminSession(
	event: H3Event,
	maxAge = ADMIN_SESSION_SECONDS,
) {
	return useSession<AdminSession>(event, await sessionConfig(event, maxAge));
}

export function normalizeAdminEmail(email: string): string {
	return email.trim().toLowerCase();
}

export function parseAdminAllowlist(value: string | undefined | null): Set<string> {
	return new Set(
		(value ?? "")
			.split(",")
			.map(normalizeAdminEmail)
			.filter(Boolean),
	);
}

export function isAdminAllowed(
	email: string,
	allowlist: string | undefined | null,
): boolean {
	const normalized = normalizeAdminEmail(email);
	return normalized.length > 0 && parseAdminAllowlist(allowlist).has(normalized);
}

export function validateGoogleClaims(
	claims: oidc.IDToken | undefined,
	clientId: string,
	now = Math.floor(Date.now() / 1000),
): AdminIdentity {
	if (
		!claims ||
		claims.iss !== GOOGLE_ISSUER ||
		(typeof claims.aud === "string"
			? claims.aud !== clientId
			: !Array.isArray(claims.aud) ||
				!claims.aud.includes(clientId) ||
				(claims.aud.length > 1 && claims.azp !== clientId)) ||
		typeof claims.exp !== "number" ||
		claims.exp <= now ||
		typeof claims.sub !== "string" ||
		claims.sub.length === 0 ||
		typeof claims.email !== "string" ||
		claims.email_verified !== true
	) {
		throw createError({ statusCode: 403, statusMessage: "Google account is not authorized." });
	}

	return {
		sub: claims.sub,
		email: normalizeAdminEmail(claims.email),
		name:
			typeof claims.name === "string" && claims.name.trim()
				? claims.name.trim()
				: normalizeAdminEmail(claims.email),
	};
}

export function assertSameOriginMutation(
	method: string,
	origin: string | undefined,
	expectedOrigin: string,
	csrfToken: string | undefined,
	expectedCsrfToken: string | undefined,
): void {
	if (["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) return;
	if (
		!origin ||
		origin !== expectedOrigin ||
		!csrfToken ||
		!expectedCsrfToken ||
		csrfToken !== expectedCsrfToken
	) {
		throw createError({ statusCode: 403, statusMessage: "Cross-origin request rejected." });
	}
}

export async function createGoogleAuthorizationRequest(
	configuration: oidc.Configuration,
	redirectURI: string,
): Promise<{ url: URL; transaction: OAuthTransaction }> {
	const state = oidc.randomState();
	const nonce = oidc.randomNonce();
	const codeVerifier = oidc.randomPKCECodeVerifier();
	const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
	return {
		url: oidc.buildAuthorizationUrl(configuration, {
			redirect_uri: redirectURI,
			scope: "openid email profile",
			state,
			nonce,
			code_challenge: codeChallenge,
			code_challenge_method: "S256",
		}),
		transaction: {
			state,
			nonce,
			codeVerifier,
			expiresAt: Date.now() + OAUTH_SESSION_SECONDS * 1000,
		},
	};
}

export function exchangeGoogleAuthorizationCode(
	configuration: oidc.Configuration,
	callbackURL: URL,
	transaction: OAuthTransaction,
) {
	return oidc.authorizationCodeGrant(configuration, callbackURL, {
		expectedState: transaction.state,
		expectedNonce: transaction.nonce,
		pkceCodeVerifier: transaction.codeVerifier,
	});
}

async function googleClient(settings: RuntimeAuthConfig): Promise<oidc.Configuration> {
	const { clientId, clientSecret } = settings.oauth.google;
	if (!clientId || !clientSecret) {
		throw createError({ statusCode: 503, statusMessage: "Google sign-in is not configured." });
	}
	if (googleConfiguration?.clientId !== clientId || googleConfiguration.clientSecret !== clientSecret) {
		const promise = oidc
			.discovery(new URL(GOOGLE_ISSUER), clientId, clientSecret)
			.catch(() => {
				if (googleConfiguration?.promise === promise) googleConfiguration = undefined;
				throw createError({ statusCode: 503, statusMessage: "Google sign-in is unavailable." });
			});
		googleConfiguration = { clientId, clientSecret, promise };
	}
	return googleConfiguration.promise;
}

export async function beginGoogleSignIn(event: H3Event): Promise<URL> {
	setHeader(event, "Cache-Control", "no-store");
	const settings = await authConfig(event);
	const callbackURL = new URL("/api/auth/callback", publicOrigin(settings));
	const configuration = await googleClient(settings);
	const { url, transaction } = await createGoogleAuthorizationRequest(
		configuration,
		callbackURL.href,
	);
	const session = await getAdminSession(event, OAUTH_SESSION_SECONDS);
	await session.update({ oauthTransaction: transaction });
	return url;
}

export async function finishGoogleSignIn(
	event: H3Event,
): Promise<{ identity: AdminIdentity; csrfToken: string }> {
	setHeader(event, "Cache-Control", "no-store");
	const settings = await authConfig(event);
	const callbackURL = new URL("/api/auth/callback", publicOrigin(settings));
	const requestURL = getRequestURL(event);
	callbackURL.search = requestURL.search;
	const session = await getAdminSession(event);
	const transaction = session.data.oauthTransaction;
	const queryState = requestURL.searchParams.get("state");
	const code = requestURL.searchParams.get("code");

	if (
		!transaction ||
		transaction.expiresAt <= Date.now() ||
		!queryState ||
		queryState !== transaction.state ||
		!code
	) {
		throw createError({ statusCode: 401, statusMessage: "Sign-in session expired." });
	}

	const configuration = await googleClient(settings);
	let tokens: Awaited<ReturnType<typeof exchangeGoogleAuthorizationCode>>;
	try {
		tokens = await exchangeGoogleAuthorizationCode(configuration, callbackURL, transaction);
	} catch {
		throw createError({ statusCode: 401, statusMessage: "Sign-in session expired." });
	}
	const identity = validateGoogleClaims(
		tokens.claims(),
		settings.oauth.google.clientId,
	);
	if (!isAdminAllowed(identity.email, settings.adminEmails)) {
		throw createError({ statusCode: 403, statusMessage: "Google account is not authorized." });
	}

	const csrfToken = oidc.randomState();
	const expiresAt = Date.now() + ADMIN_SESSION_SECONDS * 1000;
	await session.update((data) => {
		for (const key of Object.keys(data)) Reflect.deleteProperty(data, key);
		return { identity, csrfToken, expiresAt };
	});
	return { identity, csrfToken };
}

export async function requireAdmin(event: H3Event): Promise<AdminPrincipal> {
	setHeader(event, "Cache-Control", "no-store");
	const session = await getAdminSession(event);
	const identity = session.data.identity;
	const csrfToken = session.data.csrfToken;
	if (
		!identity ||
		typeof identity.email !== "string" ||
		typeof identity.sub !== "string" ||
		typeof csrfToken !== "string" ||
		typeof session.data.expiresAt !== "number" ||
		session.data.expiresAt <= Date.now()
	) {
		throw createError({ statusCode: 401, statusMessage: "Admin session expired." });
	}

	const settings = await authConfig(event);
	if (!isAdminAllowed(identity.email, settings.adminEmails)) {
		await session.clear();
		throw createError({ statusCode: 403, statusMessage: "Admin access is forbidden." });
	}

	assertSameOriginMutation(
		getMethod(event),
		getRequestHeader(event, "origin"),
		publicOrigin(settings).origin,
		getRequestHeader(event, "x-csrf-token"),
		csrfToken,
	);
	return { identity, csrfToken };
}
