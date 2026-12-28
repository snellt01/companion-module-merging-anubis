import { describe, expect, it } from 'vitest'
import { UpdateActions } from '../actions.js'
import { UpdateFeedbacks } from '../feedbacks.js'
import type ModuleInstance from '../main.js'
import { AnubisModel } from '../model.js'
import { UpdatePresets } from '../presets.js'
import { resolveStrip, type SelectStep, stepInput } from '../selection.js'
import { TalkButtons } from '../talkback.js'
import { fixtureState } from './fake-anubis.js'
import { variableDefinitions } from '../variables.js'
import { MeterStore } from '../meters.js'
import { MeterUse } from '../meter-use.js'
import type { JsonObject } from '../tree.js'
import { type OnOff, talkToAll, talkToCue } from '../writes.js'

type Captured = { sections: { id: string; definitions: any[] }[]; presets: Record<string, any> }

/** Every button Companion lists: a template group's once for each value, as "<preset>:<value>" */
function buttons({ sections, presets }: Captured): Record<string, any> {
	const result: Record<string, any> = {}
	const fill = (node: any, locals: Record<string, unknown>): any => {
		if (typeof node === 'string') return node.replace(/\$\(local:(\w+)\)/g, (_, name) => String(locals[name]))
		if (Array.isArray(node)) return node.map((n) => fill(n, locals))
		if (typeof node !== 'object' || node === null) return node
		// An option that is an expression: here always just a local variable
		if (node.isExpression === true) return locals[/^\$\(local:(\w+)\)$/.exec(node.value)![1]]
		return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fill(v, locals)]))
	}
	const locals = (preset: any) =>
		Object.fromEntries((preset.localVariables ?? []).map((l: any) => [l.variableName, l.startupValue]))
	for (const { definitions } of sections) {
		for (const d of definitions) {
			if (d.type !== 'template') {
				for (const id of typeof d === 'string' ? [d] : d.presets) result[id] = presets[id]
				continue
			}
			const preset = presets[d.presetId]
			expect(Object.keys(locals(preset))).toContain(d.templateVariableName)
			for (const { name, value } of d.templateValues) {
				const filled = fill(preset, { ...locals(preset), [d.templateVariableName]: value })
				result[`${d.presetId}:${value}`] = { ...filled, name }
			}
		}
	}
	return result
}

// A stand-in for the module instance, holding the fixture's state
function build(
	state: JsonObject = fixtureState(),
	meters = false,
): {
	captured: Captured
	actions: Record<string, any>
	feedbacks: Record<string, any>
	writes: unknown[]
	self: { selected: number | null }
} {
	const model = new AnubisModel(state)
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
		grBlocks: meters ? model.dynamicsBlocks() : [],
		levelMeters: meters ? model.levelMeters(false) : [],
		meterStore: new MeterStore(0),
		meterUse: new MeterUse(() => undefined),
		resetMeterPeaks: () => undefined,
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
		talk: async (bus: number | 'all', decide: (talking: boolean) => OnOff | null) => {
			const set = decide(false)
			writes.push(set && (bus === 'all' ? talkToAll(model, set) : talkToCue(model, bus, set)))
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
		const all = buttons(captured)
		const ids = Object.keys(all)
		expect(ids).toContain('strip_mute:1200') // Stream-L + Stream-R
		expect(ids).not.toContain('strip_mute:1201') // its hidden half
		expect(ids).not.toContain('strip_mute:4') // cue return: no mute
		expect(ids).toContain('bus_dim:0')
		expect(ids).not.toContain('bus_dim:6') // CUE5 has no dim
		expect(ids).toContain('preamp_48v:1000')
		expect(ids).not.toContain('preamp_48v:1002') // jack: no 48 V
		expect(ids).toEqual(expect.arrayContaining(['talk_cue:3', 'talk_cue:6', 'talk_all', 'talk_input:1000']))
		expect(ids).not.toContain('talk_cue:2') // CUE1 follows the mix: no TALK button
		expect(ids).toContain('cue_to_monitors:3')
		expect(ids).not.toContain('cue_to_monitors:2') // CUE1: no C > M
		expect(ids).toEqual(expect.arrayContaining(['monitors_to_cue:3', 'monitors_to_cue_all', 'identify']))
		expect(ids).not.toContain('monitors_to_cue:2') // CUE1: no M > C
		expect(ids).not.toContain('monitors_to_cue:4') // CUE3: its return strip isn't in the fixture
		expect(all['strip_mute:1000'].feedbacks.map((f: { feedbackId: string }) => f.feedbackId)).toEqual([
			'strip_mute',
			'strip_disconnected',
		])
		expect(all['cue_to_monitors:3'].steps[0].down).toEqual([
			{ actionId: 'cue_to_monitors', options: { bus: 3, set: 'toggle' } },
		])
		expect(ids).not.toContain('talk_input:4') // a cue return can't be the talk input
		expect(all['talk_cue:3'].steps[0]).toMatchObject({
			down: [{ actionId: 'talk_cue_button', options: { bus: 3, event: 'press' } }],
			up: [{ actionId: 'talk_cue_button', options: { bus: 3, event: 'release' } }],
		})
		expect(ids).toEqual(expect.arrayContaining(['bus_soundid_757008898:0', 'bus_soundid_220994182:6']))
		expect(ids.filter((id) => id.startsWith('bus_soundid_'))).toHaveLength(14) // 7 buses, 2 profiles
		expect(all['bus_soundid_757008898:1'].steps[0].down).toEqual([
			{ actionId: 'bus_soundid', options: { bus: 1, profile: 757008898, set: 'toggle' } },
		])
		expect(all['strip_mute:1200'].name).toBe('Stream-L + Stream-R: mute')
		expect(all['strip_mute:1200'].style.text).toBe('$(anubis:strip_1200_label)\nMUTE')
		expect(all['strip_fader_up:1000'].style.text).toContain('$(anubis:strip_1000_gain_text)')
		// Every preset is in a section, and there are far fewer presets than buttons
		const listed = captured.sections.flatMap((s) =>
			s.definitions.flatMap((d) => (typeof d === 'string' ? [d] : (d.presets ?? [d.presetId]))),
		)
		expect(listed.sort()).toEqual(Object.keys(captured.presets).sort())
		expect(Object.keys(captured.presets).length).toBeLessThan(ids.length / 2)
	})

	it('has dials for the strips, buses, preamps and the selected input', () => {
		const all = buttons(build().captured)
		const turn = (id: string) => ['rotate_left', 'rotate_right'].map((d) => all[id].steps[0][d])
		expect(turn('strip_dial:1200')).toEqual([
			[{ actionId: 'strip_fader_step', options: { strip: 1200, bus: 0, db: -1 } }],
			[{ actionId: 'strip_fader_step', options: { strip: 1200, bus: 0, db: 1 } }],
		])
		expect(turn('bus_dial:3')[1]).toEqual([{ actionId: 'bus_master_step', options: { bus: 3, db: 1 } }])
		expect(turn('preamp_dial:1000')[0]).toEqual([{ actionId: 'preamp_gain_step', options: { preamp: 1000, db: -1 } }])
		expect(turn('input_select_dial')[1]).toEqual([{ actionId: 'input_select', options: { step: 'next' } }])
		expect(turn('input_selected_dial')[1][0].options).toEqual({ strip: -3, bus: 0, db: 1 })
	})

	it('shows only variables the module has', () => {
		const known = variableDefinitions(new AnubisModel(fixtureState()))
		for (const [id, button] of Object.entries(buttons(build().captured))) {
			for (const [, name] of button.style.text.matchAll(/\$\(anubis:(\w+)\)/g))
				expect(known, `${id}: ${name}`).toHaveProperty(name)
		}
	})

	it('uses only actions and feedbacks the module defines, with options they accept', async () => {
		const { captured, actions, feedbacks, writes } = build()
		let run = 0
		for (const [id, preset] of Object.entries(buttons(captured))) {
			const { down, up, rotate_left = [], rotate_right = [] } = preset.steps[0]
			for (const a of [...down, ...up, ...rotate_left, ...rotate_right]) {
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
			'input_select_dial',
			'input_selected_dial',
		])
		expect(captured.presets.input_selected.style.text).toBe(
			'$(anubis:selected_input_name)\n$(anubis:selected_input_gain_text)',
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

	it('offers no meter buttons while the meters are off', () => {
		const { captured } = build(stateWithDynamics())
		expect(captured.sections.some((s) => s.id === 'gain_reduction' || s.id.startsWith('meters_'))).toBe(false)
	})

	it('offers a gain-reduction bar for each strip and bus with dynamics on, when the meters are on', () => {
		const { captured, feedbacks } = build(stateWithDynamics(), true)
		expect(captured.sections.find((s) => s.id === 'gain_reduction')?.definitions).toEqual([
			'gr_strip_1000_bar',
			'gr_strip_1200_bar',
			'gr_bus_8_bar',
		])
		const bar = captured.presets.gr_strip_1000_bar
		expect(bar.style.text).toBe('MIC 1\nGR $(local:gr)\npk $(local:gr_peak)')
		expect(bar.localVariables).toMatchObject([
			{ variableType: 'feedback', variableName: 'gr', feedbackId: 'gr_value', options: { what: 'gr' } },
			{ variableName: 'gr_peak', options: { block: 'gr_strip_1000', what: 'peak' } },
		])
		expect(bar.feedbacks).toEqual([
			{
				feedbackId: 'gr_meter',
				options: { block: 'gr_strip_1000', range: 20, position: 'right', width: 8, ownHold: false, hold: 2 },
			},
		])
		const choices = feedbacks.gr_meter.options[0].choices.map((c: { id: string }) => c.id)
		expect(choices).toEqual(['gr_strip_1000', 'gr_strip_1200', 'gr_bus_8'])
		expect(captured.presets.gr_strip_1000_gauge).toBeUndefined()
	})

	it('offers a level button for each strip and bus, and a peak reset, when the meters are on', () => {
		const { captured, actions, feedbacks } = build(fixtureState(), true)
		const strips = captured.sections.find((s) => s.id === 'meters_strip')?.definitions
		expect(strips?.slice(0, 4)).toEqual([
			'meter_reset_peaks',
			'level_strip_1000',
			'level_strip_1001',
			'level_strip_1002',
		])
		expect(captured.sections.find((s) => s.id === 'meters_bus')?.definitions[0]).toBe('level_bus_0')
		const pair = captured.presets.level_strip_1002
		expect(pair.style.text).toBe('LINE 1/2\n$(local:peak_1)\n$(local:peak_2)')
		expect(pair.localVariables).toMatchObject([
			{ variableName: 'peak_1', feedbackId: 'level_value', options: { channel: 'level_strip_1002', what: 'peak' } },
			{ variableName: 'peak_2', feedbackId: 'level_value', options: { channel: 'level_strip_1003', what: 'peak' } },
		])
		expect(captured.presets.level_strip_1000.style.text).toBe('MIC 1\n$(local:peak)')
		expect(pair.style.alignment).toBe('center:top')
		expect(pair.feedbacks[0].feedbackId).toBe('level_meter')
		expect(pair.feedbacks[0].options).toMatchObject({ position: 'right', width: 8 })
		expect(pair.feedbacks[1]).toMatchObject({ feedbackId: 'meter_clip', options: { meter: 'strip_1002' } })
		expect(pair.feedbacks[1].style).toEqual({ color: 0xcc0000 })
		expect(pair.steps[0].down).toEqual([{ actionId: 'meter_reset_peaks', options: {} }])
		expect(actions.meter_reset_peaks).toBeDefined()
		for (const id of strips ?? []) {
			for (const f of captured.presets[id].feedbacks) expect(feedbacks[f.feedbackId]).toBeDefined()
		}
	})
})

/** The fixture with dynamics on for MIC 1, the Stream pair and the DYNAMICS bus */
function stateWithDynamics(): JsonObject {
	const state = fixtureState()
	const mixer = ((state._oem_ui_process_engine as JsonObject).music as JsonObject).mixer as JsonObject
	for (const input of mixer.inputs as JsonObject[]) {
		if (input.id === 1000) input.dynamics = { enabled: true, gain: 27 }
		if (input.id === 1200 || input.id === 1201) input.dynamics = { enabled: true, gain: 0 }
	}
	for (const bus of mixer.busses as JsonObject[]) if (bus.id === 8) bus.dynamics = { enabled: true, gain: 0 }
	return state
}
