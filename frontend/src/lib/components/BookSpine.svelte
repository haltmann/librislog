<script lang="ts">
	import type { Book, ShelfItem } from '#lib/types.js';
	import { colorsFromCover, fitTitle, spineLook, spineTitle, type SpineColors } from '#lib/utils/shelf.js';

	let {
		book,
		item,
		width,
		height,
		currentPage = 0,
		picked = false,
		label,
		onClick
	}: {
		book: Book;
		item?: ShelfItem;
		width: number;
		height: number;
		currentPage?: number;
		picked?: boolean;
		label: string;
		onClick: (book: Book) => void;
	} = $props();

	const look = $derived(spineLook(book));
	const front = $derived(Boolean(item?.front_facing && book.cover_url));
	const photo = $derived(front ? null : (item?.spine_url ?? null));
	const surname = $derived((book.authors?.[0] ?? book.author ?? '').trim().split(' ').at(-1));
	const progress = $derived(
		book.reading_status === 'currently_reading' && book.page_count
			? Math.min(100, (currentPage / book.page_count) * 100)
			: 0
	);

	let coverColors = $state<SpineColors | null>(null);
	$effect(() => {
		const url = book.cover_url;
		coverColors = null;
		if (front || photo) return;
		let current = true;
		void colorsFromCover(url).then((colors) => {
			if (current) coverColors = colors;
		});
		return () => (current = false);
	});
	const colors = $derived(coverColors ?? look);
	const plain = $derived(!front && !photo);
	const volume = $derived(plain && book.series ? (book.series_position ?? null) : null);

	const title = $derived(spineTitle(book));
	const textLength = $derived(height - (volume === null ? 30 : 52));
	const surnameLength = $derived(width > 24 ? (surname?.length ?? 0) * 6 + 8 : 0);
	const fit = $derived(fitTitle(title, textLength - surnameLength, width));

	// Fixed pixels instead of `aspect-ratio` with percentage heights, which Safari
	// resolves unreliably inside flex containers.
	const style = $derived(
		`width: ${width}px; height: ${height}px;` +
			(plain
				? ` background-color: ${colors.background}; color: ${colors.ink}; font-size: ${fit.size}px`
				: '')
	);
</script>

<button
	type="button"
	class="book"
	class:picked
	class:plain
	class:front
	class:banded={plain && look.banded}
	{style}
	title={label}
	aria-label={label}
	aria-pressed={picked || undefined}
	onclick={() => onClick(book)}
>
	{#if front}
		<img src={book.cover_url} alt="" loading="lazy" />
	{:else if photo}
		<img src={photo} alt="" loading="lazy" />
	{:else}
		<span class="text" style="width: {textLength}px; height: {width}px; top: {volume === null ? height / 2 : height / 2 - 11}px">
			<b class:wrapped={fit.lines > 1} style="-webkit-line-clamp: {fit.lines}">{title}</b>
			{#if width > 24}<span>{surname}</span>{/if}
		</span>
		{#if volume !== null}<span class="volume">{volume}</span>{/if}
	{/if}
	<span class="light"></span>
	{#if progress > 0}
		<span class="progress-line" style="width: {progress}%"></span>
	{/if}
</button>

<style>
	.book {
		position: relative;
		display: block;
		flex: none;
		overflow: hidden;
		cursor: pointer;
		border-radius: 3px 3px 1px 1px;
		box-shadow:
			0 1px 2px #0009,
			3px 0 5px -1px #0007;
		transition: transform 0.15s;
	}
	.book:focus-visible {
		transform: translateY(-8px);
		z-index: 2;
	}
	/* Touch screens would keep the last tapped book lifted. */
	@media (hover: hover) {
		.book:hover {
			transform: translateY(-8px);
			z-index: 2;
		}
	}
	.book:focus-visible {
		outline: 3px solid var(--color-primary, currentColor);
		outline-offset: 2px;
	}
	.book.picked {
		transform: translateY(-12px);
		z-index: 2;
		outline: 3px solid var(--color-primary, currentColor);
	}
	img {
		position: absolute;
		inset: 0;
		max-width: none;
		width: 100%;
		height: 100%;
		object-fit: fill;
	}
	.front img {
		object-fit: cover;
	}
	/* A spine is slightly round: light falls on it from the upper left. */
	.light {
		position: absolute;
		inset: 0;
		background: linear-gradient(
			to right,
			#00000059,
			#00000014 9%,
			#ffffff38 24%,
			#ffffff0d 48%,
			#0000001f 78%,
			#00000066
		);
	}
	.book:not(.plain) .light {
		opacity: 0.6;
	}
	.front .light {
		background: linear-gradient(to right, #0005, #fff3 2%, #0002 4%, #0000 7%);
	}
	/* Two pairs of tooled lines, as on cloth-bound books. */
	.banded::before {
		content: '';
		position: absolute;
		inset: 8px 0;
		border-block: 1px solid;
		box-shadow:
			inset 0 3px 0 -2px,
			inset 0 -3px 0 -2px;
		opacity: 0.55;
	}
	/* Bottom to top, as on most German and French spines. A rotated horizontal line
	   rather than a vertical writing mode, whose ellipsis Safari does not handle. */
	.text {
		position: absolute;
		left: 50%;
		transform: translate(-50%, -50%) rotate(-90deg);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		white-space: nowrap;
		overflow: hidden;
		line-height: 1.1;
		font-family: 'EB Garamond', Garamond, Georgia, serif;
	}
	.text b {
		min-width: 0;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* The prefixed clamp is what every browser supports, Safari included. */
	.text b.wrapped {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		white-space: normal;
	}
	.text span {
		flex: none;
		font-size: 0.78em;
		opacity: 0.85;
	}
	.volume {
		position: absolute;
		inset: auto 0 14px;
		text-align: center;
		font: 600 14px/1 'EB Garamond', Garamond, Georgia, serif;
	}
	.progress-line {
		position: absolute;
		left: 0;
		bottom: 0;
		height: 4px;
		background: #e9b949;
	}
	@media (prefers-reduced-motion: reduce) {
		.book {
			transition: none;
		}
	}
</style>
