const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const MAX_DIMENSION = 2560;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function prepareChurchPhoto(file: File): Promise<Blob> {
	if (!ALLOWED_TYPES.has(file.type)) {
		throw new Error("Kies een JPEG-, PNG- of WebP-afbeelding.");
	}
	if (!file.size || file.size > MAX_SOURCE_BYTES) {
		throw new Error("Kies een foto van maximaal 40 MiB.");
	}

	let image: ImageBitmap | undefined;
	try {
		image = await createImageBitmap(file, { imageOrientation: "from-image" });
		let scale = Math.min(1, MAX_DIMENSION / Math.max(image.width, image.height));
		const canvas = document.createElement("canvas");
		const context = canvas.getContext("2d");
		if (!context) throw new Error();
		do {
			canvas.width = Math.max(1, Math.round(image.width * scale));
			canvas.height = Math.max(1, Math.round(image.height * scale));
			context.drawImage(image, 0, 0, canvas.width, canvas.height);
			for (const quality of [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3]) {
				const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
				if (!blob || blob.type !== "image/webp") throw new Error();
				if (blob.size > 0 && blob.size < MAX_UPLOAD_BYTES) return blob;
			}
			scale *= 0.8;
		} while (Math.max(image.width, image.height) * scale >= 320);
		throw new Error();
	} catch {
		throw new Error("De foto kon niet worden verwerkt. Probeer een andere JPEG-, PNG- of WebP-afbeelding.");
	} finally {
		image?.close();
	}
}
