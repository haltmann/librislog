import { describe, expect, it } from 'vitest';
import type { Book, ShelfItem } from '#lib/types.js';
import {
	averageColors, bookSize, colorsFromCover, fillCompartments, fitTitle, seriesLabels, sortByShelf,
	spineLook, spineTitle
} from './shelf.js';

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

	it('measures photos and front covers by their proportions', () => {
		const cover = book(1, { cover_url: '/api/covers/1.jpg' });
		const { height } = bookSize(cover, undefined, 200);
		expect(bookSize(cover, { ...item(1), front_facing: true }, 200).width).toBe(Math.round(height * 0.66));
		const photo = { ...item(1), spine_url: '/x', spine_aspect: 0.2 };
		expect(bookSize(cover, photo, 200)).toEqual({ height, width: Math.round(height * 0.2) });
		expect(bookSize(cover, { ...photo, spine_aspect: 5 }, 200).width).toBe(130);
	});

	it('fills one compartment after the other', () => {
		expect(fillCompartments([40, 40, 40, 90, 10], 100)).toEqual([2, 1, 2]);
		expect(fillCompartments([500, 10], 100)).toEqual([1, 1]);
		expect(fillCompartments([], 100)).toEqual([]);
	});

	it('labels volumes that stand side by side', () => {
		const saga = (id: number, series = 'Saga') => book(id, { series });
		expect(seriesLabels([book(1), saga(2), saga(3, 'SAGA'), saga(4, 'Other'), saga(5)], [10, 20, 30, 40, 50])).toEqual([
			{ name: 'Saga', left: 10, width: 50 }
		]);
	});

	it('leaves out the series name when the spine shows the volume', () => {
		const title = (text: string, series_position: number | null = 2) =>
			spineTitle(book(1, { title: text, series: 'Die Tiere', series_position }));
		expect(title('Die Tiere 2: Voller Löcher!')).toBe('Voller Löcher!');
		expect(title('Die Tiere Neuausgabe 2: Licht aus')).toBe('Licht aus');
		expect(title('Die Tiere 2: Licht aus', null)).toBe('Die Tiere 2: Licht aus');
		expect(title('Die Tiere und der Wald')).toBe('Die Tiere und der Wald');
		expect(title('Die Tiere')).toBe('Die Tiere');
	});

	it('wraps long titles only on wide spines', () => {
		const long = 'A very long title that does not fit on one line';
		expect(fitTitle('Short', 150, 40).lines).toBe(1);
		expect(fitTitle(long, 150, 64).lines).toBe(3);
		expect(fitTitle(long, 150, 24)).toEqual({ size: 11, lines: 1 });
	});
});
