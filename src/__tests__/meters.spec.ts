import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AnubisConnection, type AnubisEvents } from '../anubis.js'
import {
	blockGainReduction,
	channelNames,
	channelReading,
	drawGrBar,
	drawLevelBars,
	FLOOR_DB,
	gainReduction,
	IO_METER_CHANNEL,
	MAX_GR,
	METER_CHANNEL,
	MeterStore,
	parseIoMeters,
	parseMusicMeters,
	toDb,
	type DynamicsBlock,
	levelValue,
	drawLevelTile,
	postFaderDb,
} from '../meters.js'
import { meterChannel, MeterUse } from '../meter-use.js'
import { AnubisModel } from '../model.js'
import type { Json, JsonObject } from '../tree.js'
import { variableDefinitions, variableValues } from '../variables.js'
import { FakeAnubis, fixtureState } from './fake-anubis.js'

const FS = 65536
/** The linear level for a dBFS value, as the Anubis sends it */
const level = (db: number) => Math.round(FS * 10 ** (db / 20))

const METERS_PATH = '$._oem_ui_process_engine.music_meters'
const IO_METERS_PATH = '$._modules[?(@.id==3)][0]'

type Pair = [id: number, inDb: number | null, outDb: number | null]

function meterPush(
	dynamics: Pair[],
	more: { strips?: JsonObject[]; busses?: JsonObject[]; deesser?: Pair[] } = {},
): JsonObject {
	const list = (entries: Pair[], pick: 1 | 2) =>
		entries.map((e) => ({ id: e[0], levels: [e[pick] === null ? 0 : level(e[pick])], levels_hold: [0] }))
	return {
		strips: more.strips ?? [],
		busses: more.busses ?? [],
		eq_in: [],
		eq_out: [],
		dyn_in: list(dynamics, 1),
		dyn_out: list(dynamics, 2),
		deesser_in: list(more.deesser ?? [], 1),
		deesser_out: list(more.deesser ?? [], 2),
	}
}

/** The fixture with dynamics on for MIC 1 (makeup +2.7 dB), the Stream pair and the DYNAMICS bus */
function stateWithDynamics(): JsonObject {
	const state = fixtureState()
	const mixer = ((state._oem_ui_process_engine as JsonObject).music as JsonObject).mixer as JsonObject
	for (const input of mixer.inputs as JsonObject[]) {
		if (input.id === 1000) input.dynamics = { enabled: true, gain: 27 }
		if (input.id === 1200 || input.id === 1201) input.dynamics = { enabled: true, gain: 0 }
	}
	for (const bus of mixer.busses as JsonObject[]) {
		if (bus.id === 8) bus.dynamics = { enabled: true, gain: 0, id: 8 }
	}
	return state
}

/** The fixture with analogue I/O modules as the router lists them */
function stateWithIo(): JsonObject {
	const state = fixtureState()
	state._modules = [
		{ id: 150, type: 150, name: 'XLR 1/2', io_hidden: false, outputs_name: ['', ''] },
		{ id: 152, type: 150, name: 'Phones', io_hidden: false, outputs_name: ['', ''] },
		{ id: 154, type: 151, name: 'Combo 1/2', io_hidden: false, inputs_name: ['', 'Guitar'] },
		{ id: 158, type: 151, name: 'Built-in Mic', io_hidden: false, inputs_name: [''] },
		{ id: 159, type: 151, name: 'Hidden', io_hidden: true, inputs_name: [''] },
		{ id: 1, type: 3, name: 'Stream', inputs_name: [''] },
	]
	return state
}

describe('gain reduction', () => {
	it('is input minus output plus makeup, in dB', () => {
		expect(gainReduction(level(-20), level(-26), 0)).toBeCloseTo(6, 1)
		// Makeup +3 dB lifts the output; the reduction is still 6
		expect(gainReduction(level(-20), level(-23), 30)).toBeCloseTo(6, 1)
	})

	it('reads 0 for a quiet input, never below 0, and caps a closed gate', () => {
		expect(gainReduction(10, 0, 0)).toBe(0)
		expect(gainReduction(level(-20), level(-19), 0)).toBe(0)
		expect(gainReduction(level(-20), 0, 0)).toBe(MAX_GR)
	})

	const block: DynamicsBlock = {
		key: 'gr_strip_1',
		kind: 'strip',
		stage: 'dynamics',
		id: 1,
		name: 'x',
		meterIds: [1, 2],
		makeup: 0,
	}

	it('takes the larger side of a pair, and nothing when its ids are missing', () => {
		const meters = parseMusicMeters(
			meterPush([
				[1, -20, -22],
				[2, -20, -25],
			]),
		)!
		expect(blockGainReduction(block, meters)).toBeCloseTo(5, 1)
		expect(blockGainReduction({ ...block, meterIds: [9] }, meters)).toBeNull()
	})

	it("reads a de-esser from the de-esser's own levels", () => {
		const meters = parseMusicMeters(meterPush([[1, -20, -20]], { deesser: [[1, -20, -24]] }))!
		expect(blockGainReduction(block, meters)).toBeCloseTo(0, 1)
		expect(blockGainReduction({ ...block, stage: 'deesser', meterIds: [1] }, meters)).toBeCloseTo(4, 1)
	})

	it('ignores pushes that are not music meters', () => {
		expect(parseMusicMeters({ strips: [] })).toBeNull()
		expect(parseMusicMeters([] as Json)).toBeNull()
	})
})

describe('levels', () => {
	it('works out a post-fader level as the web UI: level plus send gain, off at −72 dB or with no send', () => {
		expect(postFaderDb(-20, -200)).toBe(-40)
		expect(postFaderDb(-20, 60)).toBe(-14)
		expect(postFaderDb(-72, 0)).toBe(-100)
		expect(postFaderDb(-20, undefined)).toBe(-100)
		expect(postFaderDb(-60, -1445)).toBe(-100)
	})

	it('shows silence as -∞ and any other level as its number', () => {
		expect(levelValue(-100)).toBe('-∞')
		expect(levelValue(-96.3)).toBe(-96.3)
		expect(levelValue(0)).toBe(0)
		expect(levelValue(undefined)).toBeUndefined()
	})

	it('reads dBFS, with silence at the floor', () => {
		expect(toDb(FS)).toBe(0)
		expect(toDb(level(-12))).toBeCloseTo(-12, 1)
		expect(toDb(0)).toBe(FLOOR_DB)
	})

	it("takes strips, buses and the router's channels by id, with the web UI's clip bit", () => {
		const music = parseMusicMeters(
			meterPush([], {
				strips: [{ id: 1000, levels: [level(-10)], ov_clips: [2] }],
				busses: [{ id: 0, levels: [level(-6), level(-7)], ov_clips: [0, 1] }],
			}),
		)!
		expect(channelReading({ from: 'strip', id: 1000 }, music, null)).toEqual({ level: level(-10), clip: true })
		expect(channelReading({ from: 'bus', id: 0, index: 1 }, music, null)).toEqual({ level: level(-7), clip: false })
		expect(channelReading({ from: 'strip', id: 9 }, music, null)).toBeNull()

		const io = parseIoMeters({
			state: {
				_modules: [
					{ id: 154, type: 151, meters: { ins: { levels: [0, level(-3)], ov_clips: [0, 2] } } },
					{ id: 150, type: 150, meters: { outs: { levels: [level(-20), 0] } } },
				],
			},
		})!
		expect(channelReading({ from: 'io', module: 154, direction: 'ins', index: 1 }, null, io)).toEqual({
			level: level(-3),
			clip: true,
		})
		expect(channelReading({ from: 'io', module: 150, direction: 'outs', index: 0 }, null, io)?.level).toBe(level(-20))
		expect(channelReading({ from: 'io', module: 150, direction: 'ins', index: 0 }, null, io)).toBeNull()
		expect(parseIoMeters({ strips: [] })).toBeNull()
	})

	it('names connector channels', () => {
		expect(channelNames('Combo 1/2', 2)).toEqual(['Combo 1', 'Combo 2'])
		expect(channelNames('Combo 1/2 Split', 2)).toEqual(['Combo 1 Split', 'Combo 2 Split'])
		expect(channelNames('Headphone 1', 2)).toEqual(['Headphone 1 L', 'Headphone 1 R'])
		expect(channelNames('Built-in Mic', 1)).toEqual(['Built-in Mic'])
		expect(channelNames('Combo 1/2', 2, ['', 'Guitar'])).toEqual(['Combo 1', 'Guitar'])
	})
})

describe('peak hold', () => {
	it('is the highest reading within the hold, then falls to the current value', () => {
		const store = new MeterStore(2000)
		store.record('m', 8, 0)
		store.record('m', 3, 1000)
		expect(store.current('m')).toBe(3)
		expect(store.peak('m', 1000)).toBe(8)
		store.record('m', 2, 2500)
		expect(store.peak('m', 2500)).toBe(3)
		store.record('m', 1, 3500)
		expect(store.peak('m', 3500)).toBe(2)
	})

	it('takes a higher reading at once', () => {
		const store = new MeterStore(2000)
		store.record('m', 4, 0)
		store.record('m', 6, 1500)
		expect(store.peak('m', 1500)).toBe(6)
	})

	it('can be read with any hold time, and 0 is no hold', () => {
		const store = new MeterStore(2000)
		for (const [t, v] of [
			[0, -6],
			[5000, -20],
			[9000, -30],
		])
			store.record('m', v, t)
		expect(store.peak('m', 9000, 0)).toBe(-30)
		expect(store.peak('m', 9000, 5000)).toBe(-20)
		expect(store.peak('m', 9000, 10000)).toBe(-6)
		expect(store.peak('m', 9000)).toBe(-30)
	})

	it('holds a clip for the hold time', () => {
		const store = new MeterStore(2000)
		store.record('m', -1, 0, true)
		store.record('m', -10, 1000)
		expect(store.clipped('m', 1000)).toBe(true)
		store.record('m', -10, 2500)
		expect(store.clipped('m', 2500)).toBe(false)
		expect(store.clipped('m', 2500, 5000)).toBe(true)
	})

	it('starts again from the next reading after a reset', () => {
		const store = new MeterStore(10000)
		store.record('m', -1, 0, true)
		store.resetPeaks(500)
		expect(store.peak('m', 500)).toBe(-1) // the current reading still shows
		store.record('m', -20, 1000)
		expect(store.peak('m', 1000)).toBe(-20)
		expect(store.clipped('m', 1000)).toBe(false)
	})

	it('shows one decimal, and forgets meters that are gone', () => {
		const store = new MeterStore(0)
		store.record('m', 4.26, 0)
		expect(store.current('m')).toBe(4.3)
		store.retain(new Set())
		expect(store.current('m')).toBeUndefined()
	})
})

describe('what is metered, from the state', () => {
	it('lists strips and buses with dynamics on, a linked pair once', () => {
		const blocks = new AnubisModel(stateWithDynamics()).dynamicsBlocks()
		expect(blocks.map((b) => [b.key, b.meterIds, b.makeup])).toEqual([
			['gr_strip_1000', [1000], 27],
			['gr_strip_1200', [1200, 1201], 0],
			['gr_bus_8', [16, 17], 0],
		])
	})

	it('lists the de-essers in use after the dynamics', () => {
		const state = fixtureState()
		const mixer = ((state._oem_ui_process_engine as JsonObject).music as JsonObject).mixer as JsonObject
		mixer.deesser_authorized = true
		for (const input of mixer.inputs as JsonObject[]) if (input.id === 1001) input.deesser = { enabled: true }
		expect(new AnubisModel(state).dynamicsBlocks()).toEqual([
			{
				key: 'deesser_strip_1001',
				kind: 'strip',
				stage: 'deesser',
				id: 1001,
				name: 'MIC 2',
				meterIds: [1001],
				makeup: 0,
			},
		])
	})

	it('leaves de-essers out without the de-esser licence, as the web UI hides them', () => {
		const state = fixtureState()
		const mixer = ((state._oem_ui_process_engine as JsonObject).music as JsonObject).mixer as JsonObject
		mixer.deesser_authorized = false
		for (const input of mixer.inputs as JsonObject[]) if (input.id === 1001) input.deesser = { enabled: true }
		expect(new AnubisModel(state).dynamicsBlocks()).toEqual([])
	})

	it('lists nothing when no dynamics are on', () => {
		expect(new AnubisModel(fixtureState()).dynamicsBlocks()).toEqual([])
	})

	it("leaves out a bus whose meter ids an input's dynamics already use", () => {
		const state = stateWithDynamics()
		const mixer = ((state._oem_ui_process_engine as JsonObject).music as JsonObject).mixer as JsonObject
		// Bus 2's ids (4, 5) are the CUE1 return inputs
		for (const input of mixer.inputs as JsonObject[]) if (input.id === 4) input.dynamics = { enabled: true, gain: 0 }
		for (const bus of mixer.busses as JsonObject[]) if (bus.id === 2) bus.dynamics = { enabled: true, gain: 0 }
		const bus2 = new AnubisModel(state).dynamicsBlocks().find((b) => b.key === 'gr_bus_2')
		expect(bus2?.meterIds).toEqual([5])
	})

	it('lists a level meter per shown strip (a pair as both sides) and per bus', () => {
		const meters = new AnubisModel(fixtureState()).levelMeters(false)
		expect(meters.filter((m) => m.kind === 'strip').map((m) => [m.key, m.name, m.channels.map((c) => c.key)])).toEqual([
			['strip_1000', 'MIC 1', ['level_strip_1000']],
			['strip_1001', 'MIC 2', ['level_strip_1001']],
			['strip_1002', 'LINE 1/2', ['level_strip_1002', 'level_strip_1003']],
			['strip_1200', 'Stream', ['level_strip_1200', 'level_strip_1201']],
			['strip_1210', 'Stream 3', ['level_strip_1210']],
			['strip_4', 'CUE1', ['level_strip_4', 'level_strip_5']],
		])
		const mixer = meters.find((m) => m.key === 'bus_0')
		expect(mixer?.channels.map((c) => [c.key, c.source])).toEqual([
			['level_bus_0_l', { from: 'bus', id: 0, index: 0 }],
			['level_bus_0_r', { from: 'bus', id: 0, index: 1 }],
		])
		expect(meters.some((m) => m.kind === 'io')).toBe(false)
	})

	it('adds the analogue inputs and outputs that are not hidden, when asked', () => {
		const io = new AnubisModel(stateWithIo()).levelMeters(true).filter((m) => m.kind === 'io')
		expect(io.map((m) => [m.key, m.name, m.channels.map((c) => [c.key, c.name])])).toEqual([
			[
				'io_150',
				'XLR 1/2 out',
				[
					['level_io_150_1', 'XLR 1 out'],
					['level_io_150_2', 'XLR 2 out'],
				],
			],
			[
				'io_152',
				'Phones out',
				[
					['level_io_152_1', 'Phones L out'],
					['level_io_152_2', 'Phones R out'],
				],
			],
			[
				'io_154',
				'Combo 1/2 in',
				[
					['level_io_154_1', 'Combo 1 in'],
					['level_io_154_2', 'Guitar in'],
				],
			],
			['io_158', 'Built-in Mic in', [['level_io_158_1', 'Built-in Mic in']]],
		])
		expect(io[2].channels[1].source).toEqual({ from: 'io', module: 154, direction: 'ins', index: 1 })
	})

	it('defines no variables for meters, and dim and mono only for the buses that have them', () => {
		const model = new AnubisModel(stateWithDynamics())
		for (const names of [Object.keys(variableDefinitions(model)), Object.keys(variableValues(model))]) {
			expect(names.some((k) => /^(gr|level|deesser)_/.test(k))).toBe(false)
			for (const bus of model.busses()) {
				expect(names).toContain(`bus_${bus.id}_mute`)
				expect(names.includes(`bus_${bus.id}_dim`)).toBe(bus.monitors)
				expect(names.includes(`bus_${bus.id}_mono`)).toBe(bus.monitors)
			}
		}
		expect(model.busses().some((b) => b.monitors) && model.busses().some((b) => !b.monitors)).toBe(true)
	})
})

describe('the bar images', () => {
	it('draws gain reduction filled from the top, with a white peak line', () => {
		const image = Buffer.from(drawGrBar(2, 10, { gr: 5, peak: 8 }, { range: 10 }), 'base64')
		expect(image.length).toBe(2 * 10 * 4)
		const pixel = (y: number) => [...image.subarray(y * 8, y * 8 + 4)]
		expect(pixel(0)).toEqual([0xcc, 0x00, 0x00, 0xff]) // filled: red all the way
		expect(pixel(4)).toEqual([0xcc, 0x00, 0x00, 0xff])
		expect(pixel(5)).toEqual([0x30, 0x30, 0x30, 0xff]) // track below the fill
		expect(pixel(7)).toEqual([0xff, 0xff, 0xff, 0xff]) // peak at 8 of 10 dB
	})

	it('draws levels up from the bottom, side by side, with a peak line and a held clip', () => {
		const w = 7
		const h = 24
		const image = Buffer.from(
			drawLevelBars(
				w,
				h,
				[
					{ level: -30, peak: -12, clip: false },
					{ level: -3, peak: -3, clip: true },
				],
				{ range: 48 },
			),
			'base64',
		)
		expect(image.length).toBe(w * h * 4)
		const pixel = (x: number, y: number) => [...image.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)]
		const green = [0x00, 0xb0, 0x00]
		const yellow = [0xff, 0xcc, 0x00]
		const red = [0xcc, 0x00, 0x00]
		const track = [0x30, 0x30, 0x30]
		// Left bar (x 0–2), 2 dB a row: −30 of 48 dB is the bottom 9 rows, green
		expect(pixel(0, 23)).toEqual(green)
		expect(pixel(2, 15)).toEqual(green)
		expect(pixel(0, 14)).toEqual(track)
		// Its peak at −12: 18 rows up
		expect(pixel(0, 6)).toEqual([0xff, 0xff, 0xff])
		// The gap between bars
		expect(pixel(3, 23)).toEqual([0, 0, 0])
		// Right bar (x 4–6): up to −3, yellow above −18, red above −6, the top row red for the clip
		expect(pixel(4, 23)).toEqual(green)
		expect(pixel(4, 8)).toEqual(yellow)
		expect(pixel(4, 2)).toEqual(red)
		expect(pixel(6, 0)).toEqual(red)
	})

	it('draws gain reduction beside the levels in one image', () => {
		const w = 9
		const h = 10
		const image = Buffer.from(
			drawLevelTile(w, h, [{ level: -30, peak: -30, clip: false }], [{ gr: 5, peak: 5 }], {
				range: 60,
				grRange: 10,
				grWidth: 3,
			}),
			'base64',
		)
		expect(image.length).toBe(w * h * 4)
		const px = (x: number, y: number) => [...image.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)]
		expect(px(0, 0)).toEqual([0xcc, 0x00, 0x00]) // GR: red from the top
		expect(px(2, 3)).toEqual([0xcc, 0x00, 0x00])
		expect(px(1, 7)).toEqual([0x30, 0x30, 0x30]) // GR track below 5 of 10 dB
		expect(px(3, 9)).toEqual([0, 0, 0]) // the gap
		expect(px(5, 9)).toEqual([0x00, 0xb0, 0x00]) // level: green from the bottom
		expect(px(5, 0)).toEqual([0x30, 0x30, 0x30]) // −30 of 60 dB: the top half is track
	})

	it('turns both bars for the bottom of the button: levels grow right, gain reduction left', () => {
		const w = 24
		const h = 7
		const rgb = (b64: string, x: number, y: number) => [
			...Buffer.from(b64, 'base64').subarray((y * w + x) * 4, (y * w + x) * 4 + 3),
		]
		const levels = drawLevelBars(
			w,
			h,
			[
				{ level: -30, peak: -30, clip: false },
				{ level: -3, peak: -3, clip: true },
			],
			{ range: 48, horizontal: true },
		)
		expect(Buffer.from(levels, 'base64').length).toBe(w * h * 4)
		// First channel on top (rows 0–2): the left 9 columns green, then the track
		expect(rgb(levels, 0, 0)).toEqual([0x00, 0xb0, 0x00])
		expect(rgb(levels, 7, 2)).toEqual([0x00, 0xb0, 0x00])
		expect(rgb(levels, 12, 0)).toEqual([0x30, 0x30, 0x30])
		// The gap, then the second channel (rows 4–6), red at the right end for the clip
		expect(rgb(levels, 0, 3)).toEqual([0, 0, 0])
		expect(rgb(levels, 23, 6)).toEqual([0xcc, 0x00, 0x00])
		const gr = drawGrBar(w, h, { gr: 12, peak: 12 }, { range: 24, horizontal: true })
		// 12 of 24 dB: the right half filled red from the right edge
		expect(rgb(gr, 23, 3)).toEqual([0xcc, 0x00, 0x00])
		expect(rgb(gr, 5, 3)).toEqual([0x30, 0x30, 0x30])
	})
})

describe('the meter subscriptions', () => {
	let fake: FakeAnubis
	let url: string
	let connection: AnubisConnection | null
	let pushes: [string, Json][]
	let loads: number

	const events: AnubisEvents = {
		log: () => undefined,
		status: () => undefined,
		loaded: () => {
			loads++
		},
		changed: () => undefined,
		meters: (channel, value) => pushes.push([channel, value]),
	}

	const waitFor = async (check: () => boolean, ms = 3000): Promise<void> => {
		const end = Date.now() + ms
		while (!check()) {
			if (Date.now() > end) throw new Error('timed out')
			await new Promise((resolve) => setTimeout(resolve, 10))
		}
	}

	beforeEach(async () => {
		fake = new FakeAnubis()
		fake.state = stateWithDynamics()
		url = await fake.start()
		connection = null
		pushes = []
		loads = 0
	})

	afterEach(async () => {
		await connection?.stop()
		await fake.close()
		expect(fake.forbidden).toEqual([])
	})

	const start = async () => {
		connection = new AnubisConnection({ url, meterRetryMs: 50, retryMs: 50 }, events)
		connection.start()
		await waitFor(() => loads === 1)
		return connection
	}
	const pause = async (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms))
	const onlyMeta = () => expect(fake.channelsReceived().every((c) => c.startsWith('/meta/'))).toBe(true)

	it('are not made unless meters are asked for', async () => {
		await start()
		fake.pushOn(METER_CHANNEL, METERS_PATH, meterPush([[1000, -20, -26]]))
		await pause()
		expect(fake.subscriptions()).toEqual(['/ravenna/settings', '/ravenna/errors'])
		expect(pushes).toEqual([])
	})

	it('start and stop while connected, with nothing else sent and the connection kept', async () => {
		const c = await start()
		c.setMeters([METER_CHANNEL])
		await waitFor(() => fake.subscribedNow().includes(METER_CHANNEL))
		expect(fake.subscribedNow()).not.toContain(IO_METER_CHANNEL)
		const value = meterPush([[1000, -20, -26]])
		fake.pushOn(METER_CHANNEL, METERS_PATH, value)
		await waitFor(() => pushes.length === 1)
		expect(pushes[0]).toEqual([METER_CHANNEL, value])
		c.setMeters([])
		await waitFor(() => !fake.subscribedNow().includes(METER_CHANNEL))
		// One that was already on its way is ignored
		fake.pushOn(METER_CHANNEL, METERS_PATH, value)
		await pause()
		expect(pushes).toHaveLength(1)
		expect(fake.channelsReceived().filter((m) => m === '/meta/handshake')).toHaveLength(1)
		onlyMeta()
	})

	it("pass the router's meters on too when asked", async () => {
		const c = await start()
		c.setMeters([METER_CHANNEL, IO_METER_CHANNEL])
		await waitFor(() => fake.subscribedNow().includes(IO_METER_CHANNEL))
		const value = { state: { _modules: [{ id: 154, meters: { ins: { levels: [1, 2] } } }] } }
		fake.pushOn(IO_METER_CHANNEL, IO_METERS_PATH, value)
		await waitFor(() => pushes.length === 1)
		expect(pushes[0]).toEqual([IO_METER_CHANNEL, value])
		onlyMeta()
	})

	it('ask for nothing but the two meter channels', async () => {
		const c = await start()
		c.setMeters(['/ravenna/status', '/service/ravenna/commands'])
		await pause()
		expect(fake.subscriptions()).toEqual(['/ravenna/settings', '/ravenna/errors'])
	})

	it('end up as last asked when that changes quickly', async () => {
		const c = await start()
		for (const channels of [[METER_CHANNEL], [], [IO_METER_CHANNEL], [METER_CHANNEL], []]) c.setMeters(channels)
		await pause()
		expect(fake.subscribedNow()).toEqual(['/ravenna/settings', '/ravenna/errors'])
		for (const channels of [[], [METER_CHANNEL, IO_METER_CHANNEL], [IO_METER_CHANNEL]]) c.setMeters(channels)
		await pause()
		expect(fake.subscribedNow()).toEqual(['/ravenna/settings', '/ravenna/errors', IO_METER_CHANNEL])
	})

	it('are made again after reconnecting', async () => {
		const c = await start()
		c.setMeters([METER_CHANNEL])
		await waitFor(() => fake.subscribedNow().includes(METER_CHANNEL))
		fake.dropClient()
		await waitFor(() => loads === 2)
		await waitFor(() => fake.subscribedNow().includes(METER_CHANNEL))
		expect(fake.subscriptions().filter((s) => s === METER_CHANNEL)).toHaveLength(2)
	})

	it('are tried again when refused, without losing the connection', async () => {
		fake.refuseMeters = 2
		const c = await start()
		c.setMeters([METER_CHANNEL])
		await waitFor(() => fake.subscriptions().filter((s) => s === METER_CHANNEL).length === 3)
		fake.pushOn(METER_CHANNEL, METERS_PATH, meterPush([[1000, -20, -26]]))
		await waitFor(() => pushes.length === 1)
		expect(loads).toBe(1)
	})
})

describe('which meters are in use', () => {
	it('is the channels of the feedbacks that read them, kept a moment after the last goes', async () => {
		const seen: string[][] = []
		const use: MeterUse = new MeterUse(() => seen.push(use.channels), 30)
		const pause = async (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
		use.use('a', 'gr_strip_1000')
		use.use('a', 'gr_strip_1000')
		use.use('b', 'bus_0')
		expect(seen).toEqual([[METER_CHANNEL]])
		// Its options now name an analogue input
		use.use('b', 'level_io_154_1')
		expect(seen.at(-1)).toEqual([METER_CHANNEL, IO_METER_CHANNEL])
		// Removed and added again, as editing a button does: nothing changes
		use.release('a')
		use.use('c', 'strip_1000')
		await pause(60)
		expect(seen).toHaveLength(2)
		use.release('c')
		use.release('c')
		expect(use.channels).toContain(METER_CHANNEL)
		await pause(60)
		expect(seen.at(-1)).toEqual([IO_METER_CHANNEL])
		use.stop()
	})

	it('reads the channel from the key', () => {
		for (const key of ['io_154', 'level_io_154_1']) expect(meterChannel(key)).toBe(IO_METER_CHANNEL)
		for (const key of ['strip_1', 'level_strip_1', 'level_bus_0_l', 'gr_bus_8', 'deesser_strip_1', ''])
			expect(meterChannel(key)).toBe(METER_CHANNEL)
	})
})
