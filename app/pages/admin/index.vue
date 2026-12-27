<template>
	<section aria-labelledby="admin-heading">
		<h1 id="admin-heading">Beheerportaal</h1>
		<p>Beheer de kerken en plan de dagelijkse uitdagingen.</p>
		<NuxtLink class="admin-link" to="/admin/uitdagingen">Uitdagingen plannen</NuxtLink>
		<NuxtLink class="admin-link" to="/admin/kerken">Kerken beheren</NuxtLink>
	</section>
</template>

<script setup lang="ts">
definePageMeta({ layout: "admin" });
</script>

<style scoped>
.admin-link {
	display: inline-block;
	margin-top: 1rem;
	color: var(--app-primary);
	font-weight: 700;
}
</style>
