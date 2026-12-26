<script lang="ts">
	import type { Book, ShelfItem } from '#lib/types.js';
	import { api } from '#lib/api.js';
	import { _ } from '#lib/i18n/index.js';
	import { toasts } from '#lib/toasts.js';
	import { Camera } from '@lucide/svelte';

	let {
		book,
		item,
		onChange,
		onPhoto
	}: {
		book: Book;
		item: ShelfItem | null;
		onChange: (item: ShelfItem) => void;
		onPhoto: (book: Book) => void;
	} = $props();

	let busy = $state(false);
	let confirmRemove = $state(false);

	async function run(action: () => Promise<ShelfItem>) {
		busy = true;
		try {
			onChange(await action());
		} catch (e: unknown) {
			toasts.add(e instanceof Error ? e.message : $_('common.saveFailed'), 'error');
		} finally {
			busy = false;
			confirmRemove = false;
		}
	}
</script>

<div class="border-t border-base-200 pt-4">
	<div class="text-xs text-base-content/60 mb-2">{$_('shelf.onShelf')}</div>
	<div class="flex gap-3 items-start">
		{#if item?.spine_url}
			<img
				src={item.spine_url}
				alt={$_('shelf.spineOf', { values: { title: book.title } })}
				class="h-40 max-w-20 object-contain rounded-sm shrink-0"
			/>
		{/if}
		<div class="flex flex-wrap gap-2">
			<button type="button" class="btn btn-outline btn-sm" disabled={busy} onclick={() => onPhoto(book)}>
				<Camera class="w-4 h-4" />
				{item?.spine_url ? $_('shelf.newPhoto') : $_('shelf.photograph')}
			</button>
			{#if book.cover_url}
				<button
					type="button"
					class="btn btn-outline btn-sm"
					disabled={busy}
					onclick={() => run(() => api.shelf.setFrontFacing(book.id, !item?.front_facing))}
				>{item?.front_facing ? $_('shelf.showSpine') : $_('shelf.showCover')}</button>
			{/if}
			{#if item?.spine_url}
				{#if confirmRemove}
					<button type="button" class="btn btn-error btn-sm" disabled={busy} onclick={() => run(() => api.shelf.deleteSpine(book.id))}>{$_('common.confirm')}</button>
					<button type="button" class="btn btn-ghost btn-sm" onclick={() => (confirmRemove = false)}>{$_('common.cancel')}</button>
				{:else}
					<button type="button" class="btn btn-ghost btn-sm" disabled={busy} onclick={() => (confirmRemove = true)}>{$_('shelf.removePhoto')}</button>
				{/if}
			{/if}
		</div>
	</div>
</div>
