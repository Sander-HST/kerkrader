<template>
	<main class="login-page">
		<section aria-labelledby="login-heading" class="login-card">
			<NuxtLink to="/" class="back-link">← Terug naar Kerkrader.nl</NuxtLink>
			<h1 id="login-heading">Beheer aanmelden</h1>
			<p>
				Meld je aan met het Google-account dat toegang heeft tot het
				beheerdersportaal.
			</p>
			<p v-if="message" role="alert" class="login-message">{{ message }}</p>
			<a class="login-button" href="/api/auth/google">
				Doorgaan met Google
			</a>
		</section>
	</main>
</template>

<script setup lang="ts">
const route = useRoute();
const messages: Record<string, string> = {
	expired: "Je sessie is verlopen. Meld je opnieuw aan.",
	forbidden: "Dit Google-account heeft geen toegang tot het beheerportaal.",
	error: "Aanmelden is niet gelukt. Probeer het opnieuw.",
};
const status = route.query.status;
const message =
	typeof status === "string" ? messages[status] ?? "" : "";
</script>

<style scoped>
.login-page {
	display: grid;
	min-height: 100vh;
	place-items: center;
	padding: 1.5rem;
}

.login-card {
	display: grid;
	width: min(100%, 30rem);
	gap: 1rem;
	padding: clamp(1.5rem, 5vw, 3rem);
	border: 1px solid var(--color-border);
	border-radius: var(--radius-panel);
	background: var(--color-white);
	box-shadow: 0 1rem 3rem rgb(41 45 42 / 8%);
}

.back-link {
	color: var(--app-primary);
}

.login-card h1,
.login-card p {
	margin: 0;
}

.login-message {
	padding: 0.8rem;
	border-left: 3px solid var(--app-accent);
	background: var(--app-background);
}

.login-button {
	display: inline-flex;
	justify-content: center;
	padding: 0.9rem 1.2rem;
	border-radius: var(--radius-default);
	background: var(--app-primary);
	color: var(--color-paper);
	font-weight: 700;
	text-decoration: none;
}

.login-button:hover {
	background: var(--app-accent);
}

.login-button:focus-visible,
.back-link:focus-visible {
	outline: 3px solid var(--app-accent);
	outline-offset: 3px;
}
</style>
