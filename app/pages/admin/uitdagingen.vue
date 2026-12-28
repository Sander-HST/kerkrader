<template>
	<section class="challenge-admin" aria-labelledby="challenge-heading">
		<div class="challenge-admin__heading">
			<div>
				<h1 id="challenge-heading">Dagelijkse uitdagingen</h1>
				<p>Kies vijf beschikbare kerken en publiceer de vaste uitdaging voor een datum.</p>
			</div>
		</div>

		<p v-if="error" class="challenge-admin__message challenge-admin__message--error" role="alert">{{ error }}</p>
		<p v-if="notice" class="challenge-admin__message" role="status">{{ notice }}</p>

		<section class="challenge-planning" aria-labelledby="planning-heading">
			<h2 id="planning-heading">Uitdagingen plannen</h2>
			<p>Genereer één dag of maximaal 90 dagen. Bestaande concepten en publicaties blijven ongewijzigd.</p>
			<div class="challenge-planning__controls">
				<label>Van <input v-model="planningStart" type="date" :min="today" :disabled="planningBusy"></label>
				<label>Tot en met <input v-model="planningEnd" type="date" :min="today" :disabled="planningBusy"></label>
				<button class="button button--primary" type="button" :disabled="planningUnavailable || !planningStart || !planningEnd" @click="generateRange">
					{{ planningBusy ? "Bezig…" : "Concepten genereren" }}
				</button>
			</div>
			<p v-if="dirty">Sla eerst je wijzigingen op voordat je de planning gebruikt.</p>
			<div v-if="planningResults.length">
				<p>Controleer en bewerk elk concept via de datum voordat je publiceert. Selecteer daarna de gewenste concepten.</p>
				<ul class="challenge-planning__results">
					<li v-for="result in planningResults" :key="result.date">
						<label v-if="result.challengeStatus === 'draft' && result.version">
							<input v-model="result.selected" type="checkbox" :disabled="planningUnavailable" @change="publicationConfirmed = false">
							Selecteer {{ result.date }}
						</label>
						<button class="button button--secondary" type="button" :disabled="planningUnavailable" @click="openPlanningDate(result.date)">{{ result.date }} bekijken</button>
						<span>{{ planningResultLabel(result) }}</span>
					</li>
				</ul>
				<label v-if="selectedPlanningEntries.length">
					<input v-model="publicationConfirmed" type="checkbox" :disabled="planningUnavailable">
					Ik bevestig publicatie en vergrendeling van {{ selectedPlanningEntries.length }} geselecteerde uitdagingen.
				</label>
				<div>
					<button class="button button--primary" type="button" :disabled="planningUnavailable || !publicationConfirmed || !selectedPlanningEntries.length" @click="publishRange">
						Geselecteerde uitdagingen publiceren
					</button>
				</div>
			</div>
		</section>

		<section class="challenge-calendar" aria-labelledby="calendar-heading" :inert="planningBusy || dirty">
			<div class="challenge-calendar__navigation">
				<button class="button button--secondary" type="button" :disabled="loadingCalendar || saving" aria-label="Vorige maand" @click="changeMonth(-1)">←</button>
				<h2 id="calendar-heading">{{ monthLabel }}</h2>
				<button class="button button--secondary" type="button" :disabled="loadingCalendar || saving" aria-label="Volgende maand" @click="changeMonth(1)">→</button>
			</div>
			<p v-if="loadingCalendar" role="status">Kalender laden…</p>
			<div v-else class="challenge-calendar__grid" role="group" :aria-label="`Kalender ${monthLabel}`">
				<span v-for="weekday in weekdays" :key="weekday" class="challenge-calendar__weekday">{{ weekday }}</span>
				<span v-for="blank in firstWeekday" :key="`blank-${blank}`" aria-hidden="true" />
				<button
					v-for="day in calendarDays"
					:key="day.date"
					class="challenge-calendar__day"
					:class="{
						'is-selected': selectedDate === day.date,
						'is-past': day.past,
						[`is-${day.status}`]: true,
					}"
					type="button"
					:disabled="saving"
					:aria-label="`${day.date}, ${day.label}${selectedDate === day.date ? ', geselecteerd' : ''}`"
					:aria-pressed="selectedDate === day.date"
					@click="selectDate(day.date)"
				>
					<strong>{{ day.number }}</strong>
					<span>{{ day.label }}</span>
				</button>
			</div>
			<p class="challenge-calendar__legend">
				<span><i class="legend-dot legend-dot--missing" /> Geen uitdaging</span>
				<span><i class="legend-dot legend-dot--draft" /> Concept</span>
				<span><i class="legend-dot legend-dot--published" /> Gepubliceerd</span>
				<span>Verleden is alleen-lezen.</span>
			</p>
		</section>

		<section v-if="selectedDate" class="challenge-editor" aria-labelledby="editor-heading" :inert="planningBusy">
			<h2 id="editor-heading">Uitdaging voor {{ selectedDate }}</h2>
			<p v-if="loadingChallenge" role="status">Uitdaging laden…</p>
			<template v-else>
				<p v-if="selectedStatus === 'published'" class="challenge-admin__message">
					Gepubliceerd en vergrendeld. De vastgelegde uitdaging verandert niet mee met de catalogus.
				</p>
				<p v-else-if="isPast(selectedDate)" class="challenge-admin__message">
					Deze datum is voorbij; bestaande gegevens zijn alleen-lezen.
				</p>
				<p v-if="selectedSource">Herkomst: {{ selectedSource === "automatic" ? "automatisch" : "handmatig" }}.</p>
				<template v-if="canEdit">
					<label class="challenge-editor__search">
						Kerken zoeken
						<input v-model.trim="churchSearch" type="search" autocomplete="off" placeholder="Zoek op naam of plaats">
					</label>
					<p v-if="loadingChurches" role="status">Beschikbare kerken laden…</p>
					<div class="challenge-rounds">
						<fieldset v-for="(round, index) in rounds" :key="index" class="challenge-round">
							<legend>Ronde {{ index + 1 }}</legend>
							<label>
								Kerk
								<select
									:value="round.churchId ?? ''"
									:disabled="saving"
									@change="setChurch(index, ($event.target as HTMLSelectElement).value)"
								>
									<option value="">Kies een beschikbare kerk</option>
									<option v-for="church in churches" :key="church.id" :value="church.id">
										{{ church.name }} — {{ church.place }}, {{ church.country }}
									</option>
								</select>
							</label>
							<label v-if="churchFor(round.churchId)?.photos.length">
								Foto
								<select v-model="round.photoId" :disabled="saving" @change="markDirty">
									<option :value="null">Hoofdfoto</option>
									<option v-for="photo in churchFor(round.churchId)!.photos" :key="photo.id" :value="photo.id">
										{{ photo.description }}
									</option>
								</select>
							</label>
							<img
								v-if="selectedMediaKey(round)"
								class="challenge-round__image"
								:src="mediaUrl(selectedMediaKey(round)!)"
								:alt="`Geselecteerde foto voor ronde ${index + 1}`"
							>
							<div class="challenge-round__actions">
								<button class="button button--secondary" type="button" :disabled="index === 0 || saving" :aria-label="`Verplaats ronde ${index + 1} omhoog`" @click="moveRound(index, -1)">Omhoog</button>
								<button class="button button--secondary" type="button" :disabled="index === rounds.length - 1 || saving" :aria-label="`Verplaats ronde ${index + 1} omlaag`" @click="moveRound(index, 1)">Omlaag</button>
							</div>
						</fieldset>
					</div>
					<div class="challenge-editor__actions">
						<button class="button button--primary" type="button" :disabled="saving || !dirty" @click="saveDraft">
							{{ saving ? "Opslaan…" : "Concept opslaan" }}
						</button>
						<button v-if="dirty" class="button button--secondary" type="button" :disabled="saving" @click="selectDate(selectedDate)">
							Wijzigingen verwerpen
						</button>
						<button class="button button--secondary" type="button" :disabled="saving || dirty || version === null" @click="validateDraft">
							Controleer publicatie
						</button>
						<button class="button button--primary" type="button" :disabled="saving || dirty || version === null" @click="publish">
							Publiceren en vergrendelen
						</button>
						<button class="button button--secondary" type="button" :disabled="saving || dirty || version === null" @click="loadPreview">
							Voorbeeld bekijken
						</button>
					</div>
				</template>
				<button
					v-if="selectedStatus === 'published' && version !== null"
					class="button button--secondary"
					type="button"
					@click="loadPreview"
				>
					Voorbeeld bekijken
				</button>
				<section v-if="preview" class="challenge-preview" aria-labelledby="preview-heading">
					<h3 id="preview-heading">Voorbeeld · ronde {{ previewIndex + 1 }} van {{ preview.rounds.length }}</h3>
					<img :src="mediaUrl(preview.rounds[previewIndex]!.mediaKey)" :alt="`Kerkfoto, ronde ${previewIndex + 1}`">
					<p>{{ preview.rounds[previewIndex]!.clue }}</p>
					<template v-if="previewReveal">
						<h4>{{ preview.rounds[previewIndex]!.reveal.name }}</h4>
						<p>{{ preview.rounds[previewIndex]!.reveal.location }}</p>
						<p>{{ preview.rounds[previewIndex]!.reveal.historicalDescription }}</p>
						<p>Coördinaten: {{ preview.rounds[previewIndex]!.reveal.coordinates.lat }}, {{ preview.rounds[previewIndex]!.reveal.coordinates.lng }}</p>
					</template>
					<div class="challenge-preview__actions">
						<button class="button button--secondary" type="button" @click="previewReveal = !previewReveal">
							{{ previewReveal ? "Verberg antwoord" : "Toon antwoord" }}
						</button>
						<button v-if="previewIndex > 0" class="button button--secondary" type="button" @click="changePreviewRound(-1)">Vorige ronde</button>
						<button v-if="previewIndex < preview.rounds.length - 1" class="button button--secondary" type="button" @click="changePreviewRound(1)">Volgende ronde</button>
					</div>
				</section>
			</template>
		</section>
	</section>
</template>

<script setup lang="ts">
import { getAmsterdamDate } from "~/game/dailyDate";

interface ChallengeRound {
	churchId: string | null;
	photoId: string | null;
}

interface ChallengeRecord {
	id: string;
	status: "draft" | "published";
	version: number;
	rounds: ChallengeRound[];
	source?: "automatic" | "manual";
}

interface PlanningResult {
	date: string;
	status: "generated" | "skipped" | "published" | "error";
	challengeStatus?: "draft" | "published";
	version?: number;
	message?: string;
	selected: boolean;
}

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
	photos: ChurchPhoto[];
	primaryPhotoId: string | null;
	legacy: boolean;
}

interface PreviewRound {
	id: string;
	clue: string;
	mediaKey: string;
	reveal: {
		name: string;
		location: string;
		coordinates: { lat: number; lng: number };
		historicalDescription: string;
	};
}

definePageMeta({ layout: "admin" });

const config = useRuntimeConfig();
const route = useRoute();
const csrfToken = useState<string>("admin-csrf-token");
const weekdays = ["Ma", "Di", "Wo", "Do", "Vr", "Za", "Zo"];
const initialDate = useState<string>("challenge-calendar-initial-date", () => getAmsterdamDate());
const month = ref(initialDate.value.slice(0, 7));
const today = ref(initialDate.value);
const entries = ref<Record<string, "draft" | "published">>({});
const selectedDate = ref("");
const rounds = ref<ChallengeRound[]>([]);
const version = ref<number | null>(null);
const selectedStatus = ref<"draft" | "published" | null>(null);
const selectedSource = ref<"automatic" | "manual" | null>(null);
const planningStart = ref(initialDate.value);
const planningEnd = ref(initialDate.value);
const planningBusy = ref(false);
const planningResults = ref<PlanningResult[]>([]);
const publicationConfirmed = ref(false);
const churches = ref<AdminChurch[]>([]);
const churchSearch = ref("");
const loadingCalendar = ref(false);
const loadingChallenge = ref(false);
const loadingChurches = ref(false);
const saving = ref(false);
const dirty = ref(false);
const error = ref("");
const notice = ref("");
const preview = ref<{ rounds: PreviewRound[] } | null>(null);
const previewIndex = ref(0);
const previewReveal = ref(false);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let calendarRequest = 0;
let challengeRequest = 0;
let churchRequest = 0;
let previewRequest = 0;
let mounted = false;

function validQueryDate(value: unknown): value is string {
	if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false;
	const date = new Date(`${value}T00:00:00.000Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function utcCalendarDate(year: number, month: number, day: number): Date {
	const date = new Date(0);
	date.setUTCFullYear(year, month, day);
	date.setUTCHours(0, 0, 0, 0);
	return date;
}

const monthLabel = computed(() => {
	const [year, value] = month.value.split("-").map(Number);
	return new Intl.DateTimeFormat("nl-NL", { month: "long", year: "numeric", timeZone: "UTC" })
		.format(utcCalendarDate(year!, value! - 1, 1));
});
const firstWeekday = computed(() => {
	const [year, value] = month.value.split("-").map(Number);
	return (utcCalendarDate(year!, value! - 1, 1).getUTCDay() + 6) % 7;
});
const calendarDays = computed(() => {
	const [year, value] = month.value.split("-").map(Number);
	const count = utcCalendarDate(year!, value!, 0).getUTCDate();
	return Array.from({ length: count }, (_, index) => {
		const number = index + 1;
		const date = `${month.value}-${String(number).padStart(2, "0")}`;
		const status = entries.value[date] ?? "missing";
		const past = date < today.value;
		const labels = { missing: "Geen uitdaging", draft: "Concept", published: "Gepubliceerd" };
		return { date, number, status, past, label: `${past ? "Verleden · " : ""}${labels[status]}` };
	});
});
const canEdit = computed(() => Boolean(selectedDate.value && !isPast(selectedDate.value) && selectedStatus.value !== "published"));
const planningUnavailable = computed(() => planningBusy.value || dirty.value || saving.value || loadingCalendar.value || loadingChallenge.value);
const selectedPlanningEntries = computed(() => planningResults.value
	.filter((result) => result.selected && result.challengeStatus === "draft" && result.version)
	.map((result) => ({ date: result.date, version: result.version! })));

function planningResultLabel(result: PlanningResult): string {
	if (result.message) return result.message;
	if (result.status === "generated") return "Concept gegenereerd.";
	if (result.status === "published") return "Gepubliceerd en vergrendeld.";
	if (result.status === "skipped") return result.challengeStatus === "published"
		? "Overgeslagen: al gepubliceerd." : "Overgeslagen: bestaand concept behouden.";
	return "Niet gelukt.";
}

async function generateRange() {
	if (planningUnavailable.value) return;
	planningBusy.value = true;
	error.value = "";
	notice.value = "";
	publicationConfirmed.value = false;
	try {
		const response = await $fetch<{ results: Omit<PlanningResult, "selected">[] }>("/api/admin/challenges/generate", {
			method: "POST",
			headers: { "x-csrf-token": csrfToken.value },
			body: { startDate: planningStart.value, endDate: planningEnd.value },
		});
		planningResults.value = response.results.map((result) => ({ ...result, selected: false }));
		await loadCalendar(selectedDate.value);
	} catch (errorValue) {
		error.value = requestError(errorValue, "Genereren is niet gelukt.");
	} finally {
		planningBusy.value = false;
	}
}

async function openPlanningDate(date: string) {
	if (planningUnavailable.value) return;
	planningBusy.value = true;
	try {
		month.value = date.slice(0, 7);
		await loadCalendar(date);
	} finally {
		planningBusy.value = false;
	}
}

async function publishRange() {
	if (planningUnavailable.value || !publicationConfirmed.value || !selectedPlanningEntries.value.length) return;
	planningBusy.value = true;
	error.value = "";
	notice.value = "";
	const requested = selectedPlanningEntries.value;
	publicationConfirmed.value = false;
	try {
		const response = await $fetch<{ results: { date: string; status: "published" | "skipped" | "error"; message?: string }[] }>("/api/admin/challenges/bulk-publish", {
			method: "POST",
			headers: { "x-csrf-token": csrfToken.value },
			body: { confirmed: true, entries: requested },
		});
		for (const result of response.results) {
			const current = planningResults.value.find((item) => item.date === result.date);
			if (!current) continue;
			current.status = result.status;
			current.message = result.message;
			current.selected = false;
			if (result.status !== "error") current.challengeStatus = "published";
		}
		await loadCalendar(selectedDate.value);
	} catch (errorValue) {
		error.value = requestError(errorValue, "Publiceren is niet gelukt. Controleer de resultaten en probeer opnieuw.");
	} finally {
		planningBusy.value = false;
	}
}

function isPast(date: string): boolean {
	return date < today.value;
}

function mediaUrl(key: string): string {
	const base = String(config.public.mediaBaseUrl || "/").replace(/\/+$/, "");
	return `${base}/${key}`;
}

function churchFor(id: string | null): AdminChurch | undefined {
	return churches.value.find((church) => church.id === id);
}

function selectedMediaKey(round: ChallengeRound): string | null {
	const church = churchFor(round.churchId);
	if (!church) return null;
	return church.photos.find((photo) => photo.id === round.photoId)?.thumbnailKey ??
		church.photos.find((photo) => photo.id === church.primaryPhotoId)?.thumbnailKey ??
		(church.legacy ? church.mediaKey : null);
}

function requestError(errorValue: unknown, fallback: string): string {
	if (!errorValue || typeof errorValue !== "object") return fallback;
	const value = errorValue as { statusMessage?: string; data?: { statusMessage?: string } };
	return value.data?.statusMessage || value.statusMessage || fallback;
}

async function loadCalendar(select = "") {
	const request = ++calendarRequest;
	loadingCalendar.value = true;
	error.value = "";
	try {
		const result = await $fetch<{ today: string; entries: { date: string; status: "draft" | "published" }[] }>(
			"/api/admin/challenges",
			{ query: { month: month.value }, cache: "no-store" },
		);
		if (request !== calendarRequest) return;
		today.value = result.today;
		entries.value = Object.fromEntries(result.entries.map((entry) => [entry.date, entry.status]));
		if (select) await selectDate(select);
	} catch (errorValue) {
		if (request === calendarRequest) error.value = requestError(errorValue, "De kalender kon niet worden geladen. Meld opnieuw aan of vernieuw de pagina.");
	} finally {
		if (request === calendarRequest) loadingCalendar.value = false;
	}
}

async function loadChurches() {
	const request = ++churchRequest;
	loadingChurches.value = true;
	try {
		const result = await $fetch<{ items: AdminChurch[] }>("/api/admin/churches", {
			query: { status: "available", search: churchSearch.value, page: 1, limit: 100 },
			cache: "no-store",
		});
		const selectedIds = [...new Set(rounds.value.flatMap((round) => round.churchId ? [round.churchId] : []))];
		const missing = selectedIds.filter((id) => !result.items.some((church) => church.id === id));
		const selected = await Promise.all(missing.map(async (id) => {
			try {
				const response = await $fetch<AdminChurch>(`/api/admin/churches/${encodeURIComponent(id)}`, { cache: "no-store" });
				return response.status === "available" ? response : null;
			} catch {
				return null;
			}
		}));
		if (request !== churchRequest) return;
		churches.value = [...result.items, ...selected.filter((church): church is AdminChurch => church !== null)];
	} catch (errorValue) {
		if (request === churchRequest) error.value = requestError(errorValue, "Beschikbare kerken konden niet worden geladen.");
	} finally {
		if (request === churchRequest) loadingChurches.value = false;
	}
}

async function selectDate(date: string) {
	const request = ++challengeRequest;
	churchRequest++;
	loadingChurches.value = false;
	selectedDate.value = date;
	rounds.value = [];
	version.value = null;
	selectedStatus.value = null;
	selectedSource.value = null;
	preview.value = null;
	previewIndex.value = 0;
	previewReveal.value = false;
	dirty.value = false;
	notice.value = "";
	error.value = "";
	loadingChallenge.value = true;
	try {
		const result = await $fetch<{ challenge: ChallengeRecord | null }>(
			`/api/admin/challenges/${date}`,
			{ cache: "no-store" },
		);
		if (request !== challengeRequest) return;
		const challenge = result.challenge;
		rounds.value = challenge?.rounds.map((round) => ({ ...round })) ??
			Array.from({ length: 5 }, () => ({ churchId: null, photoId: null }));
		version.value = challenge?.version ?? null;
		selectedStatus.value = challenge?.status ?? null;
		selectedSource.value = challenge?.source ?? null;
		const planned = planningResults.value.find((item) => item.date === date);
		if (planned && challenge) {
			if (planned.version !== challenge.version || planned.challengeStatus !== challenge.status) {
				planned.selected = false;
				publicationConfirmed.value = false;
			}
			planned.version = challenge.version;
			planned.challengeStatus = challenge.status;
			if (challenge.status === "published") {
				planned.status = "published";
				planned.message = undefined;
			}
		}
		await loadChurches();
	} catch (errorValue) {
		if (request === challengeRequest) error.value = requestError(errorValue, "De uitdaging kon niet worden geladen.");
	} finally {
		if (request === challengeRequest) loadingChallenge.value = false;
	}
}

function setChurch(index: number, churchId: string) {
	rounds.value[index] = { churchId: churchId || null, photoId: null };
	markDirty();
}

function markDirty() {
	previewRequest++;
	preview.value = null;
	dirty.value = true;
}

function moveRound(index: number, delta: number) {
	const target = index + delta;
	if (target < 0 || target >= rounds.value.length) return;
	[rounds.value[index], rounds.value[target]] = [rounds.value[target]!, rounds.value[index]!];
	markDirty();
}

async function saveDraft() {
	if (!selectedDate.value || !canEdit.value) return;
	const date = selectedDate.value;
	const request = challengeRequest;
	previewRequest++;
	saving.value = true;
	error.value = "";
	notice.value = "";
	try {
		const result = await $fetch<{ challenge: ChallengeRecord }>(`/api/admin/challenges/${date}`, {
			method: "PUT",
			headers: { "x-csrf-token": csrfToken.value },
			body: { version: version.value, rounds: rounds.value },
		});
		if (month.value === date.slice(0, 7)) entries.value = { ...entries.value, [date]: "draft" };
		if (request !== challengeRequest) return;
		version.value = result.challenge.version;
		selectedStatus.value = result.challenge.status;
		const planned = planningResults.value.find((item) => item.date === selectedDate.value);
		if (planned) {
			planned.version = result.challenge.version;
			planned.challengeStatus = "draft";
			planned.message = undefined;
			planned.selected = false;
			publicationConfirmed.value = false;
		}
		dirty.value = false;
		preview.value = null;
		notice.value = "Het concept is opgeslagen.";
	} catch (errorValue) {
		if (request === challengeRequest) error.value = requestError(errorValue, "Het concept kon niet worden opgeslagen. Vernieuw de pagina bij een versieconflict.");
	} finally {
		saving.value = false;
	}
}

async function validateDraft() {
	if (!selectedDate.value || version.value === null) return;
	const date = selectedDate.value;
	const request = challengeRequest;
	saving.value = true;
	error.value = "";
	notice.value = "";
	try {
		await $fetch(`/api/admin/challenges/${date}/validate`, {
			method: "POST",
			headers: { "x-csrf-token": csrfToken.value },
			body: { version: version.value },
		});
		if (request !== challengeRequest) return;
		notice.value = "De uitdaging is geldig: vijf verschillende beschikbare kerken met bruikbare foto's.";
	} catch (errorValue) {
		if (request === challengeRequest) error.value = requestError(errorValue, "De uitdaging voldoet nog niet aan de publicatievoorwaarden.");
	} finally {
		saving.value = false;
	}
}

async function publish() {
	if (!selectedDate.value || version.value === null) return;
	const date = selectedDate.value;
	const request = challengeRequest;
	previewRequest++;
	saving.value = true;
	error.value = "";
	notice.value = "";
	try {
		const result = await $fetch<{ challenge: ChallengeRecord }>(`/api/admin/challenges/${date}/publish`, {
			method: "POST",
			headers: { "x-csrf-token": csrfToken.value },
			body: { version: version.value },
		});
		if (month.value === date.slice(0, 7)) entries.value = { ...entries.value, [date]: "published" };
		if (request !== challengeRequest) return;
		version.value = result.challenge.version;
		selectedStatus.value = "published";
		dirty.value = false;
<<<<<<< HEAD
		entries.value = { ...entries.value, [selectedDate.value]: "published" };
		const planned = planningResults.value.find((item) => item.date === selectedDate.value);
		if (planned) {
			planned.status = "published";
			planned.challengeStatus = "published";
			planned.message = undefined;
			planned.selected = false;
			publicationConfirmed.value = false;
		}
=======
>>>>>>> origin/main
		notice.value = "De uitdaging is gepubliceerd en vergrendeld.";
		preview.value = null;
	} catch (errorValue) {
		if (request === challengeRequest) error.value = requestError(errorValue, "Publiceren is niet gelukt. Controleer de vijf rondes en probeer opnieuw.");
	} finally {
		saving.value = false;
	}
}

async function loadPreview() {
	if (!selectedDate.value || version.value === null) return;
	const date = selectedDate.value;
	const request = challengeRequest;
	const previewId = ++previewRequest;
	error.value = "";
	try {
		const result = await $fetch<{ rounds: PreviewRound[] }>(
			`/api/admin/challenges/${date}/preview`,
			{ cache: "no-store" },
		);
		if (request !== challengeRequest || previewId !== previewRequest) return;
		preview.value = result;
		previewIndex.value = 0;
		previewReveal.value = false;
	} catch (errorValue) {
		if (request === challengeRequest && previewId === previewRequest) error.value = requestError(errorValue, "Het voorbeeld kan niet worden geopend. Sla eerst een volledig concept op.");
	}
}

function changePreviewRound(delta: number) {
	if (!preview.value) return;
	previewIndex.value += delta;
	previewReveal.value = false;
}

async function changeMonth(delta: number) {
	const [year, value] = month.value.split("-").map(Number);
	const date = utcCalendarDate(year!, value! - 1 + delta, 1);
	if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return;
	month.value = `${String(date.getUTCFullYear()).padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
	challengeRequest++;
	churchRequest++;
	loadingChurches.value = false;
	loadingChallenge.value = false;
	selectedDate.value = "";
	entries.value = {};
	await loadCalendar();
}

watch(churchSearch, () => {
	if (searchTimer) clearTimeout(searchTimer);
	searchTimer = setTimeout(() => void loadChurches(), 250);
});

function loadQueryDate() {
	const date = validQueryDate(route.query.date) ? route.query.date : getAmsterdamDate();
	challengeRequest++;
	churchRequest++;
	loadingChurches.value = false;
	loadingChallenge.value = false;
	selectedDate.value = "";
	entries.value = {};
	month.value = date.slice(0, 7);
	void loadCalendar(date);
}

onMounted(() => {
	mounted = true;
	today.value = getAmsterdamDate();
	loadQueryDate();
});
watch(() => route.query.date, () => {
	if (mounted) loadQueryDate();
});
onBeforeUnmount(() => {
	mounted = false;
	if (searchTimer) clearTimeout(searchTimer);
});
</script>

<style scoped>
.challenge-admin {
	display: grid;
	gap: 1.5rem;
}

.challenge-admin h1,
.challenge-admin h2,
.challenge-admin h3,
.challenge-admin h4 {
	margin-top: 0;
}

.challenge-admin__heading,
.challenge-calendar__navigation,
.challenge-planning__controls,
.challenge-editor__actions,
.challenge-round__actions,
.challenge-preview__actions {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	justify-content: space-between;
	gap: 0.75rem;
}

.challenge-planning__results {
	display: grid;
	gap: 0.75rem;
	padding-left: 1.5rem;
}

.challenge-planning__results li {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 0.75rem;
}

.challenge-calendar,
.challenge-planning,
.challenge-editor,
.challenge-preview {
	border: 1px solid var(--color-border);
	border-radius: var(--radius-panel);
	padding: clamp(1rem, 3vw, 1.5rem);
	background: white;
}

.challenge-calendar__navigation {
	justify-content: center;
	margin-bottom: 1rem;
}

.challenge-calendar__navigation h2 {
	min-width: 13rem;
	margin: 0;
	text-align: center;
	text-transform: capitalize;
}

.challenge-calendar__grid {
	display: grid;
	grid-template-columns: repeat(7, minmax(0, 1fr));
	gap: 0.35rem;
}

.challenge-calendar__weekday {
	padding: 0.4rem 0.1rem;
	color: var(--color-muted);
	font-size: 0.8rem;
	font-weight: 700;
	text-align: center;
}

.challenge-calendar__day {
	display: grid;
	min-height: 4.5rem;
	align-content: start;
	gap: 0.25rem;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 0.45rem;
	background: white;
	color: inherit;
	text-align: left;
	cursor: pointer;
}

.challenge-calendar__day span {
	font-size: 0.68rem;
	line-height: 1.2;
}

.challenge-calendar__day.is-missing {
	border-top: 3px solid #c9c4ba;
}

.challenge-calendar__day.is-draft {
	border-top: 3px solid #c18433;
}

.challenge-calendar__day.is-published {
	border-top: 3px solid #416b52;
}

.challenge-calendar__day.is-past {
	background: #f0efec;
	color: #666;
}

.challenge-calendar__day.is-selected {
	outline: 3px solid var(--color-brick);
	outline-offset: 1px;
}

.challenge-calendar__day:focus-visible,
.challenge-calendar__navigation button:focus-visible,
.challenge-editor button:focus-visible,
.challenge-editor select:focus-visible,
.challenge-editor input:focus-visible {
	outline: 3px solid var(--color-brick);
	outline-offset: 2px;
}

.challenge-calendar__legend {
	display: flex;
	flex-wrap: wrap;
	gap: 0.8rem 1.2rem;
	color: var(--color-muted);
	font-size: 0.82rem;
}

.challenge-calendar__legend span {
	display: inline-flex;
	align-items: center;
	gap: 0.35rem;
}

.legend-dot {
	width: 0.65rem;
	height: 0.65rem;
	border-radius: 50%;
	background: #c9c4ba;
}

.legend-dot--draft {
	background: #c18433;
}

.legend-dot--published {
	background: #416b52;
}

.challenge-editor__search,
.challenge-round label {
	display: grid;
	gap: 0.35rem;
}

.challenge-editor input,
.challenge-editor select {
	width: 100%;
	min-height: 2.75rem;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 0.5rem 0.7rem;
	background: white;
	color: inherit;
}

.challenge-rounds {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
	gap: 1rem;
	margin: 1rem 0;
}

.challenge-round {
	display: grid;
	align-content: start;
	gap: 0.8rem;
	min-width: 0;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 0.85rem;
}

.challenge-round__image,
.challenge-preview img {
	width: 100%;
	max-height: 16rem;
	border-radius: var(--radius-default);
	object-fit: cover;
}

.challenge-editor__actions {
	justify-content: flex-start;
	margin-top: 1rem;
}

.challenge-preview {
	margin-top: 1.5rem;
}

.challenge-preview__actions {
	justify-content: flex-start;
}

.challenge-admin__message {
	border-left: 3px solid var(--color-brick);
	padding: 0.7rem 0.9rem;
	background: rgb(163 93 67 / 8%);
}

.challenge-admin__message--error {
	color: #8b241a;
}

@media (max-width: 560px) {
	.challenge-calendar__grid {
		gap: 0.2rem;
	}

	.challenge-calendar__day {
		min-height: 3.75rem;
		padding: 0.3rem;
	}

	.challenge-calendar__day span {
		font-size: 0.6rem;
	}
}
</style>
