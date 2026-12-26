<script lang="ts">
	import type { Book, ShelfItem } from '#lib/types.js';
	import { api } from '#lib/api.js';
	import { _ } from '#lib/i18n/index.js';
	import { toasts } from '#lib/toasts.js';
	import { formatAuthors } from '#lib/utils/authors.js';
	import { seriesText } from '#lib/utils/series.js';
	import {
		bookSize,
		fillCompartments,
		sameSeries,
		seriesLabels,
		sortByShelf
	} from '#lib/utils/shelf.js';
	import { ArrowUpDown, Camera } from '@lucide/svelte';
	import BookSpine from './BookSpine.svelte';

	let {
		books,
		items,
		progressMap = {},
		onOpen,
		onReorder,
		onPhoto
	}: {
		books: Book[];
		items: ShelfItem[];
		progressMap?: Record<number, number>;
		onOpen: (book: Book) => void;
		onReorder: (items: ShelfItem[]) => void;
		onPhoto: () => void;
	} = $props();

	const STYLES = ['light', 'dark', 'white'] as const;
	type ShelfStyle = (typeof STYLES)[number];
	const STYLE_LABELS: Record<ShelfStyle, string> = {
		light: 'shelf.styleLight',
		dark: 'shelf.styleDark',
		white: 'shelf.styleWhite'
	};
	const MIN_TIERS = 3;

	let style = $state<ShelfStyle>(
		STYLES.find((name) => name === localStorage.getItem('shelfStyle')) ?? 'light'
	);
	function setStyle(name: ShelfStyle) {
		style = name;
		localStorage.setItem('shelfStyle', name);
	}

	let arranging = $state(false);
	let picked = $state<Book | null>(null);
	let wholeSeries = $state(false);
	let confirmSort = $state<'title' | 'author' | null>(null);
	let saving = $state(false);

	const byId = $derived(new Map(items.map((item) => [item.book_id, item])));
	const sorted = $derived(sortByShelf(books, items));
	const hasSeries = $derived(books.some((book) => book.series));
	const pickedHasMates = $derived(
		books.some((book) => picked && book.id !== picked.id && sameSeries(book, picked))
	);
	const movesSeries = $derived(wholeSeries && pickedHasMates);

	// The furniture: a wide window shows several compartments side by side, divided
	// by uprights, and the books run on from one compartment to the next.
	let measured = $state(0);
	const width = $derived(measured || 900);
	const small = $derived(width < 640);
	const row = $derived(small ? 196 : 236);
	const side = $derived(small ? 11 : 18);
	const perTier = $derived(Math.max(1, Math.round(width / 470)));
	const compartment = $derived((width - side * (perTier + 1)) / perTier);
	const PADDING = 5;

	const tiers = $derived.by(() => {
		const sizes = sorted.map((book) => bookSize(book, byId.get(book.id), row));
		let start = 0;
		const filled = fillCompartments(sizes.map((s) => s.width), compartment - 2 * PADDING).map(
			(count) => {
				const from = start;
				start += count;
				const inside = sorted.slice(from, start);
				const inSizes = sizes.slice(from, start);
				return {
					books: inside.map((book, i) => ({ book, ...inSizes[i] })),
					labels: seriesLabels(inside, inSizes.map((s) => s.width))
				};
			}
		);
		const count = Math.max(MIN_TIERS, Math.ceil(filled.length / perTier));
		return Array.from({ length: count }, (_, tier) =>
			Array.from(
				{ length: perTier },
				(_, bay) => filled[tier * perTier + bay] ?? { books: [], labels: [] }
			)
		);
	});

	function label(book: Book): string {
		return [book.title, formatAuthors(book.authors, book.author), seriesText(book, $_)]
			.filter(Boolean)
			.join(', ');
	}

	function toggleArranging() {
		arranging = !arranging;
		letGo();
	}

	function letGo() {
		picked = null;
		wholeSeries = false;
		confirmSort = null;
	}

	async function reorder(action: () => Promise<ShelfItem[]>) {
		saving = true;
		try {
			onReorder(await action());
		} catch (e: unknown) {
			toasts.add(e instanceof Error ? e.message : $_('common.saveFailed'), 'error');
		} finally {
			saving = false;
			letGo();
		}
	}

	function moveTo(before: number | null) {
		const moved = picked!.id;
		const together = movesSeries;
		void reorder(() => api.shelf.move(moved, before, together));
	}

	function handleClick(book: Book) {
		if (!arranging) {
			onOpen(book);
		} else if (saving) {
			return;
		} else if (!picked) {
			picked = book;
		} else if (picked.id === book.id) {
			letGo();
		} else {
			moveTo(book.id);
		}
	}
</script>

<div class="flex flex-wrap items-center gap-2">
	<button type="button" class="btn btn-sm btn-outline" onclick={onPhoto}>
		<Camera class="w-4 h-4" />
		{$_('shelf.photograph')}
	</button>
	<button
		type="button"
		class="btn btn-sm {arranging ? 'btn-primary' : 'btn-outline'}"
		aria-pressed={arranging}
		onclick={toggleArranging}
	>
		<ArrowUpDown class="w-4 h-4" />
		{arranging ? $_('shelf.arrangeDone') : $_('shelf.arrange')}
	</button>
	{#if arranging}
		{#if confirmSort}
			<span class="text-sm">{$_('shelf.sortWarning')}</span>
			<button
				type="button"
				class="btn btn-sm btn-warning"
				disabled={saving}
				onclick={() => reorder(() => api.shelf.arrange(confirmSort!))}
			>{$_('shelf.sortNow')}</button>
			<button type="button" class="btn btn-sm btn-ghost" onclick={() => (confirmSort = null)}>{$_('common.cancel')}</button>
		{:else if picked}
			{#if pickedHasMates}
				<div class="join">
					<button
						type="button"
						class="btn btn-sm join-item"
						class:btn-active={!wholeSeries}
						aria-pressed={!wholeSeries}
						onclick={() => (wholeSeries = false)}
					>{$_('shelf.onlyThisBook')}</button>
					<button
						type="button"
						class="btn btn-sm join-item"
						class:btn-active={wholeSeries}
						aria-pressed={wholeSeries}
						onclick={() => (wholeSeries = true)}
					>{$_('shelf.wholeSeries')}</button>
				</div>
			{/if}
			<button type="button" class="btn btn-sm btn-ghost" disabled={saving} onclick={() => moveTo(null)}>{$_('shelf.toEnd')}</button>
		{:else}
			{#if hasSeries}
				<button type="button" class="btn btn-sm btn-ghost" disabled={saving} onclick={() => reorder(() => api.shelf.arrange('series'))}>{$_('shelf.bringSeriesTogether')}</button>
			{/if}
			<button type="button" class="btn btn-sm btn-ghost" onclick={() => (confirmSort = 'author')}>{$_('shelf.sortByAuthor')}</button>
			<button type="button" class="btn btn-sm btn-ghost" onclick={() => (confirmSort = 'title')}>{$_('shelf.sortByTitle')}</button>
		{/if}
	{:else}
		<div class="ml-auto flex gap-1.5" role="group" aria-label={$_('shelf.style')}>
			{#each STYLES as name (name)}
				<button
					type="button"
					class="swatch {name}"
					aria-pressed={style === name}
					aria-label={$_(STYLE_LABELS[name])}
					title={$_(STYLE_LABELS[name])}
					onclick={() => setStyle(name)}
				></button>
			{/each}
		</div>
	{/if}
</div>
{#if arranging}
	<p class="text-sm text-base-content/70" role="status">
		{#if !picked}
			{$_('shelf.pickBook')}
		{:else if movesSeries}
			{$_('shelf.pickTargetSeries', { values: { series: picked.series ?? '' } })}
		{:else}
			{$_('shelf.pickTarget', { values: { title: picked.title } })}
		{/if}
	</p>
{/if}

<div class="bookcase {style}" style="--side: {side}px; --row: {row}px; --padding: {PADDING}px">
	<div class="cornice"></div>
	<div class="body" bind:clientWidth={measured}>
		{#each tiers as tier, t (t)}
			<div class="tier">
				{#each tier as bay, b (b)}
					<div class="bay">
						<div class="books">
							{#each bay.books as { book, width, height } (book.id)}
								<BookSpine
									{book}
									item={byId.get(book.id)}
									{width}
									{height}
									currentPage={progressMap[book.id] ?? 0}
									picked={picked !== null &&
										(picked.id === book.id || (movesSeries && sameSeries(picked, book)))}
									label={label(book)}
									onClick={handleClick}
								/>
							{/each}
						</div>
						<div class="board">
							{#each bay.labels as { name, left, width } (left)}
								<span class="plate" style="left: {left + width / 2 + PADDING}px; max-width: {width - 4}px" title={name}>{name}</span>
							{/each}
						</div>
					</div>
				{/each}
			</div>
		{/each}
	</div>
	<div class="plinth"></div>
</div>

<style>
	.light {
		--wood: #e3bd8b;
		--back: #c79d69;
		--plate: linear-gradient(#f3dd9c, #c9a24c 55%, #e2c273);
	}
	.dark {
		--wood: #7d4f33;
		--back: #54331f;
		--plate: linear-gradient(#ecd28a, #b98e3a 55%, #d8b663);
	}
	.white {
		--wood: #f7f6f2;
		--back: #dfddd6;
		--plate: linear-gradient(#fdfdfd, #c9ccd0 55%, #e6e8ea);
	}
	.bookcase {
		/* The grain is a grey picture that takes on the colour of the wood. */
		--grain-v: url('../assets/wood-v.webp');
		--grain-h: url('../assets/wood-h.webp');
		margin-inline: 6px;
		filter: drop-shadow(0 14px 14px #0004);
	}
	/* Painted, so there is no grain to see. */
	.bookcase.white {
		--grain-v: linear-gradient(#fff, #fff);
		--grain-h: linear-gradient(#fff, #fff);
	}
	.cornice,
	.plinth,
	.body,
	.bay,
	.board {
		background-blend-mode: normal, multiply;
		background-size: auto, 512px;
	}
	.cornice,
	.plinth,
	.board {
		background-color: var(--wood);
		background-size: auto, 640px;
	}
	.cornice {
		height: 20px;
		margin-inline: -6px;
		border-radius: 3px 3px 1px 1px;
		background-image: linear-gradient(#fff6, #fff0 3px, #fff0 12px, #0003 13px, #0000 15px, #0004), var(--grain-h);
	}
	.body {
		padding-inline: var(--side);
		background-color: var(--wood);
		background-image: linear-gradient(to right, #fff3, #fff0 3px, #fff0 calc(100% - 4px), #0004), var(--grain-v);
		background-size: auto, 256px;
	}
	.plinth {
		height: 26px;
		margin-inline: -3px;
		border-radius: 0 0 2px 2px;
		background-image: linear-gradient(#0006, #0000 5px, #fff2 6px, #fff0 9px, #0000 60%, #0004), var(--grain-h);
	}
	.tier {
		display: flex;
		gap: var(--side);
	}
	.bay {
		flex: 1 1 0;
		min-width: 0;
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		height: calc(var(--row) + 50px);
		background-color: var(--back);
		/* Shade under the board above and next to the uprights. */
		background-image: linear-gradient(to bottom, #000a, #0005 14px, #0002 52px, #0000 110px),
			linear-gradient(to right, #0007, #0002 10px, #0000 34px, #0000 calc(100% - 30px), #0002 calc(100% - 8px), #0005),
			var(--grain-v);
		background-blend-mode: normal, normal, multiply;
		background-size: auto, auto, 380px;
		box-shadow:
			-1px 0 0 #0005,
			1px 0 0 #fff5;
	}
	.white .bay {
		background-image: linear-gradient(to bottom, #0005, #0002 14px, #0001 52px, #0000 110px),
			linear-gradient(to right, #0003, #0001 10px, #0000 34px, #0000 calc(100% - 30px), #0001 calc(100% - 8px), #0002),
			var(--grain-v);
	}
	/* The books stand on the board's upper side, a bit behind its front edge. */
	.books {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: flex-end;
		height: var(--row);
		padding-inline: var(--padding);
		margin-bottom: -7px;
	}
	.board {
		position: relative;
		flex: none;
		height: 32px;
		/* 11px upper side, then the front edge. */
		background-image: linear-gradient(
				#0009,
				#0004 5px,
				#0001 10px,
				#fff9 11px,
				#fff3 13px,
				#fff0 16px,
				#0000 27px,
				#0005
			),
			var(--grain-h);
		box-shadow: 0 1px 0 #0008;
	}
	.white .board {
		background-image: linear-gradient(#0005, #0002 5px, #0001 10px, #fff 11px, #fff0 16px, #0000 27px, #0002), var(--grain-h);
		box-shadow: 0 1px 0 #0004;
	}
	.plate {
		position: absolute;
		top: 13px;
		transform: translateX(-50%);
		padding: 0 7px;
		border-radius: 2px;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font: 600 11px/15px 'EB Garamond', Garamond, Georgia, serif;
		letter-spacing: 0.02em;
		color: #2c2110;
		background: var(--plate);
		box-shadow:
			0 1px 2px #0008,
			inset 0 1px 0 #fff8;
	}
	.swatch {
		width: 1.75rem;
		height: 1.75rem;
		border-radius: 50%;
		border: 2px solid var(--color-base-100, #fff);
		background: var(--wood);
		box-shadow: 0 0 0 1px color-mix(in oklab, currentColor 35%, transparent);
		cursor: pointer;
	}
	.swatch[aria-pressed='true'] {
		box-shadow: 0 0 0 2px var(--color-primary, currentColor);
	}
</style>
