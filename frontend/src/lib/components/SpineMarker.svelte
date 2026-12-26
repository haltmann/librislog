<script lang="ts">
	import { onMount } from 'svelte';
	import { _ } from '#lib/i18n/index.js';
	import { centre, distance, insideQuad, orderQuad, type Point, type Quad } from '#lib/utils/quad.js';

	let {
		photo,
		single = false,
		onDone,
		onCancel
	}: {
		photo: HTMLCanvasElement;
		/** Mark exactly one spine, starting with a frame in the middle. */
		single?: boolean;
		onDone: (quads: Quad[]) => void;
		onCancel: () => void;
	} = $props();

	type Drag =
		| { kind: 'corner'; index: number }
		| { kind: 'move'; last: Point }
		| { kind: 'new'; start: Point };

	let quads = $state.raw<Quad[]>([]);
	let selected = $state(-1);
	let zoom = $state(1);
	let panning = $state(false);
	let stage: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let base = 1;
	let drag: Drag | null = null;
	// iOS limits the memory of all canvases together, and the photo is one of them.
	const MAX_CANVAS_EDGE = 3000;

	const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
	const replace = (index: number, quad: Quad) => {
		quads = quads.map((old, i) => (i === index ? quad : old));
	};

	function paint() {
		const context = canvas?.getContext('2d');
		if (!context) return;
		const scale = canvas.width / photo.width;
		const unit = canvas.width / (canvas.clientWidth || canvas.width);
		context.drawImage(photo, 0, 0, canvas.width, canvas.height);
		quads.forEach((quad, i) => {
			const corners = orderQuad(quad).map(([x, y]) => [x * scale, y * scale]);
			const active = i === selected;
			context.beginPath();
			corners.forEach(([x, y], j) => (j ? context.lineTo(x, y) : context.moveTo(x, y)));
			context.closePath();
			context.fillStyle = active ? '#ffd24a44' : '#4aa3ff33';
			context.strokeStyle = active ? '#ffd24a' : '#4aa3ff';
			context.lineWidth = 2.5 * unit;
			context.fill();
			context.stroke();
			if (active) {
				for (const [x, y] of corners) {
					context.beginPath();
					context.arc(x, y, 9 * unit, 0, 7);
					context.fillStyle = '#ffd24a';
					context.fill();
					context.strokeStyle = '#000';
					context.lineWidth = unit;
					context.stroke();
				}
			}
			const [cx, cy] = centre(quad);
			context.font = `600 ${15 * unit}px sans-serif`;
			context.textAlign = 'center';
			context.lineWidth = 4 * unit;
			context.strokeStyle = '#000';
			context.strokeText(String(i + 1), cx * scale, cy * scale);
			context.fillStyle = '#fff';
			context.fillText(String(i + 1), cx * scale, cy * scale);
		});
	}

	/** Fit the canvas to the stage and the zoom level, keeping the middle in view. */
	function resize() {
		if (!canvas || !stage) return;
		const middleX = (stage.scrollLeft + stage.clientWidth / 2) / (canvas.clientWidth || 1);
		const middleY = (stage.scrollTop + stage.clientHeight / 2) / (canvas.clientHeight || 1);
		base = Math.min((stage.clientWidth || 300) / photo.width, (stage.clientHeight || 400) / photo.height);
		const width = photo.width * base * zoom;
		const height = photo.height * base * zoom;
		const density = Math.min(window.devicePixelRatio || 1, 2, MAX_CANVAS_EDGE / Math.max(width, height));
		canvas.width = Math.round(width * density);
		canvas.height = Math.round(height * density);
		canvas.style.width = `${width}px`;
		canvas.style.height = `${height}px`;
		stage.scrollLeft = middleX * width - stage.clientWidth / 2;
		stage.scrollTop = middleY * height - stage.clientHeight / 2;
		paint();
	}

	onMount(() => {
		if (single) {
			const [w, h] = [photo.width, photo.height];
			quads = [[[w * 0.35, h * 0.1], [w * 0.65, h * 0.1], [w * 0.65, h * 0.9], [w * 0.35, h * 0.9]]];
			selected = 0;
		}
		resize();
		// Keeps iOS from showing its magnifier or a selection while a corner is dragged.
		// Svelte attaches touch handlers as passive ones, which could not prevent it.
		const onTouch = (event: TouchEvent) => {
			if (!panning) event.preventDefault();
		};
		const surface = canvas;
		surface.addEventListener('touchstart', onTouch, { passive: false });
		window.addEventListener('resize', resize);
		return () => {
			window.removeEventListener('resize', resize);
			// Safari frees canvas memory late unless the canvas is emptied.
			surface.width = surface.height = 0;
		};
	});

	$effect(() => {
		void quads;
		void selected;
		paint();
	});

	function pointAt(event: PointerEvent): Point {
		const box = canvas.getBoundingClientRect();
		return [
			clamp((event.clientX - box.left) / (base * zoom), photo.width),
			clamp((event.clientY - box.top) / (base * zoom), photo.height)
		];
	}

	function onPointerDown(event: PointerEvent) {
		if (panning || drag) return;
		event.preventDefault();
		const point = pointAt(event);
		const reach = (event.pointerType === 'touch' ? 26 : 14) / (base * zoom);
		if (selected >= 0) {
			const distances = quads[selected].map((corner) => distance(corner, point));
			const nearest = distances.indexOf(Math.min(...distances));
			if (distances[nearest] < reach) drag = { kind: 'corner', index: nearest };
		}
		if (!drag) {
			const hit = quads.findLastIndex((quad) => insideQuad(point, quad));
			if (hit >= 0) {
				selected = hit;
				drag = { kind: 'move', last: point };
			} else if (single) {
				return;
			} else {
				quads = [...quads, [point, point, point, point]];
				selected = quads.length - 1;
				drag = { kind: 'new', start: point };
			}
		}
		canvas.setPointerCapture(event.pointerId);
	}

	function onPointerMove(event: PointerEvent) {
		if (!drag) return;
		const point = pointAt(event);
		if (drag.kind === 'corner') {
			const index = drag.index;
			replace(selected, quads[selected].map((c, i) => (i === index ? point : c)) as Quad);
		} else if (drag.kind === 'new') {
			const [x, y] = drag.start;
			replace(selected, [drag.start, [point[0], y], point, [x, point[1]]]);
		} else {
			const [dx, dy] = [point[0] - drag.last[0], point[1] - drag.last[1]];
			drag.last = point;
			replace(
				selected,
				quads[selected].map(([x, y]) => [clamp(x + dx, photo.width), clamp(y + dy, photo.height)]) as Quad
			);
		}
	}

	function onPointerUp() {
		if (drag?.kind === 'new') {
			// A mere tap must not leave an invisible frame behind.
			const [a, b, , d] = quads[selected];
			if (Math.min(distance(a, b), distance(a, d)) * base * zoom < 6) removeSelected();
		}
		drag = null;
	}

	function removeSelected() {
		quads = quads.filter((_quad, i) => i !== selected);
		selected = -1;
	}

	/** Copy the selected frame to the right, where the next book usually stands. */
	const nextFrame = $derived.by(() => {
		if (single || selected < 0 || !quads[selected]) return null;
		const [tl, tr, br, bl] = orderQuad(quads[selected]);
		const dx = (tr[0] - tl[0] + br[0] - bl[0]) / 2;
		const moved = [tl, tr, br, bl].map(([x, y]) => [clamp(x + dx, photo.width), y]) as Quad;
		return distance(moved[0], moved[1]) < 5 ? null : moved;
	});

	function addNext() {
		if (!nextFrame) return;
		quads = [...quads, nextFrame];
		selected = quads.length - 1;
	}
</script>

<p class="text-sm text-base-content/70">{single ? $_('shelf.markOneHint') : $_('shelf.markManyHint')}</p>
<div class="flex flex-wrap items-center gap-3 my-2">
	<label class="flex items-center gap-2 text-sm flex-1 min-w-48">
		<span>{$_('shelf.zoom')}</span>
		<input
			type="range"
			class="range range-xs flex-1"
			min="1"
			max="6"
			step="0.1"
			bind:value={zoom}
			oninput={() => resize()}
		/>
	</label>
	<button
		type="button"
		class="btn btn-sm {panning ? 'btn-primary' : 'btn-outline'}"
		aria-pressed={panning}
		onclick={() => (panning = !panning)}
	>{$_('shelf.panPhoto')}</button>
</div>
<div bind:this={stage} class="overflow-auto rounded-lg bg-base-200" style="height: min(58dvh, 640px)">
	<canvas
		bind:this={canvas}
		class="block max-w-none select-none {panning ? '' : 'touch-none cursor-crosshair'}"
		style="-webkit-touch-callout: none"
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={onPointerUp}
	></canvas>
</div>
<div class="flex flex-wrap gap-2 mt-4">
	<button type="button" class="btn btn-primary btn-sm" disabled={!quads.length} onclick={() => onDone(quads)}>
		{single ? $_('shelf.useFrame') : $_('shelf.useFrames', { values: { count: quads.length } })}
	</button>
	{#if !single && selected >= 0}
		<button type="button" class="btn btn-outline btn-sm" disabled={!nextFrame} onclick={addNext}>{$_('shelf.nextFrame')}</button>
		<button type="button" class="btn btn-ghost btn-sm" onclick={removeSelected}>{$_('shelf.deleteFrame')}</button>
	{/if}
	<button type="button" class="btn btn-ghost btn-sm" onclick={onCancel}>{$_('common.cancel')}</button>
</div>
