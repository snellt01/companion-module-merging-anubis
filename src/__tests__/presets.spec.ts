import { describe, expect, it } from 'vitest'
import { UpdateActions } from '../actions.js'
import { UpdateFeedbacks } from '../feedbacks.js'
import type ModuleInstance from '../main.js'
import { AnubisModel } from '../model.js'
import { UpdatePresets } from '../presets.js'
import { resolveStrip, type SelectStep, stepInput } from '../selection.js'
import { TalkButtons } from '../talkback.js'
import { fixtureState } from './fake-anubis.js'

type Captured = { sections: { id: string; definitions: string[] }[]; presets: Record<string, any> }

// A stand-in for the module instance, holding the fixture's state
function build(): {
	captured: Captured
	actions: Record<string, any>
	feedbacks: Record<string, any>
	writes: unknown[]
	self: { selected: number | null }
} {
	const model = new AnubisModel(fixtureState())
	const captured = {} as Captured
	let actions: Record<string, any> = {}
	let feedbacks: Record<string, any> = {}
	const writes: unknown[] = []
	const self = {
		label: 'anubis',
		selected: null as number | null,
		strip: (m: AnubisModel, s: unknown) => resolveStrip(m, self.selected, Number(s)),
		selectInput: (step: SelectStep) => {
			self.selected = stepInput(model, self.selected, step) ?? self.selected
		},
		anubis: { model },
		talkButtons: new TalkButtons(),
		setPresetDefinitions: (sections: Captured['sections'], presets: Captured['presets']) => {
			captured.sections = sections
			captured.presets = presets
		},
		setActionDefinitions: (a: Record<string, any>) => (actions = a),
		setFeedbackDefinitions: (f: Record<string, any>) => (feedbacks = f),
		write: async (b: (m: AnubisModel) => unknown) => {
			writes.push(b(model))
		},
	}
	const instance = self as unknown as ModuleInstance
	UpdateActions(instance)
	UpdateFeedbacks(instance)
	UpdatePresets(instance)
	return { captured, actions, feedbacks, writes, self }
}

describe('presets', () => {
	it('makes buttons from the Anubis’s own strips, buses and preamps', () => {
		const { captured } = build()
		const ids = Object.keys(captured.presets)
		expect(ids).toContain('strip_mute_1200') // Stream-L + Stream-R
		expect(ids).not.toContain('strip_mute_1201') // its hidden half
		expect(ids).not.toContain('strip_mute_4') // cue return: no mute
		expect(ids).toContain('bus_dim_0')
		expect(ids).not.toContain('bus_dim_6') // CUE5 has no dim
		expect(ids).toContain('preamp_48v_1000')
		expect(ids).not.toContain('preamp_48v_1002') // jack: no 48 V
		expect(ids).toEqual(expect.arrayContaining(['talk_cue_3', 'talk_cue_6', 'talk_all', 'talk_input_1000']))
		expect(ids).not.toContain('talk_cue_2') // CUE1 follows the mix: no TALK button
		expect(ids).toContain('cue_to_monitors_3')
		expect(ids).not.toContain('cue_to_monitors_2') // CUE1: no C > M
		expect(ids).toEqual(expect.arrayContaining(['monitors_to_cue_3', 'monitors_to_cue_all', 'identify']))
		expect(ids).not.toContain('monitors_to_cue_2') // CUE1: no M > C
		expect(ids).not.toContain('monitors_to_cue_4') // CUE3: its return strip isn't in the fixture
		expect(captured.presets.strip_mute_1000.feedbacks.map((f: { feedbackId: string }) => f.feedbackId)).toEqual([
			'strip_mute',
			'strip_disconnected',
		])
		expect(captured.presets.cue_to_monitors_3.steps[0].down).toEqual([
			{ actionId: 'cue_to_monitors', options: { bus: 3, set: 'toggle' } },
		])
		expect(ids).not.toContain('talk_input_4') // a cue return can't be the talk input
		expect(captured.presets.talk_cue_3.steps[0]).toMatchObject({
			down: [{ actionId: 'talk_cue_button', options: { bus: 3, event: 'press' } }],
			up: [{ actionId: 'talk_cue_button', options: { bus: 3, event: 'release' } }],
		})
		expect(ids).toEqual(expect.arrayContaining(['bus_soundid_0_757008898', 'bus_soundid_6_220994182']))
		expect(ids.filter((id) => id.startsWith('bus_soundid_'))).toHaveLength(14) // 7 buses, 2 profiles
		expect(captured.presets.bus_soundid_1_757008898.steps[0].down).toEqual([
			{ actionId: 'bus_soundid', options: { bus: 1, profile: 757008898, set: 'toggle' } },
		])
		expect(captured.presets.strip_mute_1200.style.text).toBe('Stream-L + Stream-R\nMUTE')
		expect(captured.presets.strip_fader_up_1000.style.text).toContain('$(anubis:strip_1000_gain)')
		// Every preset is in a section, once
		const listed = captured.sections.flatMap((s) => s.definitions)
		expect(listed.sort()).toEqual(ids.sort())
	})

	it('uses only actions and feedbacks the module defines, with options they accept', async () => {
		const { captured, actions, feedbacks, writes } = build()
		let run = 0
		for (const [id, preset] of Object.entries(captured.presets)) {
			for (const a of [...preset.steps[0].down, ...preset.steps[0].up]) {
				expect(actions[a.actionId], `${id}: ${a.actionId}`).toBeDefined()
				await actions[a.actionId].callback({ options: a.options })
				if (a.actionId !== 'input_select') run++ // selecting sends nothing
			}
			for (const f of preset.feedbacks) {
				expect(feedbacks[f.feedbackId], `${id}: ${f.feedbackId}`).toBeDefined()
				expect(typeof feedbacks[f.feedbackId].callback({ options: f.options })).toBe('boolean')
			}
		}
		// Each preset's actions build a write (or nothing to do) without being refused
		expect(writes.length).toBe(run)
	})

	it('steps the selected input with ▲ / ▼, and its keys follow it', async () => {
		const { captured, actions, feedbacks, writes, self } = build()
		expect(captured.sections.find((s) => s.id === 'selected_input')?.definitions).toEqual([
			'input_previous',
			'input_selected',
			'input_next',
			'input_selected_mute',
			'input_selected_solo',
			'input_selected_fader_up',
			'input_selected_fader_down',
		])
		expect(captured.presets.input_selected.style.text).toBe(
			'$(anubis:selected_input_name)\n$(anubis:selected_input_gain)',
		)
		const press = async (key: string) => {
			for (const a of captured.presets[key].steps[0].down) await actions[a.actionId].callback({ options: a.options })
		}
		const target = () => (writes.at(-1) as { path: string }).path
		// Nothing chosen yet: the keys act on the first connected input, MIC 1
		await press('input_selected_mute')
		expect(target()).toContain('strips[?(@.id==1000)]')
		await press('input_next')
		expect(self.selected).toBe(1001) // MIC 2
		await press('input_selected_mute')
		expect(target()).toContain('strips[?(@.id==1001)]')
		const level = { ...captured.presets.input_selected_mute.feedbacks[0].options, compare: 'below', db: -144 }
		expect(feedbacks.strip_level.callback({ options: level })).toBe(true) // MIC 2 is at -inf
		await press('input_previous')
		await press('input_previous')
		expect(self.selected).toBe(1210) // wrapped round to the last
	})
})
