<script lang="ts">
	import type { Book, ShelfItem } from '#lib/types.js';
	import { api } from '#lib/api.js';
	import { _ } from '#lib/i18n/index.js';
	import { toasts } from '#lib/toasts.js';
	import { formatAuthors } from '#lib/utils/authors.js';
	import { sortByShelf } from '#lib/utils/shelf.js';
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

	let arranging = $state(false);
	let picked = $state<Book | null>(null);
	let confirmSort = $state<'title' | 'author' | null>(null);
	let saving = $state(false);

	const byId = $derived(new Map(items.map((item) => [item.book_id, item])));
	const sorted = $derived(sortByShelf(books, items));

	function toggleArranging() {
		arranging = !arranging;
		picked = null;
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
			picked = null;
			confirmSort = null;
		}
	}

	function handleClick(book: Book) {
		if (!arranging) {
			onOpen(book);
		} else if (saving) {
			return;
		} else if (!picked) {
			picked = book;
		} else if (picked.id === book.id) {
			picked = null;
		} else {
			const moved = picked.id;
			void reorder(() => api.shelf.move(moved, book.id));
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
			<button
				type="button"
				class="btn btn-sm btn-ghost"
				disabled={saving}
				onclick={() => { const moved = picked!.id; void reorder(() => api.shelf.move(moved, null)); }}
			>{$_('shelf.toEnd')}</button>
		{:else}
			<button type="button" class="btn btn-sm btn-ghost" onclick={() => (confirmSort = 'author')}>{$_('shelf.sortByAuthor')}</button>
			<button type="button" class="btn btn-sm btn-ghost" onclick={() => (confirmSort = 'title')}>{$_('shelf.sortByTitle')}</button>
		{/if}
	{/if}
</div>
{#if arranging}
	<p class="text-sm text-base-content/70" role="status">
		{picked ? $_('shelf.pickTarget', { values: { title: picked.title } }) : $_('shelf.pickBook')}
	</p>
{/if}

<div class="shelf">
	{#each sorted as book (book.id)}
		<div class="cell">
			<BookSpine
				{book}
				item={byId.get(book.id)}
				currentPage={progressMap[book.id] ?? 0}
				picked={picked?.id === book.id}
				label={`${book.title}, ${formatAuthors(book.authors, book.author)}`}
				onClick={handleClick}
			/>
		</div>
	{/each}
</div>

<style>
	/* Every row has the same height, so one repeated background draws all boards. */
	.shelf {
		--row: 236px;
		--plank: 20px;
		--gap: 14px;
		--board: color-mix(in oklab, #b58f5a 55%, var(--color-base-100, #fff));
		--board-edge: color-mix(in oklab, var(--board) 72%, #000);
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		padding: 0 1rem;
		background-image: linear-gradient(
			to bottom,
			transparent var(--row),
			var(--board) var(--row),
			var(--board) calc(var(--row) + var(--plank) - 6px),
			var(--board-edge) calc(var(--row) + var(--plank) - 6px),
			var(--board-edge) calc(var(--row) + var(--plank)),
			transparent calc(var(--row) + var(--plank))
		);
		background-size: 100% calc(var(--row) + var(--plank) + var(--gap));
	}
	.cell {
		box-sizing: border-box;
		height: calc(var(--row) + var(--plank) + var(--gap));
		padding-bottom: calc(var(--plank) + var(--gap));
		display: flex;
		align-items: flex-end;
	}
	@media (max-width: 640px) {
		.shelf {
			--row: 196px;
			--plank: 16px;
			padding: 0 0.5rem;
		}
	}
</style>
