// The selected input: kept in the module only, never sent to the Anubis.
// ▲ / ▼ keys step it through the connected inputs in the Anubis's on-screen
// order (linked pairs once), wrapping round; the strip actions and
// feedbacks can then act on "Selected input" instead of a fixed strip.

import type { AnubisModel } from './model.js'

/** The strip option's value meaning "whichever input is selected" */
export const SELECTED_INPUT = -3

export type SelectStep = 'next' | 'previous' | 'first' | 'last'

/** The selected input, or the first connected one when none is selected yet */
export function selectedInput(model: AnubisModel, selected: number | null): number | null {
	if (selected !== null && model.strip(selected)) return selected
	return model.shownInputs().find((i) => i.connected)?.id ?? null
}

/**
 * The input a step lands on. From an input that isn't in the list (since
 * disconnected), next goes to the first and previous to the last. Null when
 * no input is connected.
 */
export function stepInput(model: AnubisModel, selected: number | null, step: SelectStep): number | null {
	const list = model
		.shownInputs()
		.filter((i) => i.connected)
		.map((i) => i.id)
	if (list.length === 0) return null
	// From what the keys show: the first connected input until one is chosen
	const at = list.indexOf(selectedInput(model, selected) ?? -1)
	if (step === 'first' || (step === 'next' && at === -1)) return list[0]
	if (step === 'last' || (step === 'previous' && at === -1)) return list[list.length - 1]
	return list[(at + (step === 'next' ? 1 : list.length - 1)) % list.length]
}

/** A strip option's value, with "Selected input" resolved (-1, no strip, when none) */
export function resolveStrip(model: AnubisModel, selected: number | null, strip: number): number {
	return strip === SELECTED_INPUT ? (selectedInput(model, selected) ?? -1) : strip
}
