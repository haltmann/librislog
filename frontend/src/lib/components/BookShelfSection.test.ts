import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { Book, ShelfItem } from '#lib/types.js';
import BookShelfSection from './BookShelfSection.svelte';

const setFrontFacing = vi.fn();
const deleteSpine = vi.fn();
vi.mock('#lib/api.js', () => ({
	api: {
		shelf: {
			setFrontFacing: (...a: unknown[]) => setFrontFacing(...a),
			deleteSpine: (...a: unknown[]) => deleteSpine(...a)
		}
	}
}));

const book = { id: 5, title: 'Alpha', cover_url: '/api/covers/a.jpg' } as Book;
const item: ShelfItem = {
	book_id: 5, front_facing: false, spine_url: '/api/shelf/books/5/spine?v=a', spine_aspect: 0.1
};

describe('BookShelfSection', () => {
	it('offers a photo when there is none', async () => {
		const onPhoto = vi.fn();
		render(BookShelfSection, { props: { book, item: null, onChange: vi.fn(), onPhoto } });
		await fireEvent.click(screen.getByRole('button', { name: 'Photograph spines' }));
		expect(onPhoto).toHaveBeenCalledWith(book);
		expect(screen.queryByRole('button', { name: 'Remove photo' })).toBeNull();
	});

	it('turns the cover to the front and removes the photo after confirmation', async () => {
		const onChange = vi.fn();
		setFrontFacing.mockResolvedValue({ ...item, front_facing: true });
		deleteSpine.mockResolvedValue({ ...item, spine_url: null });
		render(BookShelfSection, { props: { book, item, onChange, onPhoto: vi.fn() } });

		await fireEvent.click(screen.getByRole('button', { name: 'Turn cover to the front' }));
		expect(setFrontFacing).toHaveBeenCalledWith(5, true);
		await waitFor(() => expect(onChange).toHaveBeenCalledWith({ ...item, front_facing: true }));

		await fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
		expect(deleteSpine).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Confirm?' }));
		expect(deleteSpine).toHaveBeenCalledWith(5);
	});
});
