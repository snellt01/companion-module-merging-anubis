import { afterEach, describe, expect, it } from 'vitest'
import { AnubisConnection } from '../anubis.js'
import { AnubisModel } from '../model.js'
import { applyChange } from '../tree.js'
import { variableDefinitions, variableValues } from '../variables.js'
import {
	channelSection,
	dynamicsBandOn,
	dynamicsThreshold,
	isAllowedWrite,
	type Write,
	WriteRefused,
} from '../writes.js'
import { FakeAnubis, fixtureState } from './fake-anubis.js'

const MIX = '$._oem_ui_process_engine.music.mixer'
const INPUT = (id: number) => `${MIX}.inputs[?(@.id==${id})][0]`
const BAND = (id: number, band: number) => `${INPUT(id)}.dynamics.dynamics_bands[${band}]`

const model = () => new AnubisModel(fixtureState())
const withDsp = (free: { eqs?: number; dynamics?: number }) => {
	const tree = fixtureState()
	applyChange(tree, `${MIX}.dsp_ressources`, {
		max_eqs: 56,
		allocated_eqs: 56 - (free.eqs ?? 10),
		max_dynamics: 64,
		allocated_dynamics: 64 - (free.dynamics ?? 10),
	})
	return new AnubisModel(tree)
}
const sent = (w: Write | null) => {
	expect(w).not.toBeNull()
	expect(isAllowedWrite(w!)).toBe(true)
	return { path: w!.path, value: w!.value }
}

describe('a channel’s processing in the model', () => {
	it('reads EQ and dynamics on/off and the compressor and limiter bands', () => {
		expect(model().processing(1000)).toEqual({
			eq: false,
			dynamics: false,
			comp: { threshold: -200, on: true },
			lim: { threshold: 0, on: false },
		})
		expect(model().processing(1200)?.lim).toEqual({ threshold: -80, on: true })
		expect(model().processing(4)).toBeNull() // a cue return: no bands
	})
})

describe('channelSection', () => {
	it('turns EQ or dynamics on with {enabled} on the input’s block', () => {
		expect(sent(channelSection(model(), 1000, 'eq', 'toggle'))).toEqual({
			path: `${INPUT(1000)}.eq`,
			value: { enabled: true },
		})
		expect(sent(channelSection(model(), 1000, 'dynamics', 'on'))).toEqual({
			path: `${INPUT(1000)}.dynamics`,
			value: { enabled: true },
		})
		expect(channelSection(model(), 1000, 'eq', 'off')).toBeNull()
	})

	it('writes a linked pair once, to its first strip', () => {
		expect(sent(channelSection(model(), 1002, 'eq', 'on')).path).toBe(`${INPUT(1002)}.eq`)
		expect(() => channelSection(model(), 1003, 'eq', 'on')).toThrow(/hidden half/)
	})

	it('refuses turning one on when the mixer has too few left; a pair needs two', () => {
		expect(() => channelSection(withDsp({ eqs: 0 }), 1000, 'eq', 'on')).toThrow(/no EQ left/)
		expect(() => channelSection(withDsp({ dynamics: 1 }), 1002, 'dynamics', 'on')).toThrow(/no dynamics left/)
		expect(channelSection(withDsp({ dynamics: 1 }), 1000, 'dynamics', 'on')).not.toBeNull()
	})

	it('refuses strips without an effect section', () => {
		expect(() => channelSection(model(), 4, 'eq', 'on')).toThrow(WriteRefused)
		expect(() => channelSection(model(), 4242, 'eq', 'on')).toThrow(/no strip/)
		expect(() => channelSection(model(), 1000, 'deesser' as never, 'on')).toThrow(WriteRefused)
	})
})

describe('dynamicsBandOn', () => {
	it('puts the compressor or limiter in or out with the band’s bypass', () => {
		expect(sent(dynamicsBandOn(model(), 1000, 'lim', 'toggle'))).toEqual({
			path: BAND(1000, 3),
			value: { bypass: false },
		})
		expect(sent(dynamicsBandOn(model(), 1000, 'comp', 'toggle'))).toEqual({
			path: BAND(1000, 2),
			value: { bypass: true },
		})
		expect(dynamicsBandOn(model(), 1000, 'comp', 'on')).toBeNull()
		expect(() => dynamicsBandOn(model(), 1000, 'gate' as never, 'on')).toThrow(WriteRefused)
	})
})

describe('dynamicsThreshold', () => {
	it('sets or steps a threshold in tenths of a dB', () => {
		expect(sent(dynamicsThreshold(model(), 1000, 'comp', { to: -34.6 }))).toEqual({
			path: BAND(1000, 2),
			value: { threshold: -346 },
		})
		expect(sent(dynamicsThreshold(model(), 1200, 'lim', { by: -1 })).value).toEqual({ threshold: -90 })
		expect(dynamicsThreshold(model(), 1000, 'comp', { to: -20 })).toBeNull()
	})

	it('keeps to the web UI’s ranges: compressor −96…0 dB, limiter −144…0 dB', () => {
		expect(dynamicsThreshold(model(), 1000, 'comp', { to: -200 })?.value).toEqual({ threshold: -960 })
		expect(dynamicsThreshold(model(), 1000, 'lim', { to: -200 })?.value).toEqual({ threshold: -1440 })
		expect(dynamicsThreshold(model(), 1200, 'comp', { by: 30 })?.value).toEqual({ threshold: 0 })
	})
})

describe('isAllowedWrite for processing', () => {
	const allowed = (path: string, value: Record<string, unknown>) => isAllowedWrite({ path, value: value as never })

	it('allows only enabled on EQ and dynamics, and bypass and threshold on the compressor and limiter', () => {
		expect(allowed(`${INPUT(1000)}.eq`, { enabled: true })).toBe(true)
		expect(allowed(`${INPUT(1000)}.deesser`, { enabled: true })).toBe(false)
		expect(allowed(`${INPUT(1000)}.eq`, { linked: true })).toBe(false)
		expect(allowed(`${INPUT(1000)}.dynamics`, { gain: 10 })).toBe(false)
		expect(allowed(BAND(1000, 2), { threshold: -960 })).toBe(true)
		expect(allowed(BAND(1000, 2), { threshold: -961 })).toBe(false)
		expect(allowed(BAND(1000, 3), { threshold: -1440 })).toBe(true)
		expect(allowed(BAND(1000, 3), { threshold: 1 })).toBe(false)
		expect(allowed(BAND(1000, 2), { threshold: '-20' })).toBe(false)
		expect(allowed(BAND(1000, 2), { ratio: 4 })).toBe(false)
		expect(allowed(BAND(1000, 0), { bypass: true })).toBe(false)
		expect(allowed(`${MIX}.busses[?(@.id==8)][0].dynamics`, { enabled: true })).toBe(false)
	})
})

describe('processing variables', () => {
	it('gives each channel its EQ, dynamics, compressor and limiter state', () => {
		const m = model()
		const defs = variableDefinitions(m)
		expect(defs.strip_1200_comp_threshold).toBeDefined()
		expect(defs.strip_1201_comp_threshold).toBeUndefined() // the pair's hidden half
		expect(variableValues(m)).toMatchObject({
			strip_1200_eq: false,
			strip_1200_dynamics: false,
			strip_1200_comp: true,
			strip_1200_comp_threshold: '-14.0',
			strip_1200_lim: true,
			strip_1200_lim_threshold: '-8.0',
		})
	})
})

describe('processing writes through the pretend Anubis', () => {
	let fake: FakeAnubis | null = null
	let connection: AnubisConnection | null = null

	afterEach(async () => {
		await connection?.stop()
		await fake?.close()
	})

	it('publishes the threshold once and nothing else', async () => {
		fake = new FakeAnubis()
		const url = await fake.start()
		let latest: AnubisModel | null = null
		connection = new AnubisConnection(
			{ url, retryMs: 50 },
			{ log: () => undefined, status: () => undefined, loaded: (m) => (latest = m), changed: (m) => (latest = m) },
		)
		fake.expect(BAND(1210, 2), { threshold: -250 })
		connection.start()
		const end = Date.now() + 3000
		while (!latest && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
		expect(await connection.write(dynamicsThreshold(latest!, 1210, 'comp', { to: -25 })!)).toBe(true)
		expect(fake.published).toEqual([{ path: BAND(1210, 2), value: { threshold: -250 } }])
		expect(fake.forbidden).toEqual([])
	})
})
