import { describe, expect, it } from 'vitest'
import { UpdateActions } from '../actions.js'
import { UpdateFeedbacks } from '../feedbacks.js'

// Companion's rules for the options of actions and feedbacks

type Definitions = Record<string, { options: any[] }>

function definitions(): { actions: Definitions; feedbacks: Definitions } {
	const seen = { actions: {} as Definitions, feedbacks: {} as Definitions }
	const instance: any = {
		anubis: null,
		grBlocks: [],
		levelMeters: [],
		setActionDefinitions: (a: Definitions) => (seen.actions = a),
		setFeedbackDefinitions: (f: Definitions) => (seen.feedbacks = f),
	}
	UpdateActions(instance)
	UpdateFeedbacks(instance)
	return seen
}

describe('options', () => {
	const { actions, feedbacks } = definitions()

	it('limits every number in an action to its range, rather than have Companion skip the action', () => {
		const numbers = Object.entries(actions).flatMap(([id, a]) =>
			a.options.filter((o) => o.type === 'number').map((o) => ({ id, option: o.id, clamp: o.clampValues })),
		)
		expect(numbers.length).toBeGreaterThan(20)
		expect(numbers.filter((n) => n.clamp !== true)).toEqual([])
	})

	it('shows and hides options only by ones that cannot be expressions', () => {
		let checked = 0
		for (const [id, { options }] of [...Object.entries(actions), ...Object.entries(feedbacks)]) {
			for (const option of options) {
				for (const [, on] of String(option.isVisibleExpression ?? '').matchAll(/\$\(options:(\w+)\)/g)) {
					checked++
					expect(options.find((o) => o.id === on)?.disableAutoExpression, `${id}: ${on}`).toBe(true)
				}
			}
		}
		expect(checked).toBeGreaterThan(20)
	})
})
