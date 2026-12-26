import { describe, expect, it } from 'vitest';
import type { Book, ShelfItem } from '#lib/types.js';
import { averageColors, colorsFromCover, sortByShelf, spineLook } from './shelf.js';

const book = (id: number, extra: Partial<Book> = {}) =>
	({ id, title: `Book ${id}`, authors: ['Jane Tester'], page_count: 300, ...extra }) as Book;
const item = (book_id: number) => ({ book_id }) as ShelfItem;

describe('shelf helpers', () => {
	it('gives the same book the same look and thick books a wider spine', () => {
		expect(spineLook(book(1))).toEqual(spineLook(book(1)));
		expect(spineLook(book(1, { page_count: 900 })).width).toBe(64);
		expect(spineLook(book(1, { page_count: 20 })).width).toBe(22);
		for (let id = 0; id < 200; id++) {
			const { height } = spineLook(book(id));
			expect(height).toBeGreaterThanOrEqual(76);
			expect(height).toBeLessThan(97);
		}
	});

	it('sorts by shelf order with unknown books at the end', () => {
		const sorted = sortByShelf([book(9), book(1), book(2), book(8)], [item(2), item(1)]);
		expect(sorted.map((b) => b.id)).toEqual([2, 1, 9, 8]);
	});

	it('picks readable ink for light and dark covers', () => {
		expect(averageColors(new Uint8ClampedArray([255, 255, 255, 255])).ink).toBe('#221c15');
		expect(averageColors(new Uint8ClampedArray([20, 20, 60, 255])).ink).toBe('#f6eee0');
	});

	it('does not read colours from foreign covers', async () => {
		expect(await colorsFromCover('https://example.com/a.jpg')).toBeNull();
		expect(await colorsFromCover(null)).toBeNull();
	});
});
