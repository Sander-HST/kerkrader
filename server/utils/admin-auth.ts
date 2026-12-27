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

let googleConfiguration: Promise<oidc.Configuration> | undefined;

function authConfig(event?: H3Event): RuntimeAuthConfig {
	return useRuntimeConfig(event) as RuntimeAuthConfig;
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

function sessionConfig(event: H3Event, maxAge: number) {
	const config = authConfig(event);
	const configuredSecret = process.env.NUXT_APP_SECRET;
	if (
		typeof config.appSecret !== "string" ||
		config.appSecret.length < 32 ||
		config.appSecret !== configuredSecret
	) {
		throw createError({ statusCode: 503, statusMessage: "Admin authentication is unavailable." });
	}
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
	return useSession<AdminSession>(event, sessionConfig(event, maxAge));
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

async function googleClient(event: H3Event): Promise<oidc.Configuration> {
	const { clientId, clientSecret } = authConfig(event).oauth.google;
	if (!clientId || !clientSecret) {
		throw createError({ statusCode: 503, statusMessage: "Google sign-in is not configured." });
	}
	if (!googleConfiguration) {
		googleConfiguration = oidc
			.discovery(new URL(GOOGLE_ISSUER), clientId, clientSecret)
			.catch((error: unknown) => {
				googleConfiguration = undefined;
				throw error;
			});
	}
	return googleConfiguration;
}

export async function beginGoogleSignIn(event: H3Event): Promise<URL> {
	setHeader(event, "Cache-Control", "no-store");
	const settings = authConfig(event);
	const callbackURL = new URL("/api/auth/callback", publicOrigin(settings));
	const configuration = await googleClient(event);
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
	const settings = authConfig(event);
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

	const configuration = await googleClient(event);
	const tokens = await exchangeGoogleAuthorizationCode(
		configuration,
		callbackURL,
		transaction,
	);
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

	const settings = authConfig(event);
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
