<script lang="ts">
	import type { Quad } from '#lib/utils/quad.js';
	let { onDone }: { onDone: (quads: Quad[]) => void } = $props();
	const frame = (x: number): Quad => [[x, 0], [x + 10, 0], [x + 10, 50], [x, 50]];
</script>

<button type="button" onclick={() => onDone([frame(40), frame(10)])}>marker-done</button>
