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

			<section class="research-placeholder" aria-labelledby="research-heading">
				<h2 id="research-heading">Onderzoeksmetadata</h2>
				<p>Deze gegevens zijn alleen voor beheerders. Laat ontbrekende of onzekere gegevens als <strong>niet geverifieerd</strong> staan.</p>
				<p>Bij een wijziging van een identificatie worden de verificaties gewist; controleer de behouden bronverwijzingen opnieuw.</p>
				<div v-if="form.duplicateFlags.length" class="duplicate-warnings" role="alert">
					<strong>Controleer mogelijke duplicaten; niets wordt automatisch samengevoegd.</strong>
					<ul>
						<li v-for="(flag, index) in form.duplicateFlags" :key="`${flag.kind}-${index}`">
							{{ duplicateLabel(flag) }}: {{ flag.churchIds.join(", ") }}
						</li>
					</ul>
				</div>
				<p v-if="form.duplicateScanStatus === 'unavailable'" class="duplicate-warnings" role="alert">
					<strong>Controle op duplicaten kon niet worden uitgevoerd.</strong>
					Vernieuw later en controleer de lijst handmatig; er is niets samengevoegd.
				</p>
				<div class="research-grid">
					<label>
						Algemene verificatiestatus
						<select v-model="form.research.verificationStatus">
							<option value="unverified">Niet geverifieerd</option>
							<option value="verified">Geverifieerd</option>
							<option value="conflicting">Strijdige gegevens</option>
						</select>
					</label>
					<label>
						Laatste ophalen (ISO 8601, optioneel)
						<input v-model="form.research.retrievedAt" placeholder="2026-12-28T06:33:45.000Z">
					</label>
					<label>
						Laatste verificatie (ISO 8601, optioneel)
						<input v-model="form.research.verifiedAt" placeholder="2026-12-28T06:33:45.000Z">
					</label>
					<label>
						OSM elementtype
						<select :value="osmType" @change="setOsmType">
							<option value="">Niet ingesteld</option>
							<option value="node">node</option>
							<option value="way">way</option>
							<option value="relation">relation</option>
						</select>
					</label>
					<label>
						Genormaliseerd OSM element-ID
						<input :value="form.research.osm?.value.elementId || ''" type="text" maxlength="20" pattern="[1-9][0-9]*" placeholder="123456" @input="setOsmId">
					</label>
					<label>
						OSM verificatiestatus
						<select :value="form.research.osm?.verificationStatus || 'unverified'" @change="setOsmStatus">
							<option value="unverified">Niet geverifieerd</option>
							<option value="verified">Geverifieerd</option>
							<option value="conflicting">Strijdige gegevens</option>
						</select>
					</label>
					<label>
						Wikidata QID
						<input :value="form.research.wikidataQid?.value || ''" maxlength="32" pattern="Q[1-9][0-9]*" placeholder="Q123456" @input="setWikidata">
					</label>
					<label>
						Wikidata verificatiestatus
						<select :value="form.research.wikidataQid?.verificationStatus || 'unverified'" @change="setWikidataStatus">
							<option value="unverified">Niet geverifieerd</option>
							<option value="verified">Geverifieerd</option>
							<option value="conflicting">Strijdige gegevens</option>
						</select>
					</label>
					<label>
						Rijksmonument-ID
						<input :value="form.research.rijksmonumentId?.value || ''" maxlength="20" pattern="[1-9][0-9]*" placeholder="12345" @input="setRijksmonument">
					</label>
					<label>
						Rijksmonument verificatiestatus
						<select :value="form.research.rijksmonumentId?.verificationStatus || 'unverified'" @change="setRijksmonumentStatus">
							<option value="unverified">Niet geverifieerd</option>
							<option value="verified">Geverifieerd</option>
							<option value="conflicting">Strijdige gegevens</option>
						</select>
					</label>
				</div>

				<h3>Bronnen en licenties</h3>
				<p v-if="sourceError" class="editor-error" role="alert">{{ sourceError }}</p>
				<div v-if="!form.research.sources.length" class="research-source-empty">Geen bronnen geregistreerd.</div>
				<div v-for="(source, index) in form.research.sources" :key="source.id" class="research-source">
					<label>Bron-ID<input :value="source.id" maxlength="128" required @change="changeResearchSourceId(index, $event)"></label>
					<label>Type
						<select v-model="source.kind">
							<option value="osm">OpenStreetMap</option>
							<option value="wikidata">Wikidata</option>
							<option value="rijksmonument">Rijksmonument</option>
							<option value="other">Andere bron</option>
						</select>
					</label>
					<label>URL<input v-model="source.url" type="url" maxlength="2048" required></label>
					<label>Titel<input v-model="source.title" maxlength="200"></label>
					<label>Naamsvermelding<input v-model="source.attribution" maxlength="300"></label>
					<label>Licentie<input v-model="source.license" maxlength="300"></label>
					<label>Opgehaald op<input v-model="source.retrievedAt" required></label>
					<button class="button button--secondary" type="button" @click="removeResearchSource(index)">Bron verwijderen</button>
				</div>
				<button class="button button--secondary" type="button" :disabled="form.research.sources.length >= 20" @click="addResearchSource">
					Bron toevoegen
				</button>
			</section>

			<section class="photo-placeholder" aria-labelledby="photo-heading">
				<h2 id="photo-heading">Foto's</h2>
				<p>Upload alleen foto's die je mag gebruiken. Verwijderde media blijven bewaard voor bestaande spelrondes.</p>
				<p v-if="form.legacy && !form.photos.length">Dit bestaande seed-record gebruikt de bestaande spelafbeelding; nieuwe foto's zijn nog niet toegevoegd.</p>
				<div
					class="photo-drop"
					@dragover.prevent
					@drop.prevent="!uploading && selectFiles($event.dataTransfer?.files)"
				>
					<label>
						Foto's kiezen of hierheen slepen
						<input
							ref="fileInput"
							type="file"
							accept="image/jpeg,image/png,image/webp"
							multiple
							:disabled="uploading"
							@change="selectFiles(($event.target as HTMLInputElement).files)"
						>
					</label>
					<p>JPEG, PNG of WebP · maximaal 40 MiB per foto. Foto's worden vóór het uploaden verkleind.</p>
				</div>

				<div v-if="selectedPreviews.length" class="photo-preview-grid">
					<p v-if="isNew" class="photo-preview-grid__notice" role="status">
						Sla deze kerk eerst op voordat je foto's toevoegt.
					</p>
					<fieldset v-for="(preview, index) in selectedPreviews" :key="preview.url" :disabled="uploading">
						<legend>Foto {{ index + 1 }}: {{ preview.file.name }}</legend>
						<img :src="preview.url" :alt="`Voorbeeld: ${preview.file.name}`">
						<label>Bron<input v-model.trim="preview.metadata.source" required maxlength="300"></label>
						<label>Maker<input v-model.trim="preview.metadata.creator" required maxlength="200"></label>
						<label>Licentie of toestemming<input v-model.trim="preview.metadata.license" required maxlength="200"></label>
						<label>Naamsvermelding<input v-model.trim="preview.metadata.attribution" required maxlength="300"></label>
						<label>Toegankelijke fotobeschrijving<input v-model.trim="preview.metadata.description" required maxlength="300"></label>
					</fieldset>
					<button class="button button--primary" type="button" :disabled="uploading || isNew || saving || photoSaving" @click="uploadPhotos">
						{{ uploading ? "Bezig…" : `Upload ${selectedPreviews.length} foto('s')` }}
					</button>
					<p v-if="uploading" role="status">{{ photoProgress }} foto {{ uploadIndex }} van {{ uploadTotal }}…</p>
				</div>

				<ul v-if="form.photos.length" class="photo-list" aria-label="Opgeslagen foto's">
					<li v-for="(photo, index) in form.photos" :key="photo.id" class="photo-item">
						<img :src="mediaUrl(photo.thumbnailKey)" :alt="photo.description" loading="lazy">
						<div class="photo-item__details">
							<strong>{{ photo.description }}</strong>
							<span>{{ photo.attribution }} · {{ photo.license }}</span>
							<span v-if="photo.reviewStatus === 'pending'" role="status">Importfoto · wacht op menselijke controle</span>
							<span v-else-if="photo.reviewStatus === 'approved'">Importfoto · gecontroleerd</span>
							<span v-else-if="photo.reviewStatus === 'rejected'">Importfoto · afgewezen</span>
							<a v-if="photo.source" :href="photo.source" target="_blank" rel="noopener noreferrer">Bronpagina openen</a>
							<a v-if="photo.licenseUrl" :href="photo.licenseUrl" target="_blank" rel="noopener noreferrer">Licentievoorwaarden openen</a>
							<label class="photo-primary">
								<input
									type="radio"
									name="primary-photo"
									:checked="form.primaryPhotoId === photo.id"
									:disabled="photoSaving || uploading"
									@change="selectPrimary(photo.id)"
								>
								Hoofdfoto
							</label>
						</div>
						<div class="photo-item__actions">
							<button
								v-if="photo.reviewStatus === 'pending'"
								type="button"
								class="button button--primary"
								:disabled="photoSaving || uploading"
								@click="reviewPhoto(photo, 'approved')"
							>Goedkeuren</button>
							<button
								v-if="photo.reviewStatus === 'pending'"
								type="button"
								class="button button--secondary"
								:disabled="photoSaving || uploading"
								@click="reviewPhoto(photo, 'rejected')"
							>Afwijzen</button>
							<button type="button" class="button button--secondary" :disabled="photoSaving || uploading || index === 0" :aria-label="`Verplaats ${photo.description} omhoog`" @click="movePhoto(index, -1)">Omhoog</button>
							<button type="button" class="button button--secondary" :disabled="photoSaving || uploading || index === form.photos.length - 1" :aria-label="`Verplaats ${photo.description} omlaag`" @click="movePhoto(index, 1)">Omlaag</button>
							<button type="button" class="button button--secondary" :disabled="photoSaving || uploading" :aria-label="`Verwijder ${photo.description}`" @click="removePhoto(photo)">Verwijderen</button>
						</div>
					</li>
				</ul>
			</section>

			<div class="editor-actions">
				<button class="button button--primary" type="submit" :disabled="saving || uploading || photoSaving">
					{{ saving ? "Opslaan…" : "Opslaan" }}
				</button>
				<button
					v-if="!isNew && form.status !== 'archived'"
					class="button button--secondary"
					type="button"
					:disabled="saving || uploading || photoSaving"
					@click="archive"
				>
					Archiveren
				</button>
			</div>
		</form>
	</section>
</template>

<script setup lang="ts">
import { prepareChurchPhoto } from "~/utils/prepare-church-photo";
import {
	removeResearchSource as removeSource,
	renameResearchSource,
	sourceReferenceCount,
	updateResearchIdentifier,
} from "~/utils/church-research-editor";
import type {
	ChurchResearchMetadata,
	OsmElementType,
	ResearchVerificationStatus,
} from "~/game/models";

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
	mediaKey: string;
	photos: ChurchPhoto[];
	primaryPhotoId: string | null;
	research: ChurchResearchMetadata;
	duplicateFlags: ChurchDuplicateFlag[];
	duplicateScanStatus: "available" | "unavailable";
}

interface ChurchDuplicateFlag {
	kind: "exact-osm" | "exact-wikidata" | "exact-rijksmonument" | "nearby" | "name";
	churchIds: string[];
	normalizedId?: string;
}

interface ChurchPhoto {
	id: string;
	originalKey: string;
	thumbnailKey: string;
	source: string;
	creator: string;
	license: string;
	attribution: string;
	description: string;
	imageUrl?: string;
	licenseUrl?: string;
	reviewStatus?: "pending" | "approved" | "rejected";
}

interface PhotoPreview {
	file: File;
	url: string;
	metadata: PhotoMetadata;
}

interface PhotoMetadata {
	source: string;
	creator: string;
	license: string;
	attribution: string;
	description: string;
}

const route = useRoute();
const router = useRouter();
const config = useRuntimeConfig();
const isNew = computed(() => route.params.id === "nieuw");
const csrfToken = useState<string>("admin-csrf-token");
const loading = ref(!isNew.value);
const saving = ref(false);
const uploading = ref(false);
const photoSaving = ref(false);
const error = ref("");
const sourceError = ref("");
const osmType = ref<OsmElementType | "">("");
const tagsInput = ref("");
const fileInput = ref<HTMLInputElement | null>(null);
const selectedPreviews = ref<PhotoPreview[]>([]);
const uploadIndex = ref(0);
const uploadTotal = ref(0);
const photoProgress = ref("");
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
	mediaKey: "",
	photos: [],
	primaryPhotoId: null,
	research: {
		verificationStatus: "unverified",
		osm: null,
		wikidataQid: null,
		rijksmonumentId: null,
		sources: [],
		retrievedAt: null,
		verifiedAt: null,
	},
	duplicateFlags: [],
	duplicateScanStatus: "available",
});

definePageMeta({ layout: "admin" });

const tileUrl = import.meta.env.VITE_MAP_TILE_URL ||
	"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const attribution = import.meta.env.VITE_MAP_TILE_ATTRIBUTION ||
	"Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community";

function mediaUrl(key: string): string {
	const base = String(config.public.mediaBaseUrl || "/").replace(/\/+$/, "");
	return `${base}/${key}`;
}

function selectFiles(files: FileList | null | undefined) {
	if (!files?.length) return;
	for (const preview of selectedPreviews.value) URL.revokeObjectURL(preview.url);
	selectedPreviews.value = Array.from(files).map((file) => ({
		file,
		url: URL.createObjectURL(file),
		metadata: { source: "", creator: "", license: "", attribution: "", description: "" },
	}));
	if (fileInput.value) fileInput.value.value = "";
	error.value = "";
}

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
		Object.assign(form, {
			...church,
			research: church.research ?? {
				verificationStatus: "unverified",
				osm: null,
				wikidataQid: null,
				rijksmonumentId: null,
				sources: [],
				retrievedAt: null,
				verifiedAt: null,
			},
			duplicateFlags: church.duplicateFlags ?? [],
			duplicateScanStatus: church.duplicateScanStatus ?? "available",
			coordinates: { ...church.coordinates },
		});
		osmType.value = form.research.osm?.value.elementType ?? "";
		tagsInput.value = church.tags.join(", ");
	} catch (cause) {
		error.value = apiError(cause);
	} finally {
		loading.value = false;
	}
});

onBeforeUnmount(() => {
	for (const preview of selectedPreviews.value) URL.revokeObjectURL(preview.url);
});

function duplicateLabel(flag: ChurchDuplicateFlag): string {
	return {
		"exact-osm": `Exacte OSM-identiteit ${flag.normalizedId || ""}`,
		"exact-wikidata": `Exacte Wikidata-identiteit ${flag.normalizedId || ""}`,
		"exact-rijksmonument": `Exact Rijksmonument-ID ${flag.normalizedId || ""}`,
		nearby: "Nabije coördinaten (binnen 250 m)",
		name: "Zelfde genormaliseerde naam",
	}[flag.kind];
}

function setOsmType(event: Event) {
	const type = (event.target as HTMLSelectElement).value as OsmElementType | "";
	osmType.value = type;
	if (!type) {
		if (form.research.osm) {
			updateResearchIdentifier(form.research, "osm", {
				...form.research.osm.value,
				elementId: "",
			});
		}
		return;
	}
	if (form.research.osm) {
		updateResearchIdentifier(form.research, "osm", {
			elementType: type,
			elementId: form.research.osm.value.elementId,
		});
	}
}

function setOsmId(event: Event) {
	const id = (event.target as HTMLInputElement).value.trim();
	if (!id && !form.research.osm) return;
	const type = osmType.value || "node";
	osmType.value = type;
	updateResearchIdentifier(form.research, "osm", { elementType: type, elementId: id });
}

function setOsmStatus(event: Event) {
	if (!form.research.osm) return;
	form.research.osm.verificationStatus = (event.target as HTMLSelectElement).value as ResearchVerificationStatus;
}

function setWikidata(event: Event) {
	const qid = (event.target as HTMLInputElement).value.trim();
	if (qid || form.research.wikidataQid) updateResearchIdentifier(form.research, "wikidataQid", qid);
}

function setRijksmonument(event: Event) {
	const id = (event.target as HTMLInputElement).value.trim();
	if (id || form.research.rijksmonumentId) updateResearchIdentifier(form.research, "rijksmonumentId", id);
}

function setWikidataStatus(event: Event) {
	if (!form.research.wikidataQid) return;
	form.research.wikidataQid.verificationStatus = (event.target as HTMLSelectElement).value as ResearchVerificationStatus;
}

function setRijksmonumentStatus(event: Event) {
	if (!form.research.rijksmonumentId) return;
	form.research.rijksmonumentId.verificationStatus = (event.target as HTMLSelectElement).value as ResearchVerificationStatus;
}

function addResearchSource() {
	const now = new Date().toISOString();
	form.research.sources.push({
		id: crypto.randomUUID(),
		kind: "other",
		url: "",
		title: null,
		attribution: null,
		license: null,
		retrievedAt: now,
	});
}

function changeResearchSourceId(index: number, event: Event) {
	const input = event.target as HTMLInputElement;
	if (!renameResearchSource(form.research, index, input.value)) {
		sourceError.value = "Bron-ID moet uniek en niet leeg zijn. De eerdere ID is behouden.";
		input.value = form.research.sources[index]?.id ?? "";
		return;
	}
	sourceError.value = "";
	input.value = form.research.sources[index]?.id ?? "";
}

function removeResearchSource(index: number) {
	const source = form.research.sources[index];
	if (!source) return;
	const references = sourceReferenceCount(form.research, source.id);
	if (references && !window.confirm(
		`Deze bron wordt ${references} keer gebruikt. Verwijderen wist deze bronverwijzingen en maakt betrokken verificaties ongeldig. Doorgaan?`,
	)) return;
	removeSource(form.research, index);
	sourceError.value = "";
}

async function save() {
	error.value = "";
	if (osmType.value && !form.research.osm?.value.elementId) {
		error.value = "Vul een OSM element-ID in of kies ‘Niet ingesteld’.";
		return;
	}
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
			research: {
				...form.research,
				osm: osmType.value && form.research.osm?.value.elementId ? form.research.osm : null,
				wikidataQid: form.research.wikidataQid?.value ? form.research.wikidataQid : null,
				rijksmonumentId: form.research.rijksmonumentId?.value ? form.research.rijksmonumentId : null,
			},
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
		osmType.value = saved.research.osm?.value.elementType ?? "";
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

function applySavedChurch(church: ChurchForm) {
	Object.assign(form, {
		version: church.version,
		status: church.photos.length === 0 && church.status === "draft"
			? church.status
			: form.status,
		legacy: church.legacy,
		mediaKey: church.mediaKey,
		photos: [...church.photos],
		primaryPhotoId: church.primaryPhotoId,
		duplicateFlags: church.duplicateFlags ?? [],
		duplicateScanStatus: church.duplicateScanStatus ?? "available",
	});
}

function photoUploadURL(version: number): string {
	const url = new URL(`/api/admin/churches/${route.params.id}/photos`, window.location.origin);
	url.searchParams.set("version", String(version));
	return url.toString();
}

function encodedPhotoMetadata(metadata: PhotoMetadata): string {
	const bytes = new TextEncoder().encode(JSON.stringify(metadata));
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

async function uploadPhotos() {
	if (saving.value || photoSaving.value || uploading.value) return;
	if (selectedPreviews.value.some((preview) =>
		Object.values(preview.metadata).some((value) => !value.trim()))) {
		error.value = "Vul de bron, maker, licentie of toestemming, naamsvermelding en fotobeschrijving voor elke foto in.";
		return;
	}
	error.value = "";
	uploading.value = true;
	uploadTotal.value = selectedPreviews.value.length;
	try {
		while (selectedPreviews.value.length) {
			uploadIndex.value = uploadTotal.value - selectedPreviews.value.length + 1;
			const preview = selectedPreviews.value[0]!;
			photoProgress.value = "Verwerken van";
			let prepared: Blob;
			try {
				prepared = await prepareChurchPhoto(preview.file);
			} catch (cause) {
				error.value = cause instanceof Error ? cause.message : "De foto kon niet worden verwerkt.";
				return;
			}
			photoProgress.value = "Uploaden van";
			const saved = await $fetch<ChurchForm>(photoUploadURL(form.version), {
				method: "POST",
				headers: {
					"x-csrf-token": csrfToken.value,
					"x-photo-metadata": encodedPhotoMetadata(preview.metadata),
					"content-type": "image/webp",
				},
				body: prepared,
			});
			applySavedChurch(saved);
			URL.revokeObjectURL(preview.url);
			selectedPreviews.value.shift();
		}
	} catch (cause) {
		error.value = apiError(cause);
	} finally {
		uploading.value = false;
	}
}

async function updatePhotoOrder(photos: ChurchPhoto[], primaryPhotoId: string | null) {
	photoSaving.value = true;
	error.value = "";
	try {
		const saved = await $fetch<ChurchForm>(`/api/admin/churches/${route.params.id}/photos`, {
			method: "PUT",
			headers: { "x-csrf-token": csrfToken.value },
			body: {
				version: form.version,
				photoIds: photos.map((photo) => photo.id),
				primaryPhotoId,
			},
		});
		applySavedChurch(saved);
	} catch (cause) {
		error.value = apiError(cause);
	} finally {
		photoSaving.value = false;
	}
}

async function selectPrimary(photoId: string) {
	await updatePhotoOrder(form.photos, photoId);
}

async function movePhoto(index: number, offset: number) {
	const photos = [...form.photos];
	const destination = index + offset;
	[photos[index], photos[destination]] = [photos[destination]!, photos[index]!];
	await updatePhotoOrder(photos, form.primaryPhotoId);
}

async function removePhoto(photo: ChurchPhoto) {
	if (!window.confirm("Foto uit deze kerk verwijderen? Het opgeslagen bestand blijft bewaard voor bestaande spelrondes.")) return;
	photoSaving.value = true;
	error.value = "";
	try {
		const saved = await $fetch<ChurchForm>(`/api/admin/churches/${route.params.id}/photos/${photo.id}`, {
			method: "DELETE",
			headers: { "x-csrf-token": csrfToken.value },
			body: { version: form.version },
		});
		applySavedChurch(saved);
	} catch (cause) {
		error.value = apiError(cause);
	} finally {
		photoSaving.value = false;
	}
}

async function reviewPhoto(photo: ChurchPhoto, reviewStatus: "approved" | "rejected") {
	photoSaving.value = true;
	error.value = "";
	try {
		const saved = await $fetch<ChurchForm>(
			`/api/admin/churches/${route.params.id}/photos/${photo.id}/review`,
			{
				method: "PATCH",
				headers: { "x-csrf-token": csrfToken.value },
				body: { version: form.version, reviewStatus },
			},
		);
		applySavedChurch(saved);
	} catch (cause) {
		error.value = apiError(cause);
	} finally {
		photoSaving.value = false;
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

.photo-drop {
	border: 2px dashed var(--color-border);
	border-radius: var(--radius-default);
	padding: 1rem;
}

.photo-drop label,
.photo-preview-grid label {
	display: grid;
	gap: 0.5rem;
}

.photo-drop input {
	display: block;
	margin-top: 0.75rem;
}

.photo-preview-grid,
.photo-list {
	display: grid;
	gap: 1rem;
}

.photo-preview-grid {
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
}

.photo-preview-grid fieldset {
	display: grid;
	min-width: 0;
	gap: 0.75rem;
	align-content: start;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 1rem;
}

.photo-preview-grid__notice {
	grid-column: 1 / -1;
	margin: 0;
}

.photo-preview-grid img {
	width: 100%;
	height: 12rem;
	object-fit: contain;
	background: #ece9e3;
}

.photo-list {
	margin: 0;
	padding: 0;
	list-style: none;
}

.photo-item {
	display: grid;
	grid-template-columns: 7rem minmax(10rem, 1fr) auto;
	align-items: center;
	gap: 1rem;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 0.75rem;
}

.photo-item > img {
	width: 7rem;
	height: 5rem;
	object-fit: cover;
	background: #ece9e3;
}

.photo-item__details,
.photo-item__actions {
	display: grid;
	gap: 0.5rem;
}

.photo-item__details span {
	font-size: 0.9rem;
}

.photo-primary {
	display: flex;
	align-items: center;
	gap: 0.5rem;
}

.photo-item__actions {
	grid-template-columns: repeat(3, auto);
}

.photo-item__actions button {
	font: inherit;
}

.editor-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 0.75rem;
}

.research-placeholder {
	display: grid;
	gap: 1rem;
	border-top: 1px solid var(--color-border);
	padding-top: 1rem;
}

.research-placeholder h2,
.research-placeholder h3 {
	margin: 0;
}

.research-grid {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
	gap: 1rem;
}

.research-source {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
	align-items: end;
	gap: 0.75rem;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-default);
	padding: 1rem;
}

.research-source-empty {
	color: #5e5a54;
}

.duplicate-warnings {
	border: 1px solid #a06a00;
	border-radius: var(--radius-default);
	padding: 0.75rem;
	background: #fff7df;
}

.duplicate-warnings ul {
	margin-bottom: 0;
}

.editor-error {
	color: #9c2c20;
}

@media (max-width: 48rem) {
	.photo-item {
		grid-template-columns: 5rem 1fr;
	}

	.photo-item > img {
		width: 5rem;
		height: 4rem;
	}

	.photo-item__actions {
		grid-column: 1 / -1;
		grid-template-columns: repeat(3, 1fr);
	}
}
</style>
