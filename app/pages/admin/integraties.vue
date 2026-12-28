<template>
	<section class="integrations" aria-labelledby="integrations-heading">
		<header class="integrations__heading">
			<div>
				<h1 id="integrations-heading">Onderzoeksintegraties</h1>
				<p>Beheer toegangs-tokens voor lokale onderzoek- en mediaclients.</p>
			</div>
		</header>

		<section class="integrations__setup" aria-label="Lokale MCP-configuratie">
			<p>
				Vink voor lokale MCP-verificatie minimaal <strong>Kerken lezen</strong> aan.
				Bewaar het getoonde token en voer daarna vanuit de repositoryroot
				<code>npm run mcp:setup</code> uit.
			</p>
		</section>

		<section class="integrations__panel" aria-labelledby="issue-heading">
			<h2 id="issue-heading">Nieuw token aanmaken</h2>
			<form class="integrations__form" @submit.prevent="issueToken">
				<label>
					Naam
					<input v-model="name" type="text" required maxlength="80" autocomplete="off" placeholder="Bijvoorbeeld Lokale onderzoek-MCP">
				</label>

				<fieldset>
					<legend>Rechten</legend>
					<label v-for="scope in scopeOptions" :key="scope.value" class="integrations__scope">
						<input v-model="scopes" type="checkbox" :value="scope.value">
						<span>
							<strong>{{ scope.label }}</strong>
							<small>{{ scope.description }}</small>
						</span>
					</label>
				</fieldset>

				<label>
					Geldigheid
					<select v-model.number="expiresInDays">
						<option :value="7">7 dagen</option>
						<option :value="30">30 dagen</option>
						<option :value="90">90 dagen</option>
					</select>
				</label>

				<button class="button button--primary" type="submit" :disabled="issuing || !name.trim() || !scopes.length">
					{{ issuing ? "Token aanmaken…" : "Token aanmaken" }}
				</button>
			</form>

			<p v-if="issueError" class="integrations__error" role="alert">{{ issueError }}</p>
			<div v-if="issuedToken" class="integrations__issued" role="status" aria-live="polite">
				<h3>Token aangemaakt</h3>
				<p><strong>Bewaar dit token nu.</strong> Het wordt daarna niet meer getoond.</p>
				<p class="integrations__secret-warning">
					Sla het veilig op in een wachtwoordkluis of geheimbeheerprogramma.
					Deel het niet via issues, chat, shellgeschiedenis of logboeken.
				</p>
				<label for="issued-token">Geheime waarde</label>
				<div class="integrations__secret">
					<input id="issued-token" :value="issuedToken.token" readonly @focus="($event.target as HTMLInputElement).select()">
					<button class="button button--secondary" type="button" @click="copyIssuedToken">
						{{ copied ? "Gekopieerd" : "Kopiëren" }}
					</button>
				</div>
				<p v-if="copyError" role="alert">{{ copyError }}</p>
			</div>
		</section>

		<section class="integrations__panel" aria-labelledby="tokens-heading">
			<h2 id="tokens-heading">Aangemaakte tokens</h2>
			<p v-if="listError" class="integrations__error" role="alert">{{ listError }}</p>
			<p v-if="loading" role="status">Tokens laden…</p>
			<p v-else-if="!items.length">Er zijn nog geen onderzoekstokens aangemaakt.</p>

			<div v-else class="integrations__tokens">
				<article v-for="item in items" :key="item.id" class="integrations__token">
					<div class="integrations__token-heading">
						<div>
							<h3>{{ item.name }}</h3>
							<p><code>{{ item.id }}</code></p>
						</div>
						<span class="integrations__status" :class="`integrations__status--${tokenStatus(item)}`">
							{{ tokenStatusLabel(item) }}
						</span>
					</div>
					<p>Rechten: {{ item.scopes.map(scopeLabel).join(", ") }}</p>
					<p>Aangemaakt: {{ formatDate(item.createdAt) }}</p>
					<p>Verloopt: {{ formatExpiry(item.expiresAt) }}</p>
					<button
						v-if="tokenStatus(item) === 'active'"
						class="button button--secondary"
						type="button"
						:disabled="revokingId === item.id"
						@click="revokeToken(item)"
					>
						{{ revokingId === item.id ? "Intrekken…" : "Intrekken" }}
					</button>
				</article>
			</div>

			<button
				v-if="nextCursor"
				class="button button--secondary"
				type="button"
				:disabled="loading"
				@click="loadTokens(nextCursor)"
			>
				Meer laden
			</button>
		</section>
	</section>
</template>

<script setup lang="ts">
type ResearchScope =
	| "churches:read"
	| "churches:create-draft"
	| "churches:update-draft"
	| "research:write"
	| "media:import";

interface ResearchToken {
	id: string;
	name: string;
	scopes: ResearchScope[];
	createdAt: string | null;
	expiresAt: string | null;
	revokedAt: string | null;
}

interface ResearchTokenList {
	items: ResearchToken[];
	nextCursor: string | null;
}

interface IssuedResearchToken {
	id: string;
	token: string;
	name: string;
	scopes: ResearchScope[];
	expiresAt: string;
	notice: string;
}

definePageMeta({ layout: "admin" });

const csrfToken = useState("admin-csrf-token", () => "");
const scopeOptions: Array<{ value: ResearchScope; label: string; description: string }> = [
	{ value: "churches:read", label: "Kerken lezen", description: "Catalogus zoeken en details lezen." },
	{ value: "churches:create-draft", label: "Concepten aanmaken", description: "Nieuwe kerken als concept toevoegen." },
	{ value: "churches:update-draft", label: "Concepten wijzigen", description: "Bestaande concepten bijwerken." },
	{ value: "research:write", label: "Onderzoek opslaan", description: "Gecontroleerd onderzoek aan kerken toevoegen." },
	{ value: "media:import", label: "Media importeren", description: "Goedgekeurde media als concept importeren." },
];

const name = ref("");
const scopes = ref<ResearchScope[]>([]);
const expiresInDays = ref(30);
const items = ref<ResearchToken[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(true);
const issuing = ref(false);
const revokingId = ref("");
const listError = ref("");
const issueError = ref("");
const issuedToken = ref<IssuedResearchToken | null>(null);
const copied = ref(false);
const copyError = ref("");

function scopeLabel(scope: ResearchScope): string {
	return scopeOptions.find((option) => option.value === scope)?.label ?? scope;
}

function expiryTime(value: string | null): number {
	if (!value) return 0;
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : 0;
}

function tokenStatus(item: ResearchToken): "active" | "expired" | "revoked" | "unknown" {
	if (item.revokedAt) return "revoked";
	if (!item.expiresAt) return "unknown";
	if (expiryTime(item.expiresAt) <= Date.now()) return "expired";
	return "active";
}

function tokenStatusLabel(item: ResearchToken): string {
	return { active: "Actief", expired: "Verlopen", revoked: "Ingetrokken", unknown: "Status onbekend" }[tokenStatus(item)];
}

function formatDate(value: string | null): string {
	if (!value) return "Onbekend";
	const date = new Date(value);
	if (!Number.isFinite(date.getTime())) return "Onbekend";
	return new Intl.DateTimeFormat("nl-NL", {
		dateStyle: "medium",
		timeStyle: "short",
		timeZone: "Europe/Amsterdam",
	}).format(date);
}

function formatExpiry(value: string | null): string {
	if (!value) return "Onbekend";
	const time = expiryTime(value);
	if (!time) return "Onbekend";
	return new Intl.DateTimeFormat("nl-NL", {
		dateStyle: "medium",
		timeStyle: "short",
		timeZone: "Europe/Amsterdam",
	}).format(new Date(time));
}

function requestError(errorValue: unknown, fallback: string): string {
	void errorValue;
	return fallback;
}

async function loadTokens(cursor?: string) {
	loading.value = true;
	listError.value = "";
	try {
		const response = await $fetch<ResearchTokenList>("/api/admin/integrations/research/tokens", {
			query: cursor ? { cursor } : {},
			cache: "no-store",
		});
		items.value = cursor ? [...items.value, ...response.items] : response.items;
		nextCursor.value = response.nextCursor;
	} catch (errorValue) {
		listError.value = requestError(errorValue, "De tokens konden niet worden geladen.");
	} finally {
		loading.value = false;
	}
}

async function issueToken() {
	if (issuing.value || !name.value.trim() || !scopes.value.length) return;
	issuing.value = true;
	issueError.value = "";
	copyError.value = "";
	copied.value = false;
	issuedToken.value = null;
	try {
		const response = await $fetch<IssuedResearchToken>("/api/admin/integrations/research/tokens", {
			method: "POST",
			headers: { "x-csrf-token": csrfToken.value },
			body: {
				name: name.value.trim(),
				scopes: [...scopes.value],
				expiresInDays: expiresInDays.value,
			},
		});
		issuedToken.value = response;
		name.value = "";
		await loadTokens();
	} catch (errorValue) {
		issueError.value = requestError(errorValue, "Het token kon niet worden aangemaakt.");
	} finally {
		issuing.value = false;
	}
}

async function copyIssuedToken() {
	copyError.value = "";
	if (!issuedToken.value) return;
	try {
		if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
		await navigator.clipboard.writeText(issuedToken.value.token);
		copied.value = true;
	} catch {
		copyError.value = "Kopiëren is niet gelukt. Selecteer en kopieer de waarde handmatig.";
	}
}

async function revokeToken(item: ResearchToken) {
	if (!window.confirm(`Token "${item.name}" intrekken? Bestaande toegang met dit token stopt onmiddellijk.`)) return;
	revokingId.value = item.id;
	listError.value = "";
	try {
		await $fetch(`/api/admin/integrations/research/tokens/${encodeURIComponent(item.id)}`, {
			method: "DELETE",
			headers: { "x-csrf-token": csrfToken.value },
		});
		const current = items.value.find((token) => token.id === item.id);
		if (current) current.revokedAt = new Date().toISOString();
	} catch (errorValue) {
		listError.value = requestError(errorValue, "Het token kon niet worden ingetrokken.");
	} finally {
		revokingId.value = "";
	}
}

onMounted(() => void loadTokens());
</script>

<style scoped>
.integrations {
	display: grid;
	gap: 1.5rem;
}

.integrations h1,
.integrations h2,
.integrations h3,
.integrations p {
	margin-top: 0;
}

.integrations__heading {
	display: flex;
	align-items: center;
	justify-content: space-between;
}

.integrations__setup {
	border-left: 4px solid var(--app-primary);
	padding: 0.75rem 1rem;
	background: white;
}

.integrations__setup p {
	margin: 0;
}

.integrations__panel {
	border: 1px solid var(--color-border);
	border-radius: var(--radius-panel);
	padding: clamp(1rem, 3vw, 1.5rem);
	background: white;
}

.integrations__form {
	display: grid;
	max-width: 42rem;
	gap: 1rem;
}

.integrations__form label,
.integrations__scope {
	display: grid;
	gap: 0.35rem;
}

.integrations__form input[type="text"],
.integrations__form select,
.integrations__secret input {
	width: 100%;
	box-sizing: border-box;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 0.7rem 0.8rem;
	background: white;
}

.integrations__form fieldset {
	display: grid;
	gap: 0.65rem;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 1rem;
}

.integrations__scope {
	grid-template-columns: auto 1fr;
	align-items: start;
	gap: 0.65rem;
}

.integrations__scope strong,
.integrations__scope small {
	display: block;
}

.integrations__scope small {
	margin-top: 0.15rem;
	color: #575e59;
}

.integrations__error {
	border-left: 4px solid var(--app-accent);
	padding: 0.75rem;
	background: var(--app-background);
}

.integrations__issued {
	margin-top: 1.25rem;
	border: 1px solid var(--app-primary);
	border-radius: var(--radius-default);
	padding: 1rem;
	background: var(--app-background);
}

.integrations__secret-warning {
	border-left: 3px solid var(--app-accent);
	padding-left: 0.75rem;
	font-weight: 700;
}

.integrations__secret {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	gap: 0.5rem;
	margin-bottom: 0.75rem;
}

.integrations__tokens {
	display: grid;
	gap: 0.75rem;
	margin-bottom: 1rem;
}

.integrations__token {
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 1rem;
}

.integrations__token-heading {
	display: flex;
	align-items: start;
	justify-content: space-between;
	gap: 1rem;
}

.integrations__token code {
	overflow-wrap: anywhere;
}

.integrations__status {
	flex: none;
	border-radius: 999px;
	padding: 0.25rem 0.55rem;
	background: #e8ede8;
	font-size: 0.85rem;
	font-weight: 700;
}

.integrations__status--revoked,
.integrations__status--expired,
.integrations__status--unknown {
	background: #ece8e3;
}

@media (max-width: 36rem) {
	.integrations__secret,
	.integrations__token-heading {
		grid-template-columns: 1fr;
		flex-direction: column;
	}
}
</style>
