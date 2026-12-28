import { describe, expect, it } from 'vitest'
import { UpdateFeedbacks } from '../feedbacks.js'
import type ModuleInstance from '../main.js'
import { AnubisModel } from '../model.js'
import { applyChange, type JsonObject } from '../tree.js'
import { variableValues } from '../variables.js'
import { resolveStrip } from '../selection.js'
import { fixtureState } from './fake-anubis.js'
import { drawLevelTile, IO_METER_CHANNEL, METER_CHANNEL, MeterStore } from '../meters.js'
import { MeterUse } from '../meter-use.js'

const MIX = '$._oem_ui_process_engine.music.mixer'

// The feedback definitions, over the fixture's state (with any changes)
function feedbacks(changes: [string, JsonObject][] = []): Record<string, any> {
	let defs: Record<string, any> = {}
	const tree = fixtureState()
	for (const [path, value] of changes) applyChange(tree, path, value)
	const self = {
		anubis: { model: new AnubisModel(tree) },
		grBlocks: [],
		levelMeters: [],
		meterStore: new MeterStore(0),
		meterUse: new MeterUse(() => undefined),
		strip: (m: AnubisModel, s: unknown) => resolveStrip(m, null, Number(s)),
		setFeedbackDefinitions: (f: Record<string, any>) => (defs = f),
	} as unknown as ModuleInstance
	UpdateFeedbacks(self)
	return defs
}

describe('strip fader level feedback', () => {
	const level = feedbacks().strip_level
	const check = (strip: number, bus: number, compare: string, db: number): boolean =>
		level.callback({ options: { strip, bus, compare, db } })

	it('compares the fader with the level, to a tenth of a dB', () => {
		// Stream (a collapsed pair) is at -16.5 dB on MIXER
		expect(check(1200, 0, 'atOrAbove', -16.5)).toBe(true)
		expect(check(1200, 0, 'atOrAbove', -16.4)).toBe(false)
		expect(check(1200, 0, 'below', -16.4)).toBe(true)
		expect(check(1200, 0, 'below', -16.5)).toBe(false)
	})

	it('works on any bus, and treats -144.5 as -inf', () => {
		expect(check(1000, 3, 'atOrAbove', 0)).toBe(true) // MIC 1 on CUE2 at 0 dB
		expect(check(1001, 0, 'atOrAbove', -144.5)).toBe(true) // MIC 2 at -inf on MIXER
		expect(check(1001, 0, 'below', -144)).toBe(true)
	})

	it('is off for a strip or bus that isn’t there', () => {
		expect(check(9999, 0, 'below', 6)).toBe(false)
		expect(check(1000, 99, 'below', 6)).toBe(false)
	})
})

describe('talkback feedbacks and variables', () => {
	const talkingToCue2: [string, JsonObject] = [`${MIX}.busses[?(@.id==3)][0]`, { talking_to_cue: true }]
	const fromMic1: [string, JsonObject] = [`${MIX}.settings`, { talk_input: 1000 }]

	it('shows talkback to a cue bus, and to any cue bus', () => {
		const idle = feedbacks()
		expect(idle.talk_cue.callback({ options: { bus: 3 } })).toBe(false)
		expect(idle.talk_any.callback({ options: {} })).toBe(false)
		const talking = feedbacks([talkingToCue2])
		expect(talking.talk_cue.callback({ options: { bus: 3 } })).toBe(true)
		expect(talking.talk_cue.callback({ options: { bus: 4 } })).toBe(false)
		expect(talking.talk_any.callback({ options: {} })).toBe(true)
	})

	it('shows the talkback source', () => {
		expect(feedbacks().talk_input.callback({ options: { strip: 1000 } })).toBe(false)
		expect(feedbacks([fromMic1]).talk_input.callback({ options: { strip: 1000 } })).toBe(true)
	})

	it('has variables for the source and for talkback on each cue bus with a TALK button', () => {
		const tree = fixtureState()
		const before = variableValues(new AnubisModel(tree))
		expect(before).toMatchObject({ talk_input_id: 998, talk_input: '998', bus_3_talk: false })
		expect(before).not.toHaveProperty('bus_2_talk') // CUE1 follows the mix
		for (const [path, value] of [talkingToCue2, fromMic1]) applyChange(tree, path, value)
		expect(variableValues(new AnubisModel(tree))).toMatchObject({ talk_input: 'MIC 1', bus_3_talk: true })
	})
})

describe('SoundID feedback and variables', () => {
	const HEADPHONES = 757008898 // on MIXER-ALT and CUE1 in the fixture
	const SPEAKERS = 220994182

	it('shows SoundID on a bus, with any profile or one', () => {
		const soundId = feedbacks().bus_soundid
		expect(soundId.callback({ options: { bus: 1, profile: -2 } })).toBe(true)
		expect(soundId.callback({ options: { bus: 1, profile: HEADPHONES } })).toBe(true)
		expect(soundId.callback({ options: { bus: 1, profile: SPEAKERS } })).toBe(false)
		expect(soundId.callback({ options: { bus: 0, profile: -2 } })).toBe(false)
		expect(soundId.options[0].choices.map((c: { id: number }) => c.id)).toEqual([0, 1, 2, 3, 4, 5, 6])
	})

	it('has the profile and its target mode on each monitor and cue bus', () => {
		const values = variableValues(new AnubisModel(fixtureState()))
		expect(values).toMatchObject({
			bus_0_soundid: '',
			bus_0_soundid_target: '',
			bus_1_soundid: 'Headphones',
			bus_1_soundid_target: 'Flat',
		})
		expect(values).not.toHaveProperty('bus_7_soundid') // an effect bus
	})
})

describe('C > M feedback and variable', () => {
	const cue2OnMonitors: [string, JsonObject] = [`${MIX}.busses[?(@.id==0)][0]`, { cue_to_monitoring: 3 }]

	it('shows which cue bus is on the monitors', () => {
		expect(feedbacks().cue_to_monitors.callback({ options: { bus: 3 } })).toBe(false)
		const on = feedbacks([cue2OnMonitors]).cue_to_monitors
		expect(on.callback({ options: { bus: 3 } })).toBe(true)
		expect(on.callback({ options: { bus: 4 } })).toBe(false)
	})

	it('names it in a variable, empty when none', () => {
		const tree = fixtureState()
		expect(variableValues(new AnubisModel(tree)).cue_on_monitors).toBe('')
		applyChange(tree, ...cue2OnMonitors)
		expect(variableValues(new AnubisModel(tree)).cue_on_monitors).toBe('CUE2')
	})
})

describe('M > C, input disconnected and identify feedbacks', () => {
	const BUS = (id: number) => `${MIX}.busses[?(@.id==${id})][0]`

	it('shows M > C on a cue bus, and on any', () => {
		expect(feedbacks().monitors_to_cue.callback({ options: { bus: 3 } })).toBe(false)
		expect(feedbacks().monitors_to_cue_any.callback({ options: {} })).toBe(false)
		const on = feedbacks([[BUS(3), { monitoring_to_cue: true }]])
		expect(on.monitors_to_cue.callback({ options: { bus: 3 } })).toBe(true)
		expect(on.monitors_to_cue.callback({ options: { bus: 4 } })).toBe(false)
		expect(on.monitors_to_cue_any.callback({ options: {} })).toBe(true)
	})

	it("shows a strip whose input isn't connected", () => {
		expect(feedbacks().strip_disconnected.callback({ options: { strip: 1001 } })).toBe(false)
		const off = feedbacks([[`${MIX}.inputs[?(@.id==1001)][0]`, { connected: false, connection_state: 0 }]])
		expect(off.strip_disconnected.callback({ options: { strip: 1001 } })).toBe(true)
		expect(off.strip_disconnected.callback({ options: { strip: 1000 } })).toBe(false)
		// A strip that isn't in the mixer isn't "disconnected"
		expect(off.strip_disconnected.callback({ options: { strip: 4242 } })).toBe(false)
	})

	it('shows identify', () => {
		expect(feedbacks().identify.callback({ options: {} })).toBe(false)
		expect(feedbacks([['$.identity', { identify: true }]]).identify.callback({ options: {} })).toBe(true)
	})
})

describe('meter feedbacks', () => {
	const build = () => {
		let defs: Record<string, any> = {}
		const model = new AnubisModel(fixtureState())
		const meterStore = new MeterStore(2000)
		const meterUse = new MeterUse(() => undefined, 0)
		const self = {
			anubis: { model },
			grBlocks: [
				{
					key: 'gr_strip_1000',
					kind: 'strip',
					stage: 'dynamics',
					id: 1000,
					name: 'MIC 1',
					meterIds: [1000],
					makeup: 0,
				},
			],
			levelMeters: model.levelMeters(false),
			// MIC 1's sends: −20 dB on MIXER, 0 dB on bus 3
			sendGains: new Map([
				[
					1000,
					new Map([
						[0, -200],
						[3, 0],
					]),
				],
			]),
			meterStore,
			meterUse,
			strip: (m: AnubisModel, s: unknown) => resolveStrip(m, null, Number(s)),
			setFeedbackDefinitions: (f: Record<string, any>) => (defs = f),
		} as unknown as ModuleInstance
		UpdateFeedbacks(self)
		return { defs, meterStore, meterUse }
	}
	const image = { width: 72, height: 72 }
	const hold = { ownHold: false, hold: 2 }

	it('draw nothing before any meter push', () => {
		const { defs } = build()
		expect(
			defs.gr_meter.callback({ options: { block: 'gr_strip_1000', range: 20, width: 20, ...hold }, image }),
		).toEqual({})
		expect(
			defs.level_meter.callback({ options: { meter: 'strip_1000', range: 60, width: 20, ...hold }, image }),
		).toEqual({})
	})

	it('draw a gain-reduction bar down the right of the button', () => {
		const { defs, meterStore } = build()
		meterStore.record('gr_strip_1000', 6, Date.now())
		const result = defs.gr_meter.callback({ options: { block: 'gr_strip_1000', range: 20, width: 20, ...hold }, image })
		expect(result.imageBufferPosition).toEqual({ x: 58, y: 0, width: 14, height: 72 })
		expect(result.imageBufferEncoding).toEqual({ pixelFormat: 'RGBA' })
		expect(Buffer.from(result.imageBuffer, 'base64').length).toBe(14 * 72 * 4)
	})

	it('draw gain reduction beside the level bars when the strip has dynamics on', () => {
		const { defs, meterStore } = build()
		const now = Date.now()
		meterStore.record('level_strip_1000', -20, now)
		meterStore.record('gr_strip_1000', 6, now)
		const options = { meter: 'strip_1000', range: 60, width: 10, withGr: true, grRange: 20, ...hold }
		// 10% of 72 is 7 px of level (one channel), so 7 px of GR and a 1 px gap to its left
		const right = defs.level_meter.callback({ options, image })
		expect(right.imageBufferPosition).toEqual({ x: 57, y: 0, width: 15, height: 72 })
		const bottom = defs.level_meter.callback({ options: { ...options, position: 'bottom' }, image })
		expect(bottom.imageBufferPosition).toEqual({ x: 0, y: 57, width: 72, height: 15 })
		// Without the option, or for a strip with no dynamics, only the levels
		expect(defs.level_meter.callback({ options: { ...options, withGr: false }, image }).imageBufferPosition).toEqual({
			x: 65,
			y: 0,
			width: 7,
			height: 72,
		})
		meterStore.record('level_strip_1002', -20, now)
		expect(
			defs.level_meter.callback({ options: { ...options, meter: 'strip_1002' }, image }).imageBufferPosition.width,
		).toBe(7)
	})

	it('draw a strip post-fader on a chosen bus, as the Anubis’s web UI works it out', () => {
		const { defs, meterStore } = build()
		const now = Date.now()
		meterStore.record('level_strip_1000', -20, now)
		const options = { meter: 'strip_1000', range: 60, width: 10, withGr: false, grRange: 20, ...hold }
		const bars = (level: number) =>
			drawLevelTile(7, 72, [{ level, peak: level, clip: false }], [], { range: 60, grRange: 20, grWidth: 0 })
		const draw = (more: object) => defs.level_meter.callback({ options: { ...options, ...more }, image }).imageBuffer
		expect(draw({ pickoff: 'pre', bus: 0 })).toBe(bars(-20))
		expect(draw({ pickoff: 'post', bus: 0 })).toBe(bars(-40)) // −20 in, fader −20
		expect(draw({ pickoff: 'post', bus: 3 })).toBe(bars(-20)) // fader at 0 dB
		expect(draw({ pickoff: 'post', bus: 5 })).toBe(bars(-100)) // not on that bus: off
	})

	it('draw a level bar for each side of a pair', () => {
		const { defs, meterStore } = build()
		meterStore.record('level_strip_1002', -20, Date.now())
		const result = defs.level_meter.callback({ options: { meter: 'strip_1002', range: 60, width: 20, ...hold }, image })
		expect(result.imageBufferPosition).toEqual({ x: 58, y: 0, width: 14, height: 72 })
		const bottom = defs.level_meter.callback({
			options: { meter: 'strip_1002', range: 60, position: 'bottom', width: 20, ...hold },
			image,
		})
		expect(bottom.imageBufferPosition).toEqual({ x: 0, y: 58, width: 72, height: 14 })
		expect(Buffer.from(bottom.imageBuffer, 'base64').length).toBe(72 * 14 * 4)
		const choices = defs.level_meter.options[0].choices.map((c: { id: string }) => c.id)
		expect(choices).toContain('strip_1002')
		expect(choices).toContain('bus_0')
	})

	it('show a clip for the hold time, the connection’s or their own', () => {
		const { defs, meterStore } = build()
		const now = Date.now()
		meterStore.record('level_bus_0_r', -0.1, now - 5000, true)
		meterStore.record('level_bus_0_r', -20, now)
		expect(defs.meter_clip.callback({ options: { meter: 'bus_0', ...hold } })).toBe(false)
		expect(defs.meter_clip.callback({ options: { meter: 'bus_0', ownHold: true, hold: 10 } })).toBe(true)
		expect(defs.meter_clip.callback({ options: { meter: 'bus_9', ...hold } })).toBe(false)
	})

	it('give levels, peaks and clips as values, one channel at a time', () => {
		const { defs, meterStore } = build()
		const value = (what: string, channel = 'level_bus_0_r', more = {}) =>
			defs.level_value.callback({ id: 'a', options: { channel, what, ...hold, ...more } })
		expect(value('level')).toBeNull()
		expect(value('clip')).toBeNull()
		const now = Date.now()
		meterStore.record('level_bus_0_r', -3.5, now - 5000, true)
		meterStore.record('level_bus_0_r', -12, now - 1000)
		meterStore.record('level_bus_0_r', -100, now)
		expect(value('level')).toBe('-∞')
		expect(value('peak')).toBe(-12)
		expect(value('peak', undefined, { ownHold: true, hold: 10 })).toBe(-3.5)
		expect(value('clip')).toBe(false)
		expect(value('clip', undefined, { ownHold: true, hold: 10 })).toBe(true)
		expect(value('level', 'level_bus_0_l')).toBeNull()
		const choices = defs.level_value.options[0].choices
		expect(choices).toContainEqual({ id: 'level_bus_0_r', label: 'MIXER R (bus)' })
		expect(choices.map((c: { id: string }) => c.id)).toContain('level_strip_1003')
	})

	it('give gain reduction and its peak as values', () => {
		const { defs, meterStore } = build()
		const value = (what: string, block = 'gr_strip_1000') =>
			defs.gr_value.callback({ id: 'a', options: { block, what, ...hold } })
		expect(value('gr')).toBeNull()
		const now = Date.now()
		meterStore.record('gr_strip_1000', 6, now - 500)
		meterStore.record('gr_strip_1000', 0, now)
		expect(value('gr')).toBe(0)
		expect(value('peak')).toBe(6)
		expect(value('gr', 'gr_strip_9')).toBeNull()
	})

	it('all say which meters they read, and when they stop', () => {
		const { defs, meterUse } = build()
		const run = (id: string, feedback: string, options: object) =>
			defs[feedback].callback({ id, options: { ...options, ...hold }, image })
		run('a', 'gr_meter', { block: 'gr_strip_1000', range: 20 })
		run('b', 'level_meter', { meter: 'io_154', range: 60 })
		run('c', 'meter_clip', { meter: 'bus_0' })
		run('d', 'level_value', { channel: 'level_io_154_1', what: 'peak' })
		run('e', 'gr_value', { block: 'gr_bus_8', what: 'gr' })
		expect(meterUse.feedbacks(METER_CHANNEL)).toEqual(['a', 'c', 'e'])
		expect(meterUse.feedbacks(IO_METER_CHANNEL)).toEqual(['b', 'd'])
		for (const [id, feedback] of [
			['a', 'gr_meter'],
			['b', 'level_meter'],
			['c', 'meter_clip'],
			['d', 'level_value'],
			['e', 'gr_value'],
		])
			defs[feedback].unsubscribe({ id })
		expect(meterUse.feedbacks()).toEqual([])
		meterUse.stop()
	})
})
