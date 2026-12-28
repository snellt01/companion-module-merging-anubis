import { describe, expect, it } from 'vitest'
import { busChoices, preampChoices, stripChoices } from '../feedbacks.js'
import { AnubisModel, formatGain, pairName, TESTED_FIRMWARE } from '../model.js'
import { resolveStrip, SELECTED_INPUT, selectedInput, stepInput } from '../selection.js'
import { applyChange } from '../tree.js'
import { variableDefinitions, variableValues } from '../variables.js'
import { fixtureState } from './fake-anubis.js'

const model = () => new AnubisModel(fixtureState())

describe('AnubisModel', () => {
	it('reads the device', () => {
		const m = model()
		expect(m.deviceName).toBe('Anubis')
		expect(m.mission).toBe(3)
		expect(TESTED_FIRMWARE).toContain(m.firmware)
	})

	it('lists the shown strips in on-screen order, with linked pairs', () => {
		const strips = model().strips()
		expect(strips.map((s) => s.id)).toEqual([1000, 1001, 1002, 1003, 1200, 1201, 1210, 4, 5])
		const avio = strips.find((s) => s.id === 1200)
		expect(avio).toMatchObject({ name: 'Stream-L', partnerId: 1201, isPairLeader: true, connected: true })
		expect(strips.find((s) => s.id === 1201)).toMatchObject({ partnerId: 1200, isPairLeader: false })
		expect(strips.find((s) => s.id === 1000)).toMatchObject({ partnerId: null, isPairLeader: false })
		expect(avio?.sends.get(0)).toEqual({
			bus: 0,
			gain: -165,
			faderGain: -165,
			pan: -100,
			mute: false,
			solo: false,
			visible: true,
		})
		expect(avio).toMatchObject({ type: 1, groupId: -1, hasMuteSolo: true, hasFader: true })
		expect(strips.find((s) => s.id === 4)).toMatchObject({
			name: 'CUE1-L',
			type: 6,
			hasMuteSolo: false,
			hasFader: false,
		})
	})

	it("shows a collapsed pair's fader as link_gain, which can differ from its own gain", () => {
		const tree = fixtureState()
		applyChange(tree, `$._oem_ui_process_engine.music.mixer.strips[?(@.id==1200)][0].sends[?(@.id==0)][0]`, {
			gain: -170,
			link_gain: -120,
		})
		const send = new AnubisModel(tree).strip(1200)?.sends.get(0)
		expect(send).toMatchObject({ gain: -170, faderGain: -120 })
		expect(new AnubisModel(tree).strip(1210)?.sends.get(0)?.faderGain).toBe(0)
	})

	it('follows on-screen order when strips move', () => {
		// The unit sends the whole list, renumbered
		const tree = fixtureState()
		const before = new AnubisModel(tree).strips().map((s) => s.id)
		const moved = [before[2], ...before.slice(0, 2), ...before.slice(3)]
		let reshaped = 0
		applyChange(
			tree,
			'$._oem_ui_process_engine.music.mixer.displayed_strips',
			moved.map((id, i) => ({ id, display_number: i })),
			() => reshaped++,
		)
		expect(new AnubisModel(tree).strips().map((s) => s.id)).toEqual(moved)
		expect(reshaped).toBe(0)
	})

	it('reads the buses', () => {
		const busses = model().busses()
		expect(busses.map((b) => b.name)).toEqual([
			'MIXER',
			'MIXER-ALT',
			'CUE1',
			'CUE2',
			'CUE3',
			'CUE4',
			'CUE5',
			'REVERB',
			'DYNAMICS',
			'SEND1',
			'SEND2',
			'SEND3',
		])
		expect(busses[0]).toMatchObject({ id: 0, mute: false, dim: false, mono: false })
	})

	it('reads the preamps of the shown strips, with what each one offers', () => {
		const preamps = model().preamps()
		expect(preamps.map((p) => p.inputId)).toEqual([1000, 1001, 1002, 1003])
		const mic1 = preamps[0]
		expect(mic1).toMatchObject({ name: 'MIC 1', moduleId: 154, channel: 0, mode: 0, gain: 560, phantom: false })
		expect(mic1.capabilities['48V']).toBe(true)
		const line1 = preamps[2]
		expect(line1).toMatchObject({ name: 'LINE 1', moduleId: 155, channel: 0, mode: 2 })
		expect(line1.capabilities['48V']).toBe(false)
	})
})

describe('formatGain', () => {
	it('shows tenths of a dB as dB', () => {
		expect(formatGain(-1445)).toBe('-inf')
		expect(formatGain(-165)).toBe('-16.5')
		expect(formatGain(0)).toBe('0.0')
		expect(formatGain(60)).toBe('+6.0')
	})
})

describe('choices for actions and feedbacks', () => {
	it('lists a linked pair shown as one strip once', () => {
		expect(stripChoices(model())).toEqual([
			{ id: 1000, label: 'MIC 1' },
			{ id: 1001, label: 'MIC 2' },
			{ id: 1002, label: 'LINE 1 + LINE 2' },
			{ id: 1200, label: 'Stream-L + Stream-R' },
			{ id: 1210, label: 'Stream 3' },
			{ id: 4, label: 'CUE1-L + CUE1-R' },
		])
		expect(busChoices(model())[0]).toEqual({ id: 0, label: 'MIXER' })
		expect(preampChoices(model()).map((c) => c.label)).toEqual(['MIC 1', 'MIC 2', 'LINE 1', 'LINE 2'])
	})

	it('is empty before the Anubis has been read', () => {
		expect(stripChoices(null)).toEqual([])
	})
})

describe('variables', () => {
	it('defines and fills the same variables', () => {
		const m = model()
		expect(Object.keys(variableValues(m)).sort()).toEqual(Object.keys(variableDefinitions(m)).sort())
	})

	it('shows the state', () => {
		const values = variableValues(model())
		expect(values).toMatchObject({
			device_name: 'Anubis',
			strip_1001_name: 'MIC 2',
			strip_1001_gain: -144.5,
			strip_1001_gain_text: '-inf',
			strip_1001_mute: true,
			strip_1200_gain: -16.5,
			strip_1200_gain_text: '-16.5',
			strip_1200_label: 'Stream',
			strip_1201_label: 'Stream',
			strip_1001_label: 'MIC 2',
			strip_1200_pan: -100,
			bus_0_name: 'MIXER',
			bus_0_mute: false,
			preamp_1000_mode: 'Mic',
			preamp_1000_gain: 56,
			preamp_1000_48v: false,
			preamp_1002_mode: 'Instrument',
		})
		// No 48 V variable where the preamp has no 48 V
		expect(values).not.toHaveProperty('preamp_1002_48v')
	})

	it('shows level and pan on the other buses a strip is shown on', () => {
		const m = model()
		const values = variableValues(m)
		expect(values).toMatchObject({
			strip_1000_bus3_gain: 0,
			strip_1000_bus3_gain_text: '0.0', // MIC 1 on CUE2
			strip_1200_bus6_gain: -143.3, // Stream on CUE5
			strip_1200_bus1_pan: -100,
		})
		expect(variableDefinitions(m).strip_1200_bus6_gain?.name).toBe('Stream-L: level on CUE5 (dB)')
		// MIXER keeps the plain names; a strip shown on no bus gets none
		expect(values).not.toHaveProperty('strip_1000_bus0_gain')
		expect(Object.keys(values).filter((k) => k.startsWith('strip_4_bus'))).toEqual([])
	})

	it('follows a pan change on one bus only', () => {
		const tree = fixtureState()
		applyChange(tree, '$._oem_ui_process_engine.music.mixer.strips[?(@.id==1000)][0].sends[?(@.id==3)][0]', { pan: 40 })
		const values = variableValues(new AnubisModel(tree))
		expect(values.strip_1000_bus3_pan).toBe(40)
		expect(values.strip_1000_bus4_pan).toBe(0)
		expect(values.strip_1000_pan).toBe(0)
	})
})

describe('inputs as shown', () => {
	it('lists the strips with a fader in on-screen order, a linked pair once, with short names', () => {
		expect(model().shownInputs()).toEqual([
			{ id: 1000, name: 'MIC 1', connected: true },
			{ id: 1001, name: 'MIC 2', connected: true },
			{ id: 1002, name: 'LINE 1/2', connected: true },
			{ id: 1200, name: 'Stream', connected: true },
			{ id: 1210, name: 'Stream 3', connected: true },
		])
	})

	it('lists the connected inputs on their own, a pair connected when either side is', () => {
		const INPUT = (id: number) => `$._oem_ui_process_engine.music.mixer.inputs[?(@.id==${id})][0]`
		const tree = fixtureState()
		applyChange(tree, INPUT(1001), { connected: false, connection_state: 0 })
		applyChange(tree, INPUT(1003), { connected: false, connection_state: 0 }) // LINE 2 only
		const values = variableValues(new AnubisModel(tree))
		expect(values).toMatchObject({
			connected_inputs: [1000, 1002, 1200, 1210],
			connected_input_names: ['MIC 1', 'LINE 1/2', 'Stream', 'Stream 3'],
			connected_input_count: 4,
			input_count: 5,
		})
	})

	it('shows them as variables, as lists and one by one', () => {
		const values = variableValues(model())
		expect(values).toMatchObject({
			inputs: [1000, 1001, 1002, 1200, 1210],
			input_names: ['MIC 1', 'MIC 2', 'LINE 1/2', 'Stream', 'Stream 3'],
			input_count: 5,
			input_3_id: 1002,
			input_3_name: 'LINE 1/2',
		})
		expect(values).not.toHaveProperty('input_6_id')
		expect(Object.keys(variableDefinitions(model())).filter((k) => /^input_\d+_/.test(k))).toHaveLength(10)
	})

	it('names a pair by what its strips share', () => {
		expect(pairName('Mac-L', 'Mac-R')).toBe('Mac')
		expect(pairName('AVIO L', 'AVIO R')).toBe('AVIO')
		expect(pairName('LINE 1', 'LINE 2')).toBe('LINE 1/2')
		expect(pairName('AES67-7', 'AES67-8')).toBe('AES67-7/8')
		expect(pairName('AES67-10', 'AES67-11')).toBe('AES67-10/11')
		expect(pairName('AES 9', 'AES 10')).toBe('AES 9/10')
		expect(pairName('Kick', 'Snare')).toBe('Kick + Snare')
		expect(pairName('MONITOR', 'MONITOR')).toBe('MONITOR + MONITOR')
	})
})

describe('input connected', () => {
	it('shows whether each strip’s input is connected', () => {
		expect(variableValues(model()).strip_1001_connected).toBe(true)
		const tree = fixtureState()
		applyChange(tree, '$._oem_ui_process_engine.music.mixer.inputs[?(@.id==1001)][0]', { connected: false })
		expect(variableValues(new AnubisModel(tree)).strip_1001_connected).toBe(false)
	})
})

describe('selected input', () => {
	const INPUT = (id: number) => `$._oem_ui_process_engine.music.mixer.inputs[?(@.id==${id})][0]`

	it('steps through the connected inputs, wrapping round, and starts at the first', () => {
		const m = model()
		expect(selectedInput(m, null)).toBe(1000)
		expect(stepInput(m, null, 'next')).toBe(1001)
		expect(stepInput(m, 1000, 'previous')).toBe(1210)
		expect(stepInput(m, 1210, 'next')).toBe(1000)
		expect(stepInput(m, 1002, 'first')).toBe(1000)
		expect(stepInput(m, 1002, 'last')).toBe(1210)
	})

	it('skips inputs that are not connected, and steps back in from one that was disconnected', () => {
		const tree = fixtureState()
		applyChange(tree, INPUT(1001), { connected: false, connection_state: 0 })
		const m = new AnubisModel(tree)
		expect(stepInput(m, 1000, 'next')).toBe(1002)
		expect(selectedInput(m, 1001)).toBe(1001) // kept, shown greyed
		expect(stepInput(m, 1001, 'next')).toBe(1000)
		expect(stepInput(m, 1001, 'previous')).toBe(1210)
		expect(variableValues(m, 1001)).toMatchObject({
			selected_input: 1001,
			selected_input_name: 'MIC 2',
			selected_input_number: '',
			selected_input_connected: false,
		})
	})

	it('shows the selected input as variables', () => {
		expect(variableValues(model(), 1200)).toMatchObject({
			selected_input: 1200,
			selected_input_name: 'Stream',
			selected_input_number: 4,
			selected_input_gain: -16.5,
			selected_input_gain_text: '-16.5',
			selected_input_connected: true,
		})
		expect(variableValues(model()).selected_input).toBe(1000)
		expect(resolveStrip(model(), 1200, SELECTED_INPUT)).toBe(1200)
		expect(resolveStrip(model(), 1200, 1001)).toBe(1001)
	})
})
