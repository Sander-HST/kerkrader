<template>
	<figure class="church-photo">
		<img :src="src" :alt="alt" />
		<figcaption>Mockfoto · echte kerkfoto volgt later</figcaption>
	</figure>
</template>

<script setup lang="ts">
withDefaults(
	defineProps<{
		src?: string;
		alt?: string;
	}>(),
	{
		src: "/images/church-placeholder.svg",
		alt: "Schematische afbeelding van een kerk.",
	},
);
</script>
