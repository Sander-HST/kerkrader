<template>
	<section class="dashboard" aria-labelledby="admin-heading">
		<header class="dashboard__heading">
			<div>
				<h1 id="admin-heading">Beheerportaal</h1>
				<p>Overzicht van de catalogus en de planning van dagelijkse uitdagingen.</p>
			</div>
			<button class="button button--secondary" type="button" :disabled="loading" @click="loadDashboard">
				{{ loading ? "Vernieuwen…" : "Overzicht vernieuwen" }}
			</button>
		</header>

		<nav class="dashboard__navigation" aria-label="Beheer">
			<NuxtLink to="/admin/uitdagingen">Uitdagingen plannen</NuxtLink>
			<NuxtLink to="/admin/kerken">Kerken beheren</NuxtLink>
			<NuxtLink to="/admin/integraties">Integraties beheren</NuxtLink>
		</nav>

		<p v-if="loading" role="status">Overzicht laden…</p>
		<div v-else-if="error" class="dashboard__warning" role="alert">
			<p>{{ error }}</p>
			<button class="button button--secondary" type="button" @click="loadDashboard">Opnieuw proberen</button>
		</div>
		<template v-else-if="dashboard">
			<section class="dashboard__panel" aria-labelledby="today-heading">
				<h2 id="today-heading">Vandaag · {{ formatDate(dashboard.today) }} (Amsterdam)</h2>
				<p v-if="todayDay">Status: <strong>{{ statusLabel(todayDay.status) }}</strong><template v-if="todayDay.source === 'generated'"> · Gegenereerd</template></p>
				<p v-else>Status: onbekend</p>
				<p v-if="todayDay && todayDay.status !== 'published'" class="dashboard__warning">
					De uitdaging van vandaag is niet gepubliceerd.
					<NuxtLink :to="challengeLink(dashboard.today)">Bekijk vandaag</NuxtLink>
				</p>
				<p v-else-if="!todayDay" class="dashboard__warning">De status van vandaag ontbreekt in het overzicht. <NuxtLink :to="challengeLink(dashboard.today)">Bekijk vandaag</NuxtLink></p>
				<p>Aaneengesloten gepubliceerd vanaf vandaag: <strong>{{ dashboard.consecutivePublishedDays }} dagen</strong> (inclusief vandaag).</p>
			</section>

			<section class="dashboard__panel" aria-labelledby="catalog-heading">
				<h2 id="catalog-heading">Kerkencatalogus</h2>
				<dl class="dashboard__counts">
					<div><dt>Totaal</dt><dd>{{ dashboard.catalog.total }}</dd></div>
					<div><dt>Beschikbaar</dt><dd>{{ dashboard.catalog.available }}</dd></div>
					<div><dt>Geschikt voor publicatie</dt><dd>{{ dashboard.catalog.eligible }}</dd></div>
					<div><dt>Concept</dt><dd>{{ dashboard.catalog.draft }}</dd></div>
					<div><dt>Gearchiveerd</dt><dd>{{ dashboard.catalog.archived }}</dd></div>
				</dl>
				<p v-if="dashboard.catalog.eligible < 5" class="dashboard__warning">
					Minder dan vijf kerken zijn geschikt voor publicatie. <NuxtLink to="/admin/kerken">Beheer de kerken</NuxtLink>
				</p>
				<NuxtLink to="/admin/kerken">Bekijk de kerkencatalogus</NuxtLink>
			</section>

			<section class="dashboard__panel" aria-labelledby="coverage-heading">
				<h2 id="coverage-heading">Planning en dekking</h2>
				<p v-if="futureGaps.length" class="dashboard__warning">
					Let op: {{ futureGaps.length }} toekomstige {{ futureGaps.length === 1 ? "datum is" : "datums zijn" }} nog niet gepubliceerd. Bekijk de betreffende datums hieronder.
				</p>
				<p v-else>Alle toekomstige datums in dit overzicht zijn gepubliceerd.</p>
				<section v-for="period in periods" :key="period.count" :aria-labelledby="`period-${period.count}`">
					<h3 :id="`period-${period.count}`">Komende {{ period.count }} dagen (inclusief vandaag)</h3>
					<ul class="dashboard__days">
						<li v-for="day in period.days" :key="day.date">
							<NuxtLink :to="challengeLink(day.date)">
								<time :datetime="day.date">{{ formatDate(day.date) }}</time>
								<span>{{ statusLabel(day.status) }}<template v-if="day.source === 'generated'"> · Gegenereerd</template></span>
							</NuxtLink>
						</li>
					</ul>
				</section>
			</section>
		</template>
	</section>
</template>

<script setup lang="ts">
import type { AdminDashboard, DashboardDay } from "~/types/admin-dashboard";

definePageMeta({ layout: "admin" });

const dashboard = ref<AdminDashboard | null>(null);
const loading = ref(true);
const error = ref("");
const days = computed(() => [...(dashboard.value?.days ?? [])].sort((a, b) => a.date.localeCompare(b.date)));
const todayDay = computed(() => days.value.find((day) => day.date === dashboard.value?.today));
const futureGaps = computed(() => days.value.filter((day) => dashboard.value && day.date > dashboard.value.today && day.status !== "published"));
const periods = computed(() => [7, 30].map((count) => ({ count, days: days.value.slice(0, count) })));

function formatDate(date: string): string {
	return new Intl.DateTimeFormat("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
		.format(new Date(`${date}T00:00:00Z`));
}

function statusLabel(status: DashboardDay["status"]): string {
	return { missing: "Geen uitdaging", draft: "Concept", published: "Gepubliceerd" }[status];
}

function challengeLink(date: string) {
	return { path: "/admin/uitdagingen", query: { date } };
}

async function loadDashboard() {
	loading.value = true;
	error.value = "";
	try {
		dashboard.value = await $fetch<AdminDashboard>("/api/admin/dashboard", { cache: "no-store" });
	} catch {
		dashboard.value = null;
		error.value = "Het overzicht kon niet worden geladen. Probeer opnieuw of meld opnieuw aan.";
	} finally {
		loading.value = false;
	}
}

onMounted(() => void loadDashboard());
</script>

<style scoped>
.dashboard {
	display: grid;
	gap: 1.5rem;
}

.dashboard h1,
.dashboard h2,
.dashboard h3 {
	margin-top: 0;
}

.dashboard__heading,
.dashboard__navigation {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
}

.dashboard__navigation {
	justify-content: flex-start;
}

.dashboard a {
	color: var(--app-primary);
	font-weight: 700;
}

.dashboard__panel {
	border: 1px solid var(--color-border);
	border-radius: var(--radius-panel);
	padding: clamp(1rem, 3vw, 1.5rem);
	background: white;
}

.dashboard__warning {
	border-left: 4px solid var(--app-primary);
	padding: 0.75rem;
	background: var(--app-background);
}

.dashboard__counts {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
	gap: 1rem;
}

.dashboard__counts dd {
	margin: 0;
	font-size: 1.5rem;
	font-weight: 700;
}

.dashboard__days {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
	gap: 0.5rem;
	padding: 0;
	list-style: none;
}

.dashboard__days a {
	display: grid;
	gap: 0.25rem;
	height: 100%;
	padding: 0.75rem;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
}

.dashboard__days span {
	font-weight: 400;
}
</style>
