import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { Book } from '#lib/types.js';
import SpinePhotoModal from './SpinePhotoModal.svelte';

const list = vi.fn();
const shelfList = vi.fn();
const uploadSpine = vi.fn();
const move = vi.fn();
vi.mock('#lib/api.js', () => ({
	api: {
		books: { list: (...a: unknown[]) => list(...a) },
		shelf: {
			list: () => shelfList(),
			uploadSpine: (...a: unknown[]) => uploadSpine(...a),
			move: (...a: unknown[]) => move(...a)
		}
	}
}));
vi.mock('./SpineMarker.svelte', async () => ({
	default: (await import('#lib/test/mocks/SpineMarkerStub.svelte')).default
}));

const book = (id: number, title: string) =>
	({ id, title, author: 'Jane Tester', authors: ['Jane Tester'], cover_url: null }) as Book;

// happy-dom has neither image decoding nor a 2d context.
const context = {
	drawImage: vi.fn(), translate: vi.fn(), rotate: vi.fn(), putImageData: vi.fn(),
	getImageData: (_x: number, _y: number, width: number, height: number) => ({
		data: new Uint8ClampedArray(width * height * 4), width, height
	}),
	createImageData: (width: number, height: number) => ({
		data: new Uint8ClampedArray(width * height * 4), width, height
	})
};

async function takePhoto() {
	const input = screen.getByTestId('spine-file');
	await fireEvent.change(input, { target: { files: [new File(['x'], 'shelf.jpg', { type: 'image/jpeg' })] } });
	await fireEvent.click(await screen.findByRole('button', { name: 'marker-done' }));
}

describe('SpinePhotoModal', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		list.mockResolvedValue({ books: [book(1, 'Alpha'), book(2, 'Beta')], total: 2 });
		shelfList.mockResolvedValue([
			{ book_id: 1, front_facing: false, spine_url: '/api/shelf/books/1/spine?v=a', spine_aspect: 0.1 },
			{ book_id: 2, front_facing: false, spine_url: null, spine_aspect: null }
		]);
		uploadSpine.mockResolvedValue({});
		move.mockResolvedValue([]);
		vi.stubGlobal('Image', class {
			naturalWidth = 100;
			naturalHeight = 60;
			onload = () => {};
			set src(_url: string) {
				queueMicrotask(() => this.onload());
			}
		});
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
		vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,');
		vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['jpeg'])));
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('assigns several spines of one photo and keeps their order', async () => {
		const onSaved = vi.fn();
		render(SpinePhotoModal, { props: { open: true, onSaved } });
		await takePhoto();

		// Books that already have a photo are listed last.
		await fireEvent.click(screen.getAllByRole('button', { name: 'Assign book' })[0]);
		await screen.findByText('Alpha');
		const offered = screen.getAllByRole('listitem').map((li) => li.textContent);
		expect(offered[0]).toContain('Beta');
		expect(offered[1]).toContain('already has a photo');
		await fireEvent.click(screen.getByText('Beta'));

		// A book can only be assigned once.
		await fireEvent.click(screen.getByRole('button', { name: 'Assign book' }));
		expect(screen.queryByText('Beta')).toBeNull();
		await fireEvent.click(screen.getByText('Alpha'));

		await fireEvent.click(screen.getByRole('checkbox'));
		await fireEvent.click(screen.getByRole('button', { name: /Save/ }));
		await waitFor(() => expect(onSaved).toHaveBeenCalled());
		expect(uploadSpine.mock.calls.map((call) => call[0])).toEqual([2, 1]);
		expect(move.mock.calls).toEqual([[2, 1]]);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('keeps spines whose upload failed', async () => {
		uploadSpine.mockRejectedValue(new Error('offline'));
		const onSaved = vi.fn();
		render(SpinePhotoModal, { props: { open: true, book: book(7, 'Single'), onSaved } });
		await takePhoto();
		await fireEvent.click(screen.getByRole('button', { name: /Save/ }));
		await waitFor(() => expect(screen.getByRole('button', { name: /Save/ })).toHaveProperty('disabled', false));
		expect(onSaved).not.toHaveBeenCalled();
		expect(screen.getAllByAltText(/Cut-out spine/)).toHaveLength(2);
	});

	it('handles Escape itself and asks before discarding', async () => {
		const outer = vi.fn();
		window.addEventListener('keydown', outer);
		render(SpinePhotoModal, { props: { open: true, onSaved: vi.fn() } });
		await takePhoto();
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(outer).not.toHaveBeenCalled();
		expect(screen.getByText('Discard unsaved spines?')).toBeTruthy();
		window.removeEventListener('keydown', outer);
	});
});
