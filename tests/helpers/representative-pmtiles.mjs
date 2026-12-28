import { gzipSync } from "node:zlib";
import { tileForCoordinate } from "../../tools/cartography/verify-archive.mjs";
import contract from "../../tools/cartography/contract.json" with { type: "json" };

function varint(value) {
	const bytes = [];
	for (let remaining = value; remaining > 0x7f; remaining = Math.floor(remaining / 128)) {
		bytes.push((remaining & 0x7f) | 0x80);
	}
	bytes.push(value & 0x7f);
	return Buffer.from(bytes);
}

function fieldBytes(field, value) {
	return Buffer.concat([varint((field << 3) | 2), varint(value.length), value]);
}

function fieldNumber(field, value) {
	return Buffer.concat([varint(field << 3), varint(value)]);
}

function packed(values) {
	return Buffer.concat(values.map(varint));
}

function makeLayer(name, geometryType) {
	const commands = geometryType === 3 ? [9, 200, 200, 18, 200, 0, 0, 200, 15]
		: geometryType === 2 ? [9, 200, 200, 10, 200, 0] : [9, 200, 200];
	const feature = Buffer.concat([
		fieldBytes(2, packed([0, 0])),
		fieldNumber(3, geometryType),
		fieldBytes(4, packed(commands)),
	]);
	const value = fieldBytes(1, Buffer.from("Sample name"));
	return Buffer.concat([
		fieldBytes(1, Buffer.from(name)),
		fieldBytes(2, feature),
		fieldBytes(3, Buffer.from("name")),
		fieldBytes(4, value),
		fieldNumber(5, 4096),
		fieldNumber(15, 2),
	]);
}

function makeVectorTile() {
	const geometryType = { point: 1, line: 2, polygon: 3, mixed: 3 };
	return Buffer.concat(Object.entries(contract.layers).map(([name, type]) =>
		fieldBytes(3, makeLayer(name, geometryType[type])),
	));
}

function makeDirectory(tileId, tileBytes) {
	return Buffer.concat([
		varint(1),
		packed([tileId]),
		packed([1]),
		packed([tileBytes.length]),
		packed([0]),
	]);
}

export function makeRepresentativePmtiles() {
	const tile = tileForCoordinate({ lon: 5.2913, lat: 52.1326, zoom: 7 });
	const tileBytes = gzipSync(makeVectorTile());
	const root = gzipSync(makeDirectory(tile.id, tileBytes));
	const metadata = gzipSync(Buffer.from(JSON.stringify({
		name: "Kerkrader integration fixture",
		format: "pbf",
		minzoom: 7,
		maxzoom: 7,
		bounds: contract.bounds.join(","),
		vector_layers: Object.keys(contract.layers).map((id) => ({
			id,
			fields: { name: "String" },
		})),
	})));
	const tileDataOffset = 127 + root.length + metadata.length;
	const header = Buffer.alloc(127);
	header.write("PMTiles", 0, "ascii");
	header[7] = 3;
	const writeOffset = (offset, value) => header.writeBigUInt64LE(BigInt(value), offset);
	writeOffset(8, 127);
	writeOffset(16, root.length);
	writeOffset(24, 127 + root.length);
	writeOffset(32, metadata.length);
	writeOffset(40, tileDataOffset);
	writeOffset(56, tileDataOffset);
	writeOffset(64, tileBytes.length);
	writeOffset(72, 1);
	writeOffset(80, 1);
	writeOffset(88, 1);
	header[97] = 2;
	header[98] = 2;
	header[99] = 1;
	header[100] = 7;
	header[101] = 7;
	header.writeInt32LE(Math.round(contract.bounds[0] * 1e7), 102);
	header.writeInt32LE(Math.round(contract.bounds[1] * 1e7), 106);
	header.writeInt32LE(Math.round(contract.bounds[2] * 1e7), 110);
	header.writeInt32LE(Math.round(contract.bounds[3] * 1e7), 114);
	return Buffer.concat([header, root, metadata, tileBytes]);
}
