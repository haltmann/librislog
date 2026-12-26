type Translate = (key: string, options?: { values?: Record<string, string | number> }) => string;

/** "Tintenwelt, volume 2", or just the name when the volume has no number. */
export function seriesText(
	book: { series?: string | null; series_position?: number | null },
	translate: Translate
): string {
	if (!book.series) return '';
	if (book.series_position == null) return book.series;
	return translate('book.seriesVolume', {
		values: { series: book.series, number: book.series_position }
	});
}
