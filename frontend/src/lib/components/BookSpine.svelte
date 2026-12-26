<script lang="ts">
	import type { Book, ShelfItem } from '#lib/types.js';
	import { colorsFromCover, spineLook, type SpineColors } from '#lib/utils/shelf.js';

	let {
		book,
		item,
		currentPage = 0,
		picked = false,
		label,
		onClick
	}: {
		book: Book;
		item?: ShelfItem;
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

	const size = $derived(
		front
			? 'aspect-ratio: 0.66'
			: photo && item?.spine_aspect
				? `aspect-ratio: ${item.spine_aspect}; min-width: 12px; max-width: 130px`
				: `width: ${look.width}px; background: ${colors.background}; color: ${colors.ink}; font-size: ${Math.min(17, Math.max(12, look.width * 0.42))}px`
	);
</script>

<button
	type="button"
	class="book"
	class:picked
	style="height: {look.height}%; {size}"
	title={label}
	aria-label={label}
	aria-pressed={picked || undefined}
	onclick={() => onClick(book)}
>
	{#if front}
		<img src={book.cover_url} alt="" loading="lazy" class="front" />
	{:else if photo}
		<img src={photo} alt="" loading="lazy" />
	{:else}
		<span class="text">
			<b>{book.title}</b>
			{#if look.width > 24}<span>{surname}</span>{/if}
		</span>
	{/if}
	{#if progress > 0}
		<span class="progress-line" style="width: {progress}%"></span>
	{/if}
</button>

<style>
	.book {
		position: relative;
		display: block;
		overflow: hidden;
		cursor: pointer;
		border-radius: 2px 2px 0 0;
		box-shadow:
			inset 1px 0 0 #ffffff30,
			inset -2px 0 3px #00000038;
		transition: transform 0.15s;
	}
	.book:hover,
	.book:focus-visible {
		transform: translateY(-8px);
		z-index: 2;
	}
	.book:focus-visible {
		outline: 3px solid var(--color-primary, currentColor);
		outline-offset: 2px;
	}
	.book.picked {
		transform: translateY(-14px);
		outline: 3px solid var(--color-primary, currentColor);
	}
	img {
		width: 100%;
		height: 100%;
		object-fit: fill;
	}
	img.front {
		object-fit: cover;
	}
	/* Bottom to top, as on most German and French spines. */
	.text {
		position: absolute;
		inset: 10px 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		writing-mode: vertical-rl;
		transform: rotate(180deg);
		white-space: nowrap;
		overflow: hidden;
		line-height: 1.1;
		font-family: 'EB Garamond', Garamond, Georgia, serif;
	}
	.text b {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.text span {
		font-size: 0.78em;
		opacity: 0.85;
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
