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
		ink: lightness > 55 ? DARK_INK : LIGHT_INK
	};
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
