import type { Book, ShelfItem } from '#lib/types.js';

export interface SpineColors {
	background: string;
	ink: string;
}

export interface SpineLook extends SpineColors {
	/** Height in percent of the shelf row. */
	height: number;
	/** Width in pixels, derived from the page count. */
	width: number;
	/** Whether tooled lines decorate the spine. */
	banded: boolean;
}

const LIGHT_INK = '#f6eee0';
const DARK_INK = '#221c15';

// Hue, saturation, lightness of muted book cloth.
const CLOTH = [
	[12, 38, 36], [28, 34, 40], [42, 36, 46], [88, 18, 36], [150, 20, 30],
	[196, 28, 32], [214, 30, 38], [262, 16, 38], [334, 26, 36], [36, 14, 62]
];

function hash(text: string): number {
	let n = 5381;
	for (const char of text) n = (Math.imul(n, 33) ^ char.codePointAt(0)!) >>> 0;
	return n;
}

/** A stable look for a book without a spine photo: the same book always looks the same. */
export function spineLook(book: Book): SpineLook {
	const n = hash(book.title + (book.authors?.[0] ?? ''));
	const [hue, saturation, lightness] = CLOTH[n % CLOTH.length];
	return {
		height: 76 + ((n >>> 8) % 100) / 4.8,
		width: Math.round(Math.min(64, Math.max(22, 18 + (book.page_count || 280) / 17))),
		background: `hsl(${hue} ${saturation}% ${lightness + ((n >>> 16) % 7)}%)`,
		ink: lightness > 55 ? DARK_INK : LIGHT_INK,
		banded: ((n >>> 24) & 3) !== 0
	};
}

/** The title for a spine that also carries the volume number: "Saga 2: Fire" is just "Fire". */
export function spineTitle(book: Book): string {
	const { title, series } = book;
	if (!series || book.series_position == null) return title;
	if (!title.toLowerCase().startsWith(series.toLowerCase())) return title;
	const own = title.slice(series.length).match(/^[^:.–-]{0,14}[:.–-]\s*(\S.*)$/);
	return own ? own[1] : title;
}

/** The largest font size, and the number of lines, with which a title fits its spine. */
export function fitTitle(title: string, length: number, width: number) {
	const largest = Math.min(17, Math.max(12, width * 0.42));
	// A bold serif letter is about half as wide as it is high.
	if (title.length * largest * 0.5 <= length) return { size: largest, lines: 1 };
	for (let size = Math.floor(largest); ; size--) {
		const lines = Math.min(3, Math.max(1, Math.floor((width - 4) / (size * 1.1))));
		// Lines break between words, so a wrapped title needs more room.
		const needed = title.length * size * (lines > 1 ? 0.62 : 0.5);
		if (size <= 11 || needed <= lines * length) return { size, lines };
	}
}

/** Size in pixels of a book on a shelf whose tallest book is `row` pixels high. */
export function bookSize(book: Book, item: ShelfItem | undefined, row: number) {
	const look = spineLook(book);
	const height = Math.round((row * look.height) / 100);
	if (item?.front_facing && book.cover_url) return { height, width: Math.round(height * 0.66) };
	if (item?.spine_url) {
		const width = Math.round(height * (item.spine_aspect ?? 0.15));
		return { height, width: Math.min(130, Math.max(12, width)) };
	}
	return { height, width: look.width };
}

/** Fill compartments one after the other. Returns the number of books in each. */
export function fillCompartments(widths: number[], compartment: number): number[] {
	const counts: number[] = [];
	let used = Infinity;
	for (const width of widths) {
		if (used + width > compartment) {
			counts.push(0);
			used = 0;
		}
		counts[counts.length - 1]++;
		used += width;
	}
	return counts;
}

export interface SeriesLabel {
	name: string;
	/** Pixels from the first book of the compartment. */
	left: number;
	width: number;
}

const seriesKey = (book: Book) => book.series?.toLowerCase() ?? null;

export function sameSeries(a: Book, b: Book): boolean {
	return seriesKey(a) !== null && seriesKey(a) === seriesKey(b);
}

/** One label for every run of two or more volumes that stand side by side. */
export function seriesLabels(books: Book[], widths: number[]): SeriesLabel[] {
	const labels: SeriesLabel[] = [];
	let left = 0;
	for (let i = 0; i < books.length; ) {
		let end = i;
		let width = 0;
		do width += widths[end++];
		while (end < books.length && sameSeries(books[i], books[end]));
		if (end - i > 1) labels.push({ name: books[i].series!, left, width });
		left += width;
		i = end;
	}
	return labels;
}

/** Average colour of an image, with vivid pixels counting more than grey ones. */
export function averageColors(data: Uint8ClampedArray): SpineColors {
	const sum = [0, 0, 0];
	let total = 0;
	for (let i = 0; i < data.length; i += 4) {
		const rgb = [data[i], data[i + 1], data[i + 2]];
		const weight = 8 + Math.max(...rgb) - Math.min(...rgb);
		rgb.forEach((value, c) => (sum[c] += value * weight));
		total += weight;
	}
	const [r, g, b] = sum.map((value) => Math.round((value / total) * 0.86));
	return {
		background: `rgb(${r} ${g} ${b})`,
		ink: r * 0.3 + g * 0.59 + b * 0.11 < 135 ? LIGHT_INK : DARK_INK
	};
}

const coverColors = new Map<string, Promise<SpineColors | null>>();

/** Spine colour taken from the cover. Only for covers stored in LibrisLog itself. */
export function colorsFromCover(url: string | null): Promise<SpineColors | null> {
	if (!url?.startsWith('/api/covers/')) return Promise.resolve(null);
	let colors = coverColors.get(url);
	if (!colors) {
		colors = new Promise((resolve) => {
			const image = new Image();
			image.onerror = () => resolve(null);
			image.onload = () => {
				const canvas = document.createElement('canvas');
				canvas.width = canvas.height = 12;
				const context = canvas.getContext('2d');
				if (!context) return resolve(null);
				context.drawImage(image, 0, 0, 12, 12);
				resolve(averageColors(context.getImageData(0, 0, 12, 12).data));
			};
			image.src = url;
		});
		coverColors.set(url, colors);
	}
	return colors;
}

/** Books in shelf order. Books the shelf does not know yet stand at the end. */
export function sortByShelf(books: Book[], items: ShelfItem[]): Book[] {
	const position = new Map(items.map((item, index) => [item.book_id, index]));
	return [...books].sort(
		(a, b) => (position.get(a.id) ?? items.length) - (position.get(b.id) ?? items.length)
	);
}
