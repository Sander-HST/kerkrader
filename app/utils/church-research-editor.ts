import type {
	ChurchResearchMetadata,
	NormalizedOsmReference,
	ResearchFieldName,
	ResearchFieldProvenance,
	VerifiableResearchValue,
} from "../game/models";

type Identifier = "osm" | "wikidataQid" | "rijksmonumentId";

const provenanceField: Record<Identifier, ResearchFieldName> = {
	osm: "osm",
	wikidataQid: "wikidata",
	rijksmonumentId: "rijksmonument",
};

function unverify(entries: ResearchFieldProvenance[] | undefined) {
	return entries?.map((entry) => ({ ...entry, verifiedAt: null }));
}

export function updateResearchIdentifier<K extends Identifier>(
	research: ChurchResearchMetadata,
	key: K,
	value: NonNullable<ChurchResearchMetadata[K]>["value"],
): void {
	const current = research[key] as VerifiableResearchValue<typeof value> | null;
	const unchanged = current && (key === "osm"
		? (current.value as NormalizedOsmReference).elementType === (value as NormalizedOsmReference).elementType &&
			(current.value as NormalizedOsmReference).elementId === (value as NormalizedOsmReference).elementId
		: current.value === value);
	if (unchanged) return;

	const next = {
		value,
		verificationStatus: "unverified" as const,
		...(current?.provenance ? { provenance: unverify(current.provenance) } : {}),
	};
	// Each key's value type is tied to K in the function signature.
	(research as unknown as Record<Identifier, unknown>)[key] = next;
	const field = provenanceField[key];
	if (research.fieldProvenance?.[field]) {
		research.fieldProvenance[field] = unverify(research.fieldProvenance[field]);
	}
	research.verificationStatus = "unverified";
	research.verifiedAt = null;
}

function provenanceLists(research: ChurchResearchMetadata): ResearchFieldProvenance[][] {
	return [
		...Object.values(research.fieldProvenance ?? {}),
		research.osm?.provenance,
		research.wikidataQid?.provenance,
		research.rijksmonumentId?.provenance,
	].filter((entries): entries is ResearchFieldProvenance[] => Array.isArray(entries));
}

export function sourceReferenceCount(research: ChurchResearchMetadata, sourceId: string): number {
	return provenanceLists(research).reduce(
		(count, entries) => count + entries.filter((entry) => entry.sourceId === sourceId).length,
		0,
	);
}

export function renameResearchSource(
	research: ChurchResearchMetadata,
	index: number,
	newId: string,
): boolean {
	const source = research.sources[index];
	const id = newId.trim();
	if (!source || !id || research.sources.some((item, i) => i !== index && item.id === id)) return false;
	if (source.id === id) return true;
	for (const entries of provenanceLists(research)) {
		for (const entry of entries) {
			if (entry.sourceId === source.id) entry.sourceId = id;
		}
	}
	source.id = id;
	return true;
}

export function removeResearchSource(research: ChurchResearchMetadata, index: number): void {
	const source = research.sources[index];
	if (!source) return;
	const sourceId = source.id;
	if (sourceReferenceCount(research, sourceId)) {
		for (const key of ["osm", "wikidataQid", "rijksmonumentId"] as const) {
			const identifier = research[key];
			const field = provenanceField[key];
			if (identifier && (identifier.provenance?.some((entry) => entry.sourceId === sourceId) ||
				research.fieldProvenance?.[field]?.some((entry) => entry.sourceId === sourceId))) {
				identifier.verificationStatus = "unverified";
			}
		}
		for (const entries of provenanceLists(research)) {
			for (let i = entries.length - 1; i >= 0; i--) {
				if (entries[i]?.sourceId === sourceId) entries.splice(i, 1);
			}
		}
		research.verificationStatus = "unverified";
		research.verifiedAt = null;
	}
	research.sources.splice(index, 1);
}
