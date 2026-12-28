<template>
	<div class="admin-shell">
		<header class="admin-header">
			<NuxtLink class="admin-brand" to="/admin">Kerkrader.nl · Beheer</NuxtLink>
			<nav v-if="identity" aria-label="Beheernavigatie" class="admin-nav">
				<NuxtLink to="/admin" :aria-current="$route.path === '/admin' ? 'page' : undefined">Overzicht</NuxtLink>
				<NuxtLink to="/admin/uitdagingen" :aria-current="$route.path.startsWith('/admin/uitdagingen') ? 'page' : undefined">Uitdagingen</NuxtLink>
				<NuxtLink to="/admin/kerken" :aria-current="$route.path.startsWith('/admin/kerken') ? 'page' : undefined">Kerken</NuxtLink>
				<NuxtLink to="/admin/integraties" :aria-current="$route.path.startsWith('/admin/integraties') ? 'page' : undefined">Integraties</NuxtLink>
				<span>{{ identity.email }}</span>
				<button type="button" :disabled="loggingOut" @click="logout">
					{{ loggingOut ? "Afmelden…" : "Afmelden" }}
				</button>
			</nav>
		</header>
		<main class="admin-main">
			<p v-if="loading" role="status">Beheersessie controleren…</p>
			<slot v-else-if="identity" />
		</main>
	</div>
</template>

<script setup lang="ts">
interface AdminSessionResponse {
	identity: { email: string; name: string };
	csrfToken: string;
	expiresAt: number;
}

const identity = ref<AdminSessionResponse["identity"] | null>(null);
const csrfToken = useState("admin-csrf-token", () => "");
const loading = ref(true);
const loggingOut = ref(false);
const router = useRouter();
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

async function checkSession() {
	try {
		const session = await $fetch<AdminSessionResponse>("/api/admin/session", {
			cache: "no-store",
		});
		identity.value = session.identity;
		csrfToken.value = session.csrfToken;
		if (expiryTimer) clearTimeout(expiryTimer);
		expiryTimer = setTimeout(
			() => void router.replace("/admin/inloggen?status=expired"),
			Math.max(0, session.expiresAt - Date.now()),
		);
	} catch (error) {
		const status = (error as { response?: { status?: number } }).response?.status;
		identity.value = null;
		csrfToken.value = "";
		await router.replace(
			`/admin/inloggen?status=${status === 403 ? "forbidden" : "expired"}`,
		);
	}
}

async function logout() {
	loggingOut.value = true;
	try {
		await $fetch("/api/auth/logout", {
			method: "POST",
			headers: { "x-csrf-token": csrfToken.value },
		});
		await router.replace("/admin/inloggen");
	} catch {
		await router.replace("/admin/inloggen?status=expired");
	} finally {
		loggingOut.value = false;
	}
}

function onFocus() {
	void checkSession();
}

onMounted(async () => {
	await checkSession();
	loading.value = false;
	if (identity.value) {
		window.addEventListener("focus", onFocus);
	}
});

onBeforeUnmount(() => {
	if (expiryTimer) clearTimeout(expiryTimer);
	window.removeEventListener("focus", onFocus);
});
</script>

<style scoped>
.admin-shell {
	min-height: 100vh;
	background: var(--app-background);
	color: var(--app-text);
}

.admin-header {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
	padding: 1rem clamp(1rem, 5vw, 4rem);
	border-bottom: 1px solid var(--color-border);
}

.admin-brand {
	color: var(--app-primary);
	font-family: var(--font-heading);
	font-size: 1.25rem;
	font-weight: 700;
	text-decoration: none;
}

.admin-nav {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 1rem;
}

.admin-nav a {
	color: inherit;
}

.admin-nav button {
	border: 0;
	border-radius: var(--radius-default);
	padding: 0.6rem 0.9rem;
	background: var(--app-primary);
	color: var(--color-paper);
	cursor: pointer;
}

.admin-nav button:disabled {
	cursor: wait;
	opacity: 0.7;
}

.admin-main {
	max-width: 70rem;
	margin: 0 auto;
	padding: 2rem clamp(1rem, 5vw, 4rem);
}
</style>
