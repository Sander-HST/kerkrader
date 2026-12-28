<template>
	<figure class="church-photo">
		<button ref="opener" class="church-photo__open" type="button" aria-label="Vergroot de kerkfoto" @click="openViewer">
			<img
				:key="imageVersion"
				ref="previewImage"
				:src="displaySrc"
				:alt="alt"
				:data-version="imageVersion"
				@load="onImageLoad"
				@error="onImageError"
			>
			<span class="church-photo__expand" aria-hidden="true">Vergroot ⤢</span>
		</button>
		<figcaption v-if="displaySrc === CHURCH_PLACEHOLDER_IMAGE">Mockfoto · echte kerkfoto volgt later</figcaption>
		<div v-if="status !== 'ready'" class="church-photo__status" role="status">
			<template v-if="status === 'loading'">Foto laden…</template>
			<template v-else>
				De foto kon niet worden geladen.
				<button type="button" @click="retry">Probeer opnieuw</button>
			</template>
		</div>
	</figure>

	<Teleport to="body">
		<dialog
			v-if="expanded"
			ref="dialog"
			class="photo-viewer"
			aria-label="Vergrote kerkfoto"
			@close="onClose"
			@keydown="onKeydown"
		>
			<div class="photo-viewer__toolbar">
				<button type="button" aria-label="Foto uitzoomen" :disabled="scale <= 1" @click="zoom(scale / 1.5)">−</button>
				<span aria-live="polite">{{ Math.round(scale * 100) }}%</span>
				<button type="button" aria-label="Foto inzoomen" :disabled="scale >= 4" @click="zoom(scale * 1.5)">+</button>
				<button type="button" @click="reset">Herstel beeld</button>
				<button type="button" autofocus @click="closeViewer">Sluiten</button>
			</div>
			<p class="photo-viewer__help">Sleep of gebruik de pijltjestoetsen om de foto te verplaatsen. Gebruik + en − om te zoomen.</p>
			<p v-if="status !== 'ready'" class="photo-viewer__caption" role="status">
				<template v-if="status === 'loading'">Foto laden…</template>
				<template v-else>De foto kon niet worden geladen. <button type="button" @click="retry">Probeer opnieuw</button></template>
			</p>
			<div
				ref="viewport"
				class="photo-viewer__viewport"
				tabindex="0"
				aria-label="Foto verplaatsen"
				@dblclick.prevent="zoom(scale === 1 ? 2 : 1)"
				@wheel.prevent="zoom(scale * ($event.deltaY < 0 ? 1.2 : 1 / 1.2))"
				@pointerdown="onPointerDown"
				@pointermove="onPointerMove"
				@pointerup="onPointerEnd"
				@pointercancel="onPointerEnd"
				@lostpointercapture="onPointerEnd"
			>
				<img ref="viewerImage" :src="displaySrc" :alt="alt" draggable="false" :style="{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }">
			</div>
			<p v-if="displaySrc === CHURCH_PLACEHOLDER_IMAGE" class="photo-viewer__caption">Mockfoto · echte kerkfoto volgt later</p>
		</dialog>
	</Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { CHURCH_PLACEHOLDER_IMAGE, resolveMediaUrl } from "../game/media";

const props = withDefaults(defineProps<{ mediaKey?: string; alt?: string }>(), {
	mediaKey: "",
	alt: "Foto van een kerk.",
});

const config = useRuntimeConfig();
const source = computed(() => resolveMediaUrl(config.public.mediaBaseUrl, props.mediaKey));
const status = ref<"loading" | "ready" | "error">("loading");
const attempt = ref(0);
const displaySrc = computed(() => status.value === "error" ? CHURCH_PLACEHOLDER_IMAGE : source.value);
const imageVersion = computed(() => `${source.value}:${attempt.value}:${status.value === "error"}`);
const opener = ref<HTMLButtonElement | null>(null);
const previewImage = ref<HTMLImageElement | null>(null);
const dialog = ref<HTMLDialogElement | null>(null);
const viewport = ref<HTMLDivElement | null>(null);
const viewerImage = ref<HTMLImageElement | null>(null);
const expanded = ref(false);
const scale = ref(1);
const offset = ref({ x: 0, y: 0 });
const pointers = new Map<number, { x: number; y: number }>();
let previousDistance = 0;
let previousOverflow = "";

watch(source, () => {
	status.value = "loading";
	attempt.value++;
	closeViewer();
}, { flush: "sync" });

function isCurrentImage(event: Event): boolean {
	return (event.currentTarget as HTMLImageElement).dataset.version === imageVersion.value;
}

function onImageLoad(event: Event): void {
	if (isCurrentImage(event) && status.value !== "error") status.value = "ready";
}

function onImageError(event: Event): void {
	if (isCurrentImage(event) && status.value !== "error") status.value = "error";
}

function retry(): void {
	status.value = "loading";
	attempt.value++;
}

function reset(): void {
	scale.value = 1;
	offset.value = { x: 0, y: 0 };
}

async function openViewer(): Promise<void> {
	if (expanded.value) return;
	expanded.value = true;
	reset();
	previousOverflow = document.body.style.overflow;
	document.body.style.overflow = "hidden";
	await nextTick();
	dialog.value?.showModal();
}

function closeViewer(): void {
	if (dialog.value?.open) dialog.value.close();
	else if (expanded.value) onClose();
}

function onClose(): void {
	expanded.value = false;
	pointers.clear();
	reset();
	document.body.style.overflow = previousOverflow;
	void nextTick(() => opener.value?.focus());
}

function onResize(): void {
	constrain(offset.value.x, offset.value.y);
}

onMounted(() => {
	const image = previewImage.value;
	if (image?.complete) status.value = image.naturalWidth ? "ready" : "error";
	window.addEventListener("resize", onResize);
});

onBeforeUnmount(() => {
	if (expanded.value) document.body.style.overflow = previousOverflow;
	window.removeEventListener("resize", onResize);
});

function constrain(x: number, y: number): void {
	const box = viewport.value;
	const image = viewerImage.value;
	if (!box || !image || !image.naturalWidth || !image.naturalHeight) return;
	const fit = Math.min(box.clientWidth / image.naturalWidth, box.clientHeight / image.naturalHeight);
	const maxX = Math.max(0, (image.naturalWidth * fit * scale.value - box.clientWidth) / 2);
	const maxY = Math.max(0, (image.naturalHeight * fit * scale.value - box.clientHeight) / 2);
	offset.value = { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
}

function zoom(value: number): void {
	scale.value = Math.max(1, Math.min(4, value));
	constrain(offset.value.x, offset.value.y);
}

function onKeydown(event: KeyboardEvent): void {
	const moves: Record<string, [number, number]> = {
		ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40],
	};
	const move = moves[event.key];
	if (move) {
		event.preventDefault();
		const [x, y] = move;
		constrain(offset.value.x + x, offset.value.y + y);
	} else if (event.key === "+" || event.key === "=" || event.key === "-") {
		event.preventDefault();
		zoom(scale.value * (event.key === "-" ? 1 / 1.5 : 1.5));
	}
}

function distance(): number {
	const points = [...pointers.values()];
	return points.length >= 2 ? Math.hypot(points[0]!.x - points[1]!.x, points[0]!.y - points[1]!.y) : 0;
}

function onPointerDown(event: PointerEvent): void {
	if (event.pointerType === "mouse" && event.button !== 0) return;
	(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
	previousDistance = distance();
}

function onPointerMove(event: PointerEvent): void {
	const previous = pointers.get(event.pointerId);
	if (!previous) return;
	pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
	if (pointers.size === 1) {
		constrain(offset.value.x + event.clientX - previous.x, offset.value.y + event.clientY - previous.y);
	} else if (pointers.size === 2) {
		const nextDistance = distance();
		if (previousDistance && nextDistance) zoom(scale.value * nextDistance / previousDistance);
		previousDistance = nextDistance;
	}
}

function onPointerEnd(event: PointerEvent): void {
	pointers.delete(event.pointerId);
	previousDistance = distance();
}
</script>

<style scoped>
.church-photo__open { width: 100%; height: 100%; min-height: 9.5rem; border: 0; padding: 0; background: transparent; cursor: zoom-in; }
.church-photo__open img { height: 15rem; object-fit: contain; animation: photo-appear 0.25s ease-out; }
.church-photo__expand { position: absolute; top: 0.5rem; right: 0.5rem; padding: 0.35rem 0.5rem; background: #292d2a; color: white; font-size: 0.75rem; }
.church-photo__status { position: absolute; inset: auto 0 0; padding: 0.5rem; background: #292d2a; color: white; font-size: 0.8rem; }
.church-photo__status button { text-decoration: underline; }
.photo-viewer { position: fixed; inset: 0; width: 100%; height: 100%; height: 100dvh; max-width: none; max-height: none; margin: 0; border: 0; padding: max(0.75rem, env(safe-area-inset-top)) max(0.75rem, env(safe-area-inset-right)) max(0.75rem, env(safe-area-inset-bottom)) max(0.75rem, env(safe-area-inset-left)); background: #191d1b; color: white; }
.photo-viewer::backdrop { background: rgb(0 0 0 / 80%); }
.photo-viewer[open] { display: flex; flex-direction: column; gap: 0.5rem; overflow-y: auto; }
.photo-viewer__toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0.5rem; }
.photo-viewer__toolbar button { min-height: 2.75rem; border: 1px solid white; border-radius: 3px; padding: 0.5rem 0.75rem; background: #292d2a; color: white; }
.photo-viewer__toolbar button:disabled { opacity: 0.5; }
.photo-viewer__help, .photo-viewer__caption { margin: 0; text-align: center; font-size: 0.8rem; }
.photo-viewer__viewport { position: relative; flex: 1 0 7rem; min-height: 0; overflow: hidden; touch-action: none; cursor: grab; }
.photo-viewer__viewport:active { cursor: grabbing; }
.photo-viewer__viewport img { width: 100%; height: 100%; object-fit: contain; user-select: none; pointer-events: none; }
.result-row .church-photo__open { min-height: 4.2rem; }
.result-row .church-photo__open img { height: 4.2rem; }
.result-row .church-photo__expand { display: none; }
@keyframes photo-appear { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .church-photo__open img { animation: none; } }
</style>
