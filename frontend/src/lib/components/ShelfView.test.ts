import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { Book, ShelfItem } from '#lib/types.js';
import ShelfView from './ShelfView.svelte';

const move = vi.fn();
const arrange = vi.fn();
vi.mock('#lib/api.js', () => ({
	api: {
		shelf: { move: (...a: unknown[]) => move(...a), arrange: (...a: unknown[]) => arrange(...a) }
	}
}));

const book = (id: number, title: string, extra: Partial<Book> = {}) =>
	({
		id, title, author: 'Jane Tester', authors: ['Jane Tester'], cover_url: null, page_count: 200,
		reading_status: 'want_to_read', ...extra
	}) as Book;
const item = (book_id: number, extra: Partial<ShelfItem> = {}): ShelfItem => ({
	book_id, front_facing: false, spine_url: null, spine_aspect: null, ...extra
});

function setup(props: Partial<Parameters<typeof render>[1]> = {}) {
	const callbacks = { onOpen: vi.fn(), onReorder: vi.fn(), onPhoto: vi.fn() };
	const view = render(ShelfView, {
		props: {
			books: [book(1, 'Alpha'), book(2, 'Beta'), book(3, 'Gamma')],
			items: [item(3), item(1), item(2)],
			...callbacks,
			...props
		}
	});
	return { ...callbacks, ...view };
}
const spine = (title: string) => screen.getByRole('button', { name: `${title}, Jane Tester` });

describe('ShelfView', () => {
	beforeEach(() => {
		move.mockReset();
		arrange.mockReset();
		localStorage.clear();
	});

	it('shows the books in shelf order and opens one on click', async () => {
		const { onOpen } = setup();
		const titles = screen.getAllByRole('button', { name: /Jane Tester/ }).map((b) => b.title);
		expect(titles).toEqual(['Gamma, Jane Tester', 'Alpha, Jane Tester', 'Beta, Jane Tester']);
		await fireEvent.click(spine('Alpha'));
		expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
	});

	it('shows photo, front cover and generated spine', () => {
		setup({
			books: [
				book(1, 'Photo', { cover_url: '/api/covers/1.jpg' }),
				book(2, 'Front', { cover_url: '/api/covers/2.jpg' }),
				book(3, 'Plain')
			],
			items: [
				item(1, { spine_url: '/api/shelf/books/1/spine?v=a', spine_aspect: 0.1 }),
				item(2, { spine_url: '/api/shelf/books/2/spine?v=b', spine_aspect: 0.1, front_facing: true }),
				item(3)
			]
		} as never);
		expect(spine('Photo').querySelector('img')?.getAttribute('src')).toBe('/api/shelf/books/1/spine?v=a');
		expect(spine('Front').querySelector('img')?.getAttribute('src')).toBe('/api/covers/2.jpg');
		expect(spine('Plain').querySelector('img')).toBeNull();
		expect(spine('Plain').textContent).toContain('Tester');
	});

	it('shows reading progress only for books being read', () => {
		setup({
			books: [book(1, 'Reading', { reading_status: 'currently_reading' }), book(2, 'Waiting')],
			progressMap: { 1: 50, 2: 50 }
		} as never);
		expect(spine('Reading').querySelector<HTMLElement>('.progress-line')?.style.width).toBe('25%');
		expect(spine('Waiting').querySelector('.progress-line')).toBeNull();
	});

	it('moves a book before another one with two taps', async () => {
		const next = [item(1), item(3), item(2)];
		move.mockResolvedValue(next);
		const { onReorder, onOpen } = setup();
		await fireEvent.click(screen.getByRole('button', { name: 'Rearrange' }));
		await fireEvent.click(spine('Alpha'));
		expect(screen.getByRole('status').textContent).toContain('Alpha');
		await fireEvent.click(spine('Gamma'));
		expect(move).toHaveBeenCalledWith(1, 3, false);
		await waitFor(() => expect(onReorder).toHaveBeenCalledWith(next));
		expect(onOpen).not.toHaveBeenCalled();
	});

	it('moves a book to the end and lets go of a book tapped twice', async () => {
		move.mockResolvedValue([]);
		setup();
		await fireEvent.click(screen.getByRole('button', { name: 'Rearrange' }));
		await fireEvent.click(spine('Alpha'));
		await fireEvent.click(spine('Alpha'));
		expect(screen.queryByRole('button', { name: 'Move to the end' })).toBeNull();
		await fireEvent.click(spine('Gamma'));
		await fireEvent.click(screen.getByRole('button', { name: 'Move to the end' }));
		expect(move).toHaveBeenCalledWith(3, null, false);
	});

	it('asks before sorting replaces the own order', async () => {
		arrange.mockResolvedValue([]);
		setup();
		await fireEvent.click(screen.getByRole('button', { name: 'Rearrange' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Arrange by author' }));
		expect(arrange).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Arrange now' }));
		expect(arrange).toHaveBeenCalledWith('author');
	});

	const saga = (id: number, title: string, series_position: number) =>
		book(id, title, { series: 'Saga', series_position });

	it('puts a name plate below a series and the volume on the spine', () => {
		setup({ books: [saga(1, 'Saga 1: Fire', 1), saga(2, 'Ice', 2), book(3, 'Other')], items: [item(1), item(2), item(3)] } as never);
		expect(screen.getAllByTitle('Saga')).toHaveLength(1);
		const fire = screen.getByRole('button', { name: 'Saga 1: Fire, Jane Tester, Saga, volume 1' });
		expect(fire.querySelector('b')?.textContent).toBe('Fire');
		expect(fire.querySelector('.volume')?.textContent).toBe('1');
		expect(spine('Other').querySelector('.volume')).toBeNull();
	});

	it('moves a whole series', async () => {
		move.mockResolvedValue([]);
		setup({ books: [book(3, 'Other'), saga(1, 'Fire', 1), saga(2, 'Ice', 2)], items: [item(3), item(1), item(2)] } as never);
		await fireEvent.click(screen.getByRole('button', { name: 'Rearrange' }));
		await fireEvent.click(screen.getByRole('button', { name: /^Fire/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Whole series' }));
		expect(screen.getByRole('status').textContent).toContain('Saga');
		expect(screen.getByRole('button', { name: /^Ice/ })).toHaveClass('picked');
		await fireEvent.click(spine('Other'));
		expect(move).toHaveBeenCalledWith(1, 3, true);
	});

	it('brings series together, and offers it only when there are any', async () => {
		arrange.mockResolvedValue([]);
		const { unmount } = setup();
		await fireEvent.click(screen.getByRole('button', { name: 'Rearrange' }));
		expect(screen.queryByRole('button', { name: 'Bring series together' })).toBeNull();
		unmount();
		setup({ books: [saga(1, 'Fire', 1)], items: [item(1)] } as never);
		await fireEvent.click(screen.getByRole('button', { name: 'Rearrange' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Bring series together' }));
		expect(arrange).toHaveBeenCalledWith('series');
	});

	it('remembers the style of the bookcase', async () => {
		const { unmount } = setup();
		await fireEvent.click(screen.getByRole('button', { name: 'Dark wood' }));
		unmount();
		const { container } = setup();
		expect(container.querySelector('.bookcase')).toHaveClass('dark');
	});
});
