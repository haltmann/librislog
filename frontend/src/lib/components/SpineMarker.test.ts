import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import SpineMarker from './SpineMarker.svelte';

const context = new Proxy({}, { get: () => vi.fn(), set: () => true });

function setup(single: boolean) {
	const photo = document.createElement('canvas');
	photo.width = 400;
	photo.height = 300;
	const onDone = vi.fn();
	const view = render(SpineMarker, { props: { photo, single, onDone, onCancel: vi.fn() } });
	const canvas = view.container.querySelector('canvas')!;
	canvas.setPointerCapture = vi.fn();
	return { onDone, canvas, ...view };
}

async function draw(canvas: HTMLCanvasElement, from: [number, number], to: [number, number]) {
	const at = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, pointerId: 1, pointerType: 'touch' });
	await fireEvent.pointerDown(canvas, at(from));
	await fireEvent.pointerMove(canvas, at(to));
	await fireEvent.pointerUp(canvas, at(to));
}

describe('SpineMarker', () => {
	beforeEach(() => {
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
	});
	afterEach(() => vi.restoreAllMocks());

	it('starts with one frame for a single book and cleans up on close', async () => {
		const { onDone, canvas, unmount } = setup(true);
		await fireEvent.click(screen.getByRole('button', { name: 'Use this' }));
		expect(onDone.mock.calls[0][0]).toHaveLength(1);
		unmount();
		expect(canvas.width).toBe(0);
	});

	it('draws frames, copies one to the right and ignores a mere tap', async () => {
		const { onDone, canvas } = setup(false);
		const done = screen.getByRole('button', { name: /Continue/ });
		expect(done).toBeDisabled();
		await draw(canvas, [10, 10], [11, 11]);
		expect(done).toBeDisabled();
		await draw(canvas, [10, 10], [40, 200]);
		await fireEvent.click(screen.getByRole('button', { name: 'Next book to the right' }));
		await fireEvent.click(done);
		const [first, second] = onDone.mock.calls[0][0];
		expect(second[0][0]).toBeCloseTo(first[1][0]);
	});

	it('keeps iOS from selecting while marking, but not while moving the photo', async () => {
		const { canvas } = setup(false);
		const touch = () => {
			const event = new Event('touchstart', { cancelable: true });
			canvas.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect(touch()).toBe(true);
		await fireEvent.click(screen.getByRole('button', { name: 'Move photo' }));
		expect(touch()).toBe(false);
	});
});
