<template>
	<figure class="church-photo">
		<img :src="imageSrc" :alt="alt" @error="onImageError">
		<figcaption v-if="showPlaceholder">Mockfoto · echte kerkfoto volgt later</figcaption>
	</figure>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { CHURCH_PLACEHOLDER_IMAGE, resolveMediaUrl } from "../game/media";

const props = withDefaults(
	defineProps<{
		mediaKey?: string;
		alt?: string;
	}>(),
	{
		mediaKey: "",
		alt: "Foto van een kerk.",
	},
);

const config = useRuntimeConfig();
const imageFailed = ref(false);
const imageSrc = computed(() =>
	imageFailed.value
		? CHURCH_PLACEHOLDER_IMAGE
		: resolveMediaUrl(config.public.mediaBaseUrl, props.mediaKey),
);
const showPlaceholder = computed(() => imageSrc.value === CHURCH_PLACEHOLDER_IMAGE);

watch(
	() => props.mediaKey,
	() => {
		imageFailed.value = false;
	},
);

function onImageError(): void {
	if (imageSrc.value !== CHURCH_PLACEHOLDER_IMAGE) imageFailed.value = true;
}

</script>
