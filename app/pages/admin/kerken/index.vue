<template>
	<section class="church-list" aria-labelledby="church-heading">
		<div class="church-list__heading">
			<div>
				<h1 id="church-heading">Kerken beheren</h1>
				<p>Zoek, filter en beheer de catalogus.</p>
			</div>
			<NuxtLink class="button button--primary" to="/admin/kerken/nieuw">Nieuwe kerk</NuxtLink>
		</div>

		<form class="church-filters" role="search" @submit.prevent="load(1)">
			<label>
				Zoeken
				<input v-model="search" type="search" autocomplete="off" placeholder="Naam, plaats of tag">
			</label>
			<label>
				Plaats of land
				<input v-model="place" type="search" autocomplete="off" placeholder="Plaats of land">
			</label>
			<label>
				Status
				<select v-model="status">
					<option value="">Alle statussen</option>
					<option value="draft">Concept</option>
					<option value="available">Beschikbaar</option>
					<option value="archived">Gearchiveerd</option>
				</select>
			</label>
			<button class="button button--secondary" type="submit" :disabled="loading">Zoeken</button>
		</form>

		<p v-if="error" class="church-list__error" role="alert">{{ error }}</p>
		<p v-if="loading" role="status">Kerken laden…</p>
		<p v-else-if="!items.length">Geen kerken gevonden.</p>
		<div v-else class="church-cards">
			<article v-for="church in items" :key="church.id" class="church-card">
				<div class="church-card__image">
					<img
						v-if="imageKey(church) && !imageErrors.has(church.id)"
						:src="mediaUrl(imageKey(church))"
						:alt="church.photos.find((photo) => photo.id === church.primaryPhotoId)?.description || `Foto van ${church.name}`"
						loading="lazy"
						@error="imageErrors.add(church.id)"
					>
					<span v-else>{{ imageKey(church) ? "Foto niet beschikbaar" : "Geen toegeschreven foto" }}</span>
				</div>
				<div class="church-card__body">
					<div class="church-card__title">
						<h2>{{ church.name }}</h2>
						<span class="status" :class="`status--${church.status}`">{{ statusLabel(church.status) }}</span>
					</div>
					<p v-if="church.duplicateFlags?.length" class="church-card__duplicate" role="alert">
						Mogelijk duplicaat: {{ church.duplicateFlags.map((flag) => duplicateLabel(flag)).join(" · ") }}
					</p>
					<p v-if="church.duplicateScanStatus === 'unavailable'" class="church-card__duplicate" role="alert">
						Duplicaatcontrole niet beschikbaar; controleer handmatig.
					</p>
					<p>{{ church.place }}, {{ church.country }}</p>
					<p v-if="church.tags.length">Tags: {{ church.tags.join(", ") }}</p>
					<p class="church-card__usage">
						In gepubliceerde uitdagingen: {{ church.publishedChallengeCount }} ·
						Laatst opgenomen: {{ church.lastPublishedChallengeDate || "nog niet" }}
					</p>
					<NuxtLink :to="`/admin/kerken/${church.id}`">Bewerken: {{ church.name }}</NuxtLink>
				</div>
			</article>
		</div>

		<nav v-if="total > limit" class="church-pagination" aria-label="Paginering kerken">
			<button class="button button--secondary" :disabled="loading || page <= 1" @click="load(page - 1)">Vorige</button>
			<span>Pagina {{ page }} van {{ pageCount }}</span>
			<button class="button button--secondary" :disabled="loading || page >= pageCount" @click="load(page + 1)">Volgende</button>
		</nav>
	</section>
</template>

<script setup lang="ts">
interface ChurchPhoto {
	id: string;
	thumbnailKey: string;
	description: string;
}

interface AdminChurch {
	id: string;
	name: string;
	place: string;
	country: string;
	mediaKey: string;
	status: "draft" | "available" | "archived";
	tags: string[];
	photos: ChurchPhoto[];
	primaryPhotoId: string | null;
	legacy: boolean;
	publishedChallengeCount: number;
	lastPublishedChallengeDate: string | null;
	duplicateFlags: Array<{
		kind: "exact-osm" | "exact-wikidata" | "exact-rijksmonument" | "nearby" | "name";
		churchIds: string[];
		normalizedId?: string;
	}>;
	duplicateScanStatus: "available" | "unavailable";
}

interface ChurchListResponse {
	items: AdminChurch[];
	page: number;
	limit: number;
	total: number;
}

definePageMeta({ layout: "admin" });

const config = useRuntimeConfig();
const items = ref<AdminChurch[]>([]);
const search = ref("");
const place = ref("");
const status = ref("");
const page = ref(1);
const limit = 20;
const total = ref(0);
const loading = ref(false);
const error = ref("");
const imageErrors = ref(new Set<string>());
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / limit)));

function mediaUrl(key: string): string {
	const base = String(config.public.mediaBaseUrl || "/").replace(/\/+$/, "");
	return `${base}/${key}`;
}

function imageKey(church: AdminChurch): string {
	return church.photos.find((photo) => photo.id === church.primaryPhotoId)?.thumbnailKey ??
		(church.legacy ? church.mediaKey : "");
}

function statusLabel(value: AdminChurch["status"]): string {
	return { draft: "Concept", available: "Beschikbaar", archived: "Gearchiveerd" }[value];
}

function duplicateLabel(flag: AdminChurch["duplicateFlags"][number]): string {
	return {
		"exact-osm": `exacte OSM-identiteit ${flag.normalizedId || ""}`,
		"exact-wikidata": `exacte Wikidata-identiteit ${flag.normalizedId || ""}`,
		"exact-rijksmonument": `exact Rijksmonument-ID ${flag.normalizedId || ""}`,
		nearby: "nabije coördinaten",
		name: "dezelfde genormaliseerde naam",
	}[flag.kind];
}

async function load(nextPage = page.value) {
	loading.value = true;
	error.value = "";
	try {
		const result = await $fetch<ChurchListResponse>("/api/admin/churches", {
			query: {
				search: search.value,
				place: place.value,
				...(status.value ? { status: status.value } : {}),
				page: nextPage,
				limit,
			},
			cache: "no-store",
		});
		items.value = result.items;
		page.value = result.page;
		total.value = result.total;
		imageErrors.value = new Set();
	} catch {
		error.value = "De kerken konden niet worden geladen. Vernieuw de pagina of meld opnieuw aan.";
	} finally {
		loading.value = false;
	}
}

onMounted(() => void load(1));
</script>

<style scoped>
.church-list__heading,
.church-card__title,
.church-pagination {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
}

.church-list__heading {
	margin-bottom: 1.5rem;
}

.church-list h1 {
	margin: 0;
}

.church-filters {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
	align-items: end;
	gap: 1rem;
	margin-bottom: 1.5rem;
}

.church-filters label,
.church-card__body {
	display: grid;
	gap: 0.4rem;
}

.church-filters input,
.church-filters select {
	width: 100%;
	min-height: 2.75rem;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 0.5rem 0.75rem;
	background: white;
	color: inherit;
}

.church-cards {
	display: grid;
	gap: 1rem;
}

.church-card {
	display: grid;
	grid-template-columns: minmax(8rem, 12rem) 1fr;
	gap: 1rem;
	overflow: hidden;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	background: white;
}

.church-card__image {
	display: grid;
	min-height: 9rem;
	place-items: center;
	background: #ece9e3;
	color: #514d47;
}

.church-card__image img {
	width: 100%;
	height: 100%;
	min-height: 9rem;
	object-fit: cover;
}

.church-card__body {
	align-content: center;
	padding: 1rem 1rem 1rem 0;
}

.church-card__body h2,
.church-card__body p {
	margin: 0;
}

.church-card__title {
	justify-content: flex-start;
	flex-wrap: wrap;
}

.church-card__usage {
	color: #5e5a54;
	font-size: 0.9rem;
}

.church-card__duplicate {
	border-left: 3px solid #a06a00;
	padding-left: 0.5rem;
	color: #735100;
	font-weight: 700;
}

.church-card a {
	width: fit-content;
	color: var(--app-primary);
	font-weight: 700;
}

.status {
	border-radius: 999px;
	padding: 0.2rem 0.65rem;
	background: #ece9e3;
	font-size: 0.85rem;
	font-weight: 700;
}

.status--available {
	background: #e4efe6;
	color: #174e2d;
}

.status--archived {
	background: #f3e5e2;
	color: #742d21;
}

.church-pagination {
	justify-content: center;
	margin-top: 1.5rem;
}

.church-list__error {
	color: #9c2c20;
}

@media (max-width: 38rem) {
	.church-card {
		grid-template-columns: 1fr;
	}

	.church-card__image {
		min-height: 12rem;
	}

	.church-card__body {
		padding: 0 1rem 1rem;
	}

	.church-list__heading {
		align-items: flex-start;
		flex-direction: column;
	}
}
</style>
