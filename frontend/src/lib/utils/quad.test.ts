import { describe, expect, it } from 'vitest';
import { homography, insideQuad, orderQuad, straighten, type Point, type Quad } from './quad.js';

// A spine tilted by 12 degrees: 40 × 200, upper half red, lower half blue, on grey.
const W = 400;
const H = 300;
const angle = (12 * Math.PI) / 180;
const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
const data = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) {
	for (let x = 0; x < W; x++) {
		const dx = x + 0.5 - 200;
		const dy = y + 0.5 - 150;
		const u = dx * cos + dy * sin;
		const v = -dx * sin + dy * cos;
		const inside = Math.abs(u) < 20 && Math.abs(v) < 100;
		data.set(inside ? (v < 0 ? [200, 0, 0, 255] : [0, 0, 200, 255]) : [120, 120, 120, 255], (y * W + x) * 4);
	}
}
const corner = (u: number, v: number): Point => [200 + u * cos - v * sin, 150 + u * sin + v * cos];
const shuffled: Quad = [corner(20, 100), corner(-20, -100), corner(-20, 100), corner(20, -100)];

describe('quad geometry', () => {
	it('sorts corners clockwise from the top left', () => {
		expect(orderQuad([[9, 9], [0, 0], [0, 9], [9, 0]])).toEqual([[0, 0], [9, 0], [9, 9], [0, 9]]);
	});

	it('straightens a tilted spine without picking up the background', () => {
		const result = straighten({ data, width: W, height: H }, shuffled)!;
		expect([result.width, result.height]).toEqual([40, 200]);
		const pixel = (x: number, y: number) => [...result.data.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 3)];
		for (const x of [2, 20, 37]) {
			expect(pixel(x, 5)).toEqual([200, 0, 0]);
			expect(pixel(x, 194)).toEqual([0, 0, 200]);
		}
	});

	it('stands up a book that lies flat and respects the size limit', () => {
		const flat: Quad = [[100, 100], [300, 100], [300, 140], [100, 140]];
		const result = straighten({ data, width: W, height: H }, flat, 100)!;
		expect([result.width, result.height]).toEqual([20, 100]);
	});

	it('knows what lies inside', () => {
		expect(insideQuad([200, 150], shuffled)).toBe(true);
		expect(insideQuad([100, 150], shuffled)).toBe(false);
	});

	it('rejects a degenerate quad', () => {
		expect(homography([[1, 1], [1, 1], [1, 1], [1, 1]], 10, 10)).toBeNull();
	});
});
