<script lang="ts">
	import type { Book, ShelfItem } from '#lib/types.js';
	import { api } from '#lib/api.js';
	import { _ } from '#lib/i18n/index.js';
	import { toasts } from '#lib/toasts.js';
	import { formatAuthors } from '#lib/utils/authors.js';
	import { centre, straighten, type Quad } from '#lib/utils/quad.js';
	import { Camera, Images, X } from '@lucide/svelte';
	import AddBookModal from './AddBookModal.svelte';
	import SpineMarker from './SpineMarker.svelte';

	let {
		open = $bindable(false),
		book = null,
		onSaved,
		onBookAdded
	}: {
		open?: boolean;
		/** The book to photograph, or null to photograph any number of spines. */
		book?: Book | null;
		/** The whole shelf after spine photos were stored. */
		onSaved: (items: ShelfItem[]) => void;
		onBookAdded?: (book: Book) => void;
	} = $props();

	interface Crop {
		id: number;
		canvas: HTMLCanvasElement;
		preview: string;
		book: Book | null;
	}

	// Phones deliver up to 48 megapixels, more than a canvas may hold.
	const MAX_PHOTO_EDGE = 4000;

	let photo = $state.raw<HTMLCanvasElement | null>(null);
	let crops = $state.raw<Crop[]>([]);
	let choosing = $state<number | null>(null);
	let library = $state.raw<Book[]>([]);
	let withPhoto = $state.raw<Set<number>>(new Set());
	let filter = $state('');
	let keepOrder = $state(false);
	let saving = $state(false);
	let confirmDiscard = $state(false);
	let addBookOpen = $state(false);
	let cameraInput = $state<HTMLInputElement | null>(null);
	let fileInput = $state<HTMLInputElement | null>(null);

	const step = $derived(crops.length ? 'assign' : photo ? 'mark' : 'pick');
	const assigned = $derived(crops.filter((crop) => crop.book));
	const choices = $derived.by(() => {
		const taken = new Set(crops.filter((c) => c.id !== choosing && c.book).map((c) => c.book!.id));
		const needle = filter.trim().toLowerCase();
		return library
			.filter((b) => !taken.has(b.id))
			.filter((b) => `${b.title} ${b.authors.join(' ')}`.toLowerCase().includes(needle))
			.sort((a, b) => Number(withPhoto.has(a.id)) - Number(withPhoto.has(b.id)))
			.slice(0, 60);
	});

	/** Safari frees canvas memory late unless the canvas is emptied. */
	function releasePhoto() {
		if (photo) photo.width = photo.height = 0;
		photo = null;
	}

	function reset() {
		releasePhoto();
		crops = [];
		choosing = null;
		filter = '';
		keepOrder = false;
		confirmDiscard = false;
	}

	function close() {
		open = false;
		reset();
	}

	/** Step back or close, but never throw away cut-out spines without asking. */
	function requestClose() {
		if (saving) return;
		if (choosing !== null) choosing = null;
		else if (crops.length) confirmDiscard = true;
		else close();
	}

	// Runs before the Escape handlers of the dialogs underneath, which would
	// otherwise close along with this one.
	$effect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape' || addBookOpen) return;
			e.stopImmediatePropagation();
			requestClose();
		};
		window.addEventListener('keydown', onKey, true);
		return () => window.removeEventListener('keydown', onKey, true);
	});

	async function loadPhoto(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const url = URL.createObjectURL(file);
		try {
			const image = new Image();
			await new Promise((resolve, reject) => {
				image.onload = resolve;
				image.onerror = reject;
				image.src = url;
			});
			const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
			const canvas = document.createElement('canvas');
			canvas.width = Math.round(image.naturalWidth * scale);
			canvas.height = Math.round(image.naturalHeight * scale);
			canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
			photo = canvas;
		} catch {
			toasts.add($_('shelf.photoUnreadable'), 'error');
		} finally {
			URL.revokeObjectURL(url);
		}
	}

	function cut(quads: Quad[]) {
		if (!photo) return;
		const pixels = photo.getContext('2d')!.getImageData(0, 0, photo.width, photo.height);
		const result: Crop[] = [];
		for (const quad of [...quads].sort((a, b) => centre(a)[0] - centre(b)[0])) {
			const spine = straighten(pixels, quad);
			if (!spine) continue;
			const canvas = document.createElement('canvas');
			canvas.width = spine.width;
			canvas.height = spine.height;
			const context = canvas.getContext('2d')!;
			const target = context.createImageData(spine.width, spine.height);
			target.data.set(spine.data);
			context.putImageData(target, 0, 0);
			result.push({ id: result.length, canvas, preview: canvas.toDataURL('image/jpeg', 0.8), book });
		}
		if (!result.length) return;
		crops = result;
		releasePhoto();
		if (!book) void loadLibrary();
	}

	async function loadLibrary() {
		try {
			const [list, shelf] = await Promise.all([
				api.books.list({ sort: 'title', order: 'asc' }),
				api.shelf.list()
			]);
			library = list.books;
			withPhoto = new Set(shelf.filter((item) => item.spine_url).map((item) => item.book_id));
		} catch (e: unknown) {
			toasts.add(e instanceof Error ? e.message : $_('import.searchFailed'), 'error');
		}
	}

	const change = (id: number, values: Partial<Crop>) => {
		crops = crops.map((crop) => (crop.id === id ? { ...crop, ...values } : crop));
	};

	function turn(crop: Crop) {
		const canvas = document.createElement('canvas');
		canvas.width = crop.canvas.width;
		canvas.height = crop.canvas.height;
		const context = canvas.getContext('2d')!;
		context.translate(canvas.width, canvas.height);
		context.rotate(Math.PI);
		context.drawImage(crop.canvas, 0, 0);
		change(crop.id, { canvas, preview: canvas.toDataURL('image/jpeg', 0.8) });
	}

	function drop(crop: Crop) {
		crops = crops.filter((c) => c.id !== crop.id);
		if (!crops.length) close();
	}

	function choose(chosen: Book) {
		if (choosing === null) return;
		change(choosing, { book: chosen });
		choosing = null;
		filter = '';
	}

	function handleBookAdded(added: Book) {
		library = [...library, added];
		onBookAdded?.(added);
		choose(added);
		addBookOpen = false;
	}

	const toJpeg = (canvas: HTMLCanvasElement) =>
		new Promise<Blob>((resolve, reject) =>
			canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error($_('common.saveFailed')))), 'image/jpeg', 0.9)
		);

	async function save() {
		saving = true;
		const todo = assigned;
		const saved = new Set<number>();
		try {
			for (const crop of todo) {
				await api.shelf.uploadSpine(crop.book!.id, await toJpeg(crop.canvas));
				saved.add(crop.id);
			}
			if (keepOrder) {
				// Line the books up from right to left, each before its right neighbour.
				for (let i = todo.length - 2; i >= 0; i--) {
					await api.shelf.move(todo[i].book!.id, todo[i + 1].book!.id);
				}
			}
			toasts.add($_('shelf.savedCount', { values: { count: saved.size } }), 'success');
		} catch (e: unknown) {
			toasts.add(e instanceof Error ? e.message : $_('common.saveFailed'), 'error');
		}
		try {
			if (saved.size) onSaved(await api.shelf.list());
		} catch {
			// The photos are stored; the shelf shows them after the next reload.
		}
		saving = false;
		crops = crops.filter((crop) => !saved.has(crop.id));
		if (!crops.length) close();
	}
</script>

{#if open}
	<div class="modal modal-open">
		<div class="modal-box w-full max-w-4xl max-h-[95dvh]" role="dialog" aria-modal="true" aria-label={$_('shelf.photograph')}>
			<div class="flex items-start justify-between gap-3 mb-3">
				<h3 class="font-bold text-lg">
					{step === 'pick'
						? $_('shelf.photograph')
						: step === 'mark'
							? $_('shelf.markTitle')
							: choosing !== null
								? $_('shelf.whichBook')
								: $_('shelf.assignTitle')}
					{#if book}<span class="block text-sm font-normal text-base-content/70">{book.title}</span>{/if}
				</h3>
				<button type="button" class="btn btn-ghost btn-sm btn-circle" onclick={requestClose} aria-label={$_('common.close')}>
					<X class="w-4 h-4" />
				</button>
			</div>

			{#if step === 'pick'}
				<p class="mb-4">{book ? $_('shelf.photoOneHint') : $_('shelf.photoManyHint')}</p>
				<input bind:this={cameraInput} type="file" accept="image/*" capture="environment" class="hidden" onchange={loadPhoto} />
				<input bind:this={fileInput} type="file" accept="image/*" class="hidden" data-testid="spine-file" onchange={loadPhoto} />
				<div class="flex flex-wrap gap-2">
					<button type="button" class="btn btn-primary" onclick={() => cameraInput?.click()}>
						<Camera class="w-4 h-4" />{$_('shelf.openCamera')}
					</button>
					<button type="button" class="btn btn-outline" onclick={() => fileInput?.click()}>
						<Images class="w-4 h-4" />{$_('shelf.choosePhoto')}
					</button>
				</div>
			{:else if step === 'mark' && photo}
				<SpineMarker {photo} single={book !== null} onDone={cut} onCancel={releasePhoto} />
			{:else if choosing !== null}
				<input
					type="search"
					class="input input-bordered w-full mb-2"
					placeholder={$_('import.searchByTitleOrAuthor')}
					aria-label={$_('import.searchByTitleOrAuthor')}
					bind:value={filter}
				/>
				<ul class="flex flex-col gap-1 max-h-[50dvh] overflow-y-auto">
					{#each choices as choice (choice.id)}
						<li>
							<button type="button" class="flex items-center gap-3 w-full text-left p-2 rounded-lg hover:bg-base-200" onclick={() => choose(choice)}>
								{#if choice.cover_url}
									<img src={choice.cover_url} alt="" loading="lazy" class="w-10 h-14 object-cover rounded shrink-0" />
								{:else}
									<span class="w-10 h-14 bg-base-200 rounded shrink-0"></span>
								{/if}
								<span class="min-w-0">
									<span class="block font-medium">{choice.title}</span>
									<span class="block text-sm text-base-content/70">
										{formatAuthors(choice.authors, choice.author)}{withPhoto.has(choice.id) ? ` · ${$_('shelf.hasPhoto')}` : ''}
									</span>
								</span>
							</button>
						</li>
					{:else}
						<li class="text-sm text-base-content/70 py-4">{$_('shelf.noMatch')}</li>
					{/each}
				</ul>
				<div class="flex flex-wrap gap-2 mt-4">
					<button type="button" class="btn btn-outline btn-sm" onclick={() => (addBookOpen = true)}>+ {$_('app.addBook')}</button>
					<button type="button" class="btn btn-ghost btn-sm" onclick={() => (choosing = null)}>{$_('common.back')}</button>
				</div>
			{:else}
				<div class="flex flex-wrap gap-3">
					{#each crops as crop (crop.id)}
						<div class="w-36 border border-base-300 rounded-lg p-2 flex flex-col gap-1 items-center">
							<img src={crop.preview} alt={$_('shelf.cutSpine', { values: { number: crop.id + 1 } })} class="h-48 max-w-full object-contain" />
							{#if book}
								<span class="text-sm text-center">{book.title}</span>
							{:else}
								<button
									type="button"
									class="btn btn-sm w-full h-auto min-h-8 py-1 {crop.book ? 'btn-outline' : 'btn-primary'}"
									onclick={() => (choosing = crop.id)}
								>{crop.book ? crop.book.title : $_('shelf.assign')}</button>
							{/if}
							<button type="button" class="btn btn-ghost btn-xs w-full" onclick={() => turn(crop)}>{$_('shelf.turn')}</button>
							<button type="button" class="btn btn-ghost btn-xs w-full" onclick={() => drop(crop)}>{$_('shelf.discard')}</button>
						</div>
					{/each}
				</div>
				{#if !book && crops.length > 1}
					<label class="flex items-center gap-2 mt-4 text-sm cursor-pointer">
						<input type="checkbox" class="checkbox checkbox-sm" bind:checked={keepOrder} />
						<span>{$_('shelf.keepOrder')}</span>
					</label>
				{/if}
				<div class="flex flex-wrap items-center gap-2 mt-4">
					{#if confirmDiscard}
						<span class="text-sm">{$_('shelf.discardWarning')}</span>
						<button type="button" class="btn btn-error btn-sm" onclick={close}>{$_('shelf.discard')}</button>
						<button type="button" class="btn btn-ghost btn-sm" onclick={() => (confirmDiscard = false)}>{$_('common.back')}</button>
					{:else}
						<button type="button" class="btn btn-primary btn-sm" disabled={saving || !assigned.length} onclick={save}>
							{saving ? $_('common.saving') : $_('shelf.saveCount', { values: { count: assigned.length } })}
						</button>
						<button type="button" class="btn btn-ghost btn-sm" disabled={saving} onclick={requestClose}>{$_('common.cancel')}</button>
					{/if}
				</div>
			{/if}
		</div>
		<div class="modal-backdrop"></div>
	</div>

	<AddBookModal bind:open={addBookOpen} onAdded={handleBookAdded} />
{/if}
