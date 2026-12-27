<template>
	<section class="church-editor" aria-labelledby="editor-heading">
		<NuxtLink to="/admin/kerken">← Terug naar kerken</NuxtLink>
		<h1 id="editor-heading">{{ isNew ? "Nieuwe kerk" : "Kerk bewerken" }}</h1>
		<p v-if="loading" role="status">Kerkgegevens laden…</p>
		<form v-else class="editor-form" @submit.prevent="save">
			<p v-if="error" class="editor-error" role="alert">{{ error }}</p>
			<div class="editor-grid">
				<label>
					Naam
					<input v-model.trim="form.name" required maxlength="160">
				</label>
				<label>
					Plaats
					<input v-model.trim="form.place" required maxlength="120">
				</label>
				<label>
					Land
					<input v-model.trim="form.country" required maxlength="120">
				</label>
				<label>
					Adres (optioneel)
					<input v-model.trim="form.address" maxlength="200">
				</label>
				<label>
					Moeilijkheid (optioneel)
					<select v-model.number="form.difficulty">
						<option :value="null">Niet ingesteld</option>
						<option v-for="level in 5" :key="level" :value="level">{{ level }} / 5</option>
					</select>
				</label>
				<label>
					Tags (gescheiden door komma's)
					<input v-model="tagsInput" maxlength="820" placeholder="romaans, katholiek">
				</label>
				<label class="editor-form__wide">
					Clue
					<textarea v-model.trim="form.clue" required maxlength="600" rows="3" />
				</label>
				<label class="editor-form__wide">
					Historische beschrijving
					<textarea v-model.trim="form.historicalDescription" required maxlength="3000" rows="5" />
				</label>
				<label>
					Status
					<select v-model="form.status">
						<option value="draft">Concept</option>
						<option value="available">Beschikbaar</option>
						<option value="archived">Gearchiveerd</option>
					</select>
				</label>
			</div>

			<fieldset class="coordinate-fieldset">
				<legend>Locatie op de kaart</legend>
				<p>Klik op de kaart of voer de coördinaten handmatig in.</p>
				<div class="editor-coordinates">
					<label>
						Breedtegraad
						<input v-model.number="form.coordinates.lat" type="number" step="any" min="-90" max="90" required>
					</label>
					<label>
						Lengtegraad
						<input v-model.number="form.coordinates.lng" type="number" step="any" min="-180" max="180" required>
					</label>
				</div>
				<div class="editor-map">
					<ClientOnly>
						<LMap
							:center="[form.coordinates.lat, form.coordinates.lng]"
							:zoom="7"
							:min-zoom="3"
							:max-zoom="19"
							:options="{ scrollWheelZoom: true, zoomControl: true, zoomAnimation: false }"
							@click="selectCoordinates"
						>
							<LTileLayer
								:url="tileUrl"
								:attribution="attribution"
								layer-type="base"
								name="Esri World Imagery"
							/>
							<LMarker :lat-lng="[form.coordinates.lat, form.coordinates.lng]" />
						</LMap>
						<template #fallback>
							<p role="status">Kaart laden… Je kunt de coördinaten hierboven ook handmatig invoeren.</p>
						</template>
					</ClientOnly>
				</div>
			</fieldset>

			<section class="photo-placeholder" aria-labelledby="photo-heading">
				<h2 id="photo-heading">Foto's</h2>
				<p>Je kunt deze conceptgegevens opslaan. Een kerk kan pas nieuw beschikbaar worden gemaakt nadat een geldige, toegeschreven foto is toegevoegd.</p>
				<p v-if="!isNew && form.legacy">Dit is een bestaand seed-record; de bestaande spelafbeelding blijft behouden.</p>
			</section>

			<div class="editor-actions">
				<button class="button button--primary" type="submit" :disabled="saving">
					{{ saving ? "Opslaan…" : "Opslaan" }}
				</button>
				<button
					v-if="!isNew && form.status !== 'archived'"
					class="button button--secondary"
					type="button"
					:disabled="saving"
					@click="archive"
				>
					Archiveren
				</button>
			</div>
		</form>
	</section>
</template>

<script setup lang="ts">
type ChurchStatus = "draft" | "available" | "archived";

interface ChurchForm {
	id: string;
	name: string;
	place: string;
	country: string;
	address: string;
	coordinates: { lat: number; lng: number };
	clue: string;
	historicalDescription: string;
	difficulty: number | null;
	tags: string[];
	status: ChurchStatus;
	version: number;
	legacy: boolean;
}

const route = useRoute();
const router = useRouter();
const isNew = computed(() => route.params.id === "nieuw");
const csrfToken = useState<string>("admin-csrf-token");
const loading = ref(!isNew.value);
const saving = ref(false);
const error = ref("");
const tagsInput = ref("");
const form = reactive<ChurchForm>({
	id: "",
	name: "",
	place: "",
	country: "Nederland",
	address: "",
	coordinates: { lat: 52.1326, lng: 5.2913 },
	clue: "",
	historicalDescription: "",
	difficulty: null,
	tags: [],
	status: "draft",
	version: 0,
	legacy: false,
});

definePageMeta({ layout: "admin" });

const tileUrl = import.meta.env.VITE_MAP_TILE_URL ||
	"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const attribution = import.meta.env.VITE_MAP_TILE_ATTRIBUTION ||
	"Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community";

function selectCoordinates(event: { latlng?: { lat: number; lng: number } }) {
	if (!event.latlng) return;
	form.coordinates = { lat: event.latlng.lat, lng: event.latlng.lng };
}

function apiError(cause: unknown): string {
	const message = (cause as { data?: { statusMessage?: string } }).data?.statusMessage;
	return message || "De wijziging is niet opgeslagen. Controleer je sessie en probeer opnieuw.";
}

onMounted(async () => {
	if (isNew.value) {
		loading.value = false;
		return;
	}
	try {
		const church = await $fetch<ChurchForm>(`/api/admin/churches/${route.params.id}`, { cache: "no-store" });
		Object.assign(form, church, { coordinates: { ...church.coordinates } });
		tagsInput.value = church.tags.join(", ");
	} catch (cause) {
		error.value = apiError(cause);
	} finally {
		loading.value = false;
	}
});

async function save() {
	error.value = "";
	saving.value = true;
	try {
		const payload = {
			name: form.name,
			place: form.place,
			country: form.country,
			address: form.address,
			coordinates: form.coordinates,
			clue: form.clue,
			historicalDescription: form.historicalDescription,
			difficulty: form.difficulty,
			tags: tagsInput.value.split(",").map((tag) => tag.trim()).filter(Boolean),
			status: form.status,
			...(!isNew.value ? { version: form.version } : {}),
		};
		const saved = await $fetch<ChurchForm>(
			isNew.value ? "/api/admin/churches" : `/api/admin/churches/${route.params.id}`,
			{
				method: isNew.value ? "POST" : "PUT",
				headers: { "x-csrf-token": csrfToken.value },
				body: payload,
			},
		);
		await router.replace(`/admin/kerken/${saved.id}`);
		Object.assign(form, saved);
		tagsInput.value = saved.tags.join(", ");
	} catch (cause) {
		error.value = apiError(cause);
	} finally {
		saving.value = false;
	}
}

async function archive() {
	if (!window.confirm("Weet je zeker dat je deze kerk wilt archiveren? Bestaande spelrondes blijven behouden.")) return;
	error.value = "";
	saving.value = true;
	try {
		const archived = await $fetch<ChurchForm>(`/api/admin/churches/${route.params.id}`, {
			method: "PATCH",
			headers: { "x-csrf-token": csrfToken.value },
			body: { status: "archived", version: form.version },
		});
		Object.assign(form, archived);
	} catch (cause) {
		error.value = apiError(cause);
	} finally {
		saving.value = false;
	}
}
</script>

<style scoped>
.church-editor > a {
	color: var(--app-primary);
}

.editor-form,
.editor-grid,
.editor-form label,
.editor-coordinates {
	display: grid;
	gap: 0.75rem;
}

.editor-form {
	gap: 1.5rem;
}

.editor-grid {
	grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
	gap: 1rem;
}

.editor-form label,
.editor-coordinates label {
	font-weight: 600;
}

.editor-form input,
.editor-form textarea,
.editor-form select,
.editor-coordinates input {
	width: 100%;
	min-height: 2.75rem;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 0.55rem 0.75rem;
	background: white;
	color: inherit;
	font: inherit;
}

.editor-form textarea {
	resize: vertical;
}

.editor-form__wide {
	grid-column: 1 / -1;
}

.coordinate-fieldset {
	display: grid;
	gap: 1rem;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 1rem;
}

.coordinate-fieldset p {
	margin: 0;
}

.editor-coordinates {
	grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
}

.editor-map {
	height: min(55vh, 30rem);
	min-height: 18rem;
	overflow: hidden;
	border-radius: var(--radius-default);
	background: #ece9e3;
}

.photo-placeholder {
	border-top: 1px solid var(--color-border);
	padding-top: 1rem;
}

.photo-placeholder h2 {
	margin-top: 0;
}

.editor-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 0.75rem;
}

.editor-error {
	color: #9c2c20;
}
</style>
