/** Geometry for cutting tilted book spines out of a photo. */

export type Point = [number, number];
/** Four corners in any order. */
export type Quad = [Point, Point, Point, Point];

export interface Pixels {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

export const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function centre(quad: Quad): Point {
	return [
		quad.reduce((sum, p) => sum + p[0], 0) / 4,
		quad.reduce((sum, p) => sum + p[1], 0) / 4
	];
}

/** Sort corners to top left, top right, bottom right, bottom left. */
export function orderQuad(quad: Quad): Quad {
	const [cx, cy] = centre(quad);
	const around = [...quad].sort(
		(a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx)
	);
	let first = 0;
	for (let i = 1; i < 4; i++) {
		if (around[i][0] + around[i][1] < around[first][0] + around[first][1]) first = i;
	}
	return [0, 1, 2, 3].map((i) => around[(first + i) % 4]) as Quad;
}

export function insideQuad(point: Point, quad: Quad): boolean {
	const q = orderQuad(quad);
	let sign = 0;
	for (let i = 0; i < 4; i++) {
		const a = q[i];
		const b = q[(i + 1) % 4];
		const side = Math.sign(
			(b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])
		);
		if (side && sign && side !== sign) return false;
		sign = side || sign;
	}
	return true;
}

/** Eight coefficients mapping the rectangle w × h onto the quad, or null when degenerate. */
export function homography(quad: Quad, w: number, h: number): number[] | null {
	const corners: Quad = [[0, 0], [w, 0], [w, h], [0, h]];
	const m: number[][] = [];
	corners.forEach(([x, y], i) => {
		const [u, v] = quad[i];
		m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
	});
	for (let col = 0; col < 8; col++) {
		let pivot = col;
		for (let row = col + 1; row < 8; row++) {
			if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
		}
		if (Math.abs(m[pivot][col]) < 1e-9) return null;
		[m[col], m[pivot]] = [m[pivot], m[col]];
		for (let row = 0; row < 8; row++) {
			if (row === col) continue;
			const factor = m[row][col] / m[col][col];
			for (let k = col; k < 9; k++) m[row][k] -= factor * m[col][k];
		}
	}
	return m.map((row, i) => row[8] / row[i]);
}

/** Cut a quad out of the photo and straighten it. Books lying flat are stood up. */
export function straighten(source: Pixels, quad: Quad, maxHeight = 1200): Pixels | null {
	let q = orderQuad(quad);
	let w = (distance(q[0], q[1]) + distance(q[3], q[2])) / 2;
	let h = (distance(q[0], q[3]) + distance(q[1], q[2])) / 2;
	if (w > h) {
		q = [q[3], q[0], q[1], q[2]];
		[w, h] = [h, w];
	}
	const scale = Math.min(1, maxHeight / h);
	w = Math.max(1, Math.round(w * scale));
	h = Math.max(1, Math.round(h * scale));
	const m = homography(q, w, h);
	if (!m) return null;

	const { data, width, height } = source;
	const out = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const px = x + 0.5;
			const py = y + 0.5;
			const z = m[6] * px + m[7] * py + 1;
			const u = Math.min(width - 1, Math.max(0, (m[0] * px + m[1] * py + m[2]) / z - 0.5));
			const v = Math.min(height - 1, Math.max(0, (m[3] * px + m[4] * py + m[5]) / z - 0.5));
			const x0 = Math.floor(u);
			const y0 = Math.floor(v);
			const x1 = Math.min(width - 1, x0 + 1);
			const y1 = Math.min(height - 1, y0 + 1);
			const a = u - x0;
			const b = v - y0;
			const target = (y * w + x) * 4;
			for (let c = 0; c < 3; c++) {
				const top = data[(y0 * width + x0) * 4 + c] * (1 - a) + data[(y0 * width + x1) * 4 + c] * a;
				const bottom = data[(y1 * width + x0) * 4 + c] * (1 - a) + data[(y1 * width + x1) * 4 + c] * a;
				out[target + c] = top * (1 - b) + bottom * b;
			}
			out[target + 3] = 255;
		}
	}
	return { data: out, width: w, height: h };
}
