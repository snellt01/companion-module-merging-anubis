import type { CompanionMigrationAction } from '@companion-module/base'
import { afterEach, describe, expect, it } from 'vitest'
import { AnubisConnection } from '../anubis.js'
import { AnubisModel } from '../model.js'
import { applyChange } from '../tree.js'
import { UpgradeScripts } from '../upgrades.js'
import { variableDefinitions, variableValues } from '../variables.js'
import { BUS_SETTINGS, busSetting, CHANNEL_SETTINGS, channelSetting } from '../processing.js'
import {
	busEqBandOn,
	busEqBandParam,
	busEqBands,
	busEqBandType,
	busDynAutoMakeup,
	busDynBandOn,
	busDynMakeup,
	busDynOn,
	busDynParam,
	busEqOn,
	channelSection,
	dynamicsAutoMakeup,
	dynamicsBandOn,
	dynamicsMakeup,
	dynamicsParam,
	dynamicsSidechain,
	dynamicsThreshold,
	eqBandOn,
	eqBandParam,
	eqBandType,
	isAllowedWrite,
	newEqBands,
	sectionLink,
	type Write,
	WriteRefused,
} from '../writes.js'
import { FakeAnubis, fixtureState } from './fake-anubis.js'

const MIX = '$._oem_ui_process_engine.music.mixer'
const INPUT = (id: number) => `${MIX}.inputs[?(@.id==${id})][0]`
const BAND = (id: number, band: number) => `${INPUT(id)}.dynamics.dynamics_bands[${band}]`
const EQB = (id: number, band: number) => `${INPUT(id)}.eq.eq_bands[${band}]`

const model = () => new AnubisModel(fixtureState())
/** The fixture with some changes made to its state first */
const modelWith = (...changes: [path: string, value: Record<string, unknown>][]) => {
	const tree = fixtureState()
	for (const [path, value] of changes) applyChange(tree, path, value as never)
	return new AnubisModel(tree)
}
const dynOn = (id: number): [string, Record<string, unknown>] => [`${INPUT(id)}.dynamics`, { enabled: true }]
const eqOn = (id: number): [string, Record<string, unknown>] => [`${INPUT(id)}.eq`, { enabled: true }]
const bandIn = (id: number, band: number): [string, Record<string, unknown>] => [BAND(id, band), { bypass: false }]
/** The fixture with the sections on (and every dynamics band of 1000 in), as the web UI needs before a band can change */
const on = () => modelWith(eqOn(1000), dynOn(1000), bandIn(1000, 0), bandIn(1000, 3), dynOn(1200), dynOn(1210))
const BUS = (id: number) => `${MIX}.busses[?(@.id==${id})][0]`
const BUSB = (id: number, band: number) => `${BUS(id)}.eq.eq_bands[${band}]`
const withDsp = (free: { eqs?: number; dynamics?: number }) =>
	modelWith([
		`${MIX}.dsp_ressources`,
		{
			max_eqs: 56,
			allocated_eqs: 56 - (free.eqs ?? 10),
			max_dynamics: 64,
			allocated_dynamics: 64 - (free.dynamics ?? 10),
		},
	])
const sent = (w: Write | null) => {
	expect(w).not.toBeNull()
	expect(isAllowedWrite(w!)).toBe(true)
	return { path: w!.path, value: w!.value }
}
const sentAll = (ws: Write[] | null) => {
	expect(ws).not.toBeNull()
	return ws!.map(sent)
}

describe('a channel’s processing in the model', () => {
	it('reads the EQ, its bands, the dynamics section and all four bands', () => {
		expect(model().processing(1000)).toEqual({
			eq: false,
			eqLink: false,
			eqBands: [63, 250, 1000, 4000].map((freq) => ({ type: 2, freq, gain: 0, q: 10, on: true })),
			dynamics: false,
			dynLink: false,
			makeup: 0,
			autoMakeup: false,
			sidechain: -1,
			partnerInput: -1,
			gate: { threshold: -1440, ratio: 0.03125, attack: 100, release: 12000, on: false },
			exp: { threshold: -1440, ratio: 1, attack: 100, release: 12000, on: true },
			comp: { threshold: -200, ratio: 4, attack: 2000, release: 200000, on: true },
			lim: { threshold: 0, ratio: 32, attack: 100, release: 50000, on: false },
		})
		const pair = model().processing(1200)!
		expect(pair.lim).toMatchObject({ threshold: -80, on: true })
		expect(pair).toMatchObject({ eqLink: true, dynLink: true, makeup: 30, partnerInput: 1201 })
		expect(pair.eqBands[1]).toEqual({ type: 1, freq: 120, gain: -3.5, q: 7, on: true })
		expect(model().processing(4)).toBeNull() // a cue return: no bands
	})
})

describe('channelSection (EQ: on/off, Dynamics (Global): on/off)', () => {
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

describe('sectionLink (EQ: link, Dynamics (Global): link)', () => {
	it('writes {linked} to both inputs of the pair, as the link button does', () => {
		expect(sentAll(sectionLink(model(), 1002, 'eq', 'toggle'))).toEqual([
			{ path: `${INPUT(1002)}.eq`, value: { linked: false } },
			{ path: `${INPUT(1003)}.eq`, value: { linked: false } },
		])
		expect(sentAll(sectionLink(model(), 1002, 'dynamics', 'off')).map((w) => w.path)).toEqual([
			`${INPUT(1002)}.dynamics`,
			`${INPUT(1003)}.dynamics`,
		])
		expect(sectionLink(model(), 1002, 'eq', 'on')).toBeNull()
	})

	it('refuses a channel that isn’t half of a pair', () => {
		expect(() => sectionLink(model(), 1000, 'eq', 'on')).toThrow(/isn't a linked pair/)
	})
})

describe('dynamicsBandOn (Dynamics (Gate|Compressor|Limiter): in/out)', () => {
	it('puts the gate, compressor or limiter in or out with the band’s bypass', () => {
		const m = modelWith(dynOn(1000))
		expect(sent(dynamicsBandOn(m, 1000, 'gate', 'toggle'))).toEqual({
			path: BAND(1000, 0),
			value: { bypass: false },
		})
		// the web UI has no expander button
		expect(() => dynamicsBandOn(m, 1000, 'exp', 'off')).toThrow(/no expander control/)
		expect(sent(dynamicsBandOn(m, 1000, 'comp', 'toggle'))).toEqual({
			path: BAND(1000, 2),
			value: { bypass: true },
		})
		expect(sent(dynamicsBandOn(m, 1000, 'lim', 'toggle')).path).toBe(BAND(1000, 3))
		expect(dynamicsBandOn(m, 1000, 'comp', 'on')).toBeNull()
		expect(() => dynamicsBandOn(m, 1000, 'deesser' as never, 'on')).toThrow(WriteRefused)
	})

	it('is refused while the dynamics are off: the web UI disables the band buttons', () => {
		expect(() => dynamicsBandOn(model(), 1000, 'comp', 'toggle')).toThrow(/turn the dynamics on/)
	})
})

describe('dynamicsParam (Dynamics (…): threshold, ratio, attack or release)', () => {
	it('sets or steps a threshold in tenths of a dB, in each band’s range', () => {
		expect(sent(dynamicsThreshold(on(), 1000, 'comp', { to: -34.6 }))).toEqual({
			path: BAND(1000, 2),
			value: { threshold: -346 },
		})
		expect(sent(dynamicsThreshold(on(), 1200, 'lim', { by: -1 })).value).toEqual({ threshold: -90 })
		expect(dynamicsThreshold(on(), 1000, 'comp', { to: -20 })).toBeNull()
		expect(dynamicsParam(on(), 1000, 'comp', 'threshold', { to: -200 })?.value).toEqual({ threshold: -960 })
		expect(dynamicsParam(on(), 1000, 'lim', 'threshold', { to: -200 })?.value).toEqual({ threshold: -1440 })
		expect(dynamicsParam(on(), 1000, 'gate', 'threshold', { to: -50 })?.value).toEqual({ threshold: -500 })
		expect(dynamicsParam(on(), 1200, 'comp', 'threshold', { by: 30 })?.value).toEqual({ threshold: 0 })
	})

	it('sets a ratio to one decimal in the band’s range, steps it along the knob’s log scale', () => {
		expect(sent(dynamicsParam(on(), 1000, 'comp', 'ratio', { to: 2.54 }))).toEqual({
			path: BAND(1000, 2),
			value: { ratio: 2.5 },
		})
		expect(dynamicsParam(on(), 1000, 'comp', 'ratio', { to: 50 })?.value).toEqual({ ratio: 32 })
		expect(dynamicsParam(on(), 1000, 'comp', 'ratio', { by: -100 })?.value).toEqual({ ratio: 1 })
		expect(dynamicsParam(on(), 1000, 'comp', 'ratio', { by: 1 })?.value).toEqual({ ratio: 4.2 })
		expect(dynamicsParam(on(), 1000, 'comp', 'ratio', { by: -1 })?.value).toEqual({ ratio: 3.9 })
		// the Anubis keeps ratios as 32-bit floats: 4.2 reads back as 4.1999998
		const f32 = modelWith(dynOn(1000), [BAND(1000, 2), { ratio: 4.1999998092651367 }])
		expect(dynamicsParam(f32, 1000, 'comp', 'ratio', { to: 4.2 })).toBeNull()
		expect(dynamicsParam(f32, 1000, 'comp', 'ratio', { by: 1 })?.value).toEqual({ ratio: 4.4 })
		expect(dynamicsParam(f32, 1000, 'comp', 'ratio', { by: -1 })?.value).toEqual({ ratio: 4 })
		// the web UI has no expander control: none of its settings are written
		expect(() => dynamicsParam(on(), 1000, 'exp', 'ratio', { to: 0.5 })).toThrow(/no expander control/)
		expect(() => dynamicsParam(on(), 1000, 'exp', 'threshold', { by: 1 })).toThrow(/no expander control/)
	})

	it('has no ratio for the gate (1:32) or the limiter (32:1): the web UI can’t set them', () => {
		expect(() => dynamicsParam(on(), 1000, 'gate', 'ratio', { to: 0.5 })).toThrow(/no ratio/)
		expect(() => dynamicsParam(on(), 1000, 'lim', 'ratio', { to: 10 })).toThrow(/no ratio/)
	})

	it('is refused while the dynamics are off, and (but for the threshold) while the band is out, as the web UI', () => {
		expect(() => dynamicsParam(model(), 1000, 'comp', 'threshold', { by: 1 })).toThrow(/turn the dynamics on/)
		const m = modelWith(dynOn(1000))
		expect(m.processing(1000)!.lim.on).toBe(false)
		expect(sent(dynamicsParam(m, 1000, 'lim', 'threshold', { by: -1 })).value).toEqual({ threshold: -10 })
		expect(() => dynamicsParam(m, 1000, 'lim', 'attack', { by: 1 })).toThrow(/put the limiter in/)
		expect(() => dynamicsParam(m, 1000, 'gate', 'release', { to: 100 })).toThrow(/put the gate in/)
	})

	it('sets attack and release in ms (sent as whole µs), steps them along the knob’s log scale', () => {
		expect(sent(dynamicsParam(on(), 1000, 'comp', 'attack', { to: 12.34 }))).toEqual({
			path: BAND(1000, 2),
			value: { attack: 12340 },
		})
		expect(sent(dynamicsParam(on(), 1000, 'comp', 'release', { by: 1 })).value).toEqual({ release: 214154 })
		expect(dynamicsParam(on(), 1000, 'comp', 'attack', { by: 1 })?.value).toEqual({ attack: 2202 })
		expect(dynamicsParam(on(), 1000, 'gate', 'attack', { by: -1 })).toBeNull() // already at 0.1 ms
		expect(dynamicsParam(on(), 1000, 'comp', 'attack', { to: 0.01 })?.value).toEqual({ attack: 100 })
		expect(dynamicsParam(on(), 1000, 'lim', 'release', { to: 10 })).toBeNull() // already at its 50 ms floor
		expect(dynamicsParam(on(), 1000, 'gate', 'release', { to: 5000 })?.value).toEqual({ release: 2000000 })
	})
})

describe('makeup and auto makeup (Dynamics (Global))', () => {
	it('sets or steps the makeup gain in tenths, ±36 dB, only while the dynamics are on', () => {
		expect(() => dynamicsMakeup(model(), 1000, { to: 3 })).toThrow(/turn the dynamics on/)
		const m = modelWith(dynOn(1000))
		expect(sent(dynamicsMakeup(m, 1000, { to: 3.5 }))).toEqual({ path: `${INPUT(1000)}.dynamics`, value: { gain: 35 } })
		expect(dynamicsMakeup(m, 1000, { by: 50 })?.value).toEqual({ gain: 360 })
		expect(dynamicsMakeup(m, 1000, { to: 0 })).toBeNull()
	})

	it('turns auto makeup on or off, only while the dynamics are on', () => {
		expect(() => dynamicsAutoMakeup(model(), 1000, 'on')).toThrow(/turn the dynamics on/)
		expect(sent(dynamicsAutoMakeup(modelWith(dynOn(1000)), 1000, 'toggle'))).toEqual({
			path: `${INPUT(1000)}.dynamics`,
			value: { auto_gain: true },
		})
	})
})

describe('dynamicsSidechain (Dynamics (Global): key input)', () => {
	it('keys from another input whose dynamics are on, as the web UI offers', () => {
		expect(() => dynamicsSidechain(model(), 1000, -1)).toThrow(/turn the dynamics on/)
		expect(() => dynamicsSidechain(modelWith(dynOn(1000)), 1000, 1210)).toThrow(/dynamics are off/)
		expect(sentAll(dynamicsSidechain(on(), 1000, 1210))).toEqual([
			{ path: `${INPUT(1000)}.dynamics`, value: { dynamics_sidechain: 1210 } },
		])
		expect(() => dynamicsSidechain(on(), 1000, 1000)).toThrow(/own dynamics/)
		expect(dynamicsSidechain(on(), 1000, -1)).toBeNull()
	})

	it('writes both sides of a pair whose dynamics are linked (the Anubis doesn’t mirror it)', () => {
		expect(sentAll(dynamicsSidechain(on(), 1200, 1210)).map((w) => w.path)).toEqual([
			`${INPUT(1200)}.dynamics`,
			`${INPUT(1201)}.dynamics`,
		])
	})
})

describe('EQ bands (EQ: band in/out, type, frequency, gain or Q)', () => {
	it('puts a band in or out and sets its type', () => {
		expect(sent(eqBandOn(on(), 1000, 2, 'toggle'))).toEqual({ path: EQB(1000, 1), value: { bypass: true } })
		expect(sent(eqBandType(on(), 1000, 1, 0))).toEqual({ path: EQB(1000, 0), value: { type: 0 } })
		expect(eqBandType(on(), 1000, 1, 2)).toBeNull()
		expect(() => eqBandType(on(), 1000, 1, 5)).toThrow(WriteRefused)
		expect(() => eqBandOn(on(), 1000, 5, 'on')).toThrow(/isn't 1–4/)
	})

	it('is refused while the EQ is off: the web UI disables every band control', () => {
		expect(() => eqBandOn(model(), 1000, 2, 'toggle')).toThrow(/turn the EQ on/)
		expect(() => eqBandType(model(), 1000, 1, 0)).toThrow(/turn the EQ on/)
		expect(() => eqBandParam(model(), 1000, 1, 'freq', { by: 1 })).toThrow(/turn the EQ on/)
	})

	it('has no gain on a cut and a Q only on a peak, as the web UI', () => {
		const m = modelWith(eqOn(1000), [EQB(1000, 0), { type: 0 }], [EQB(1000, 1), { type: 1 }])
		expect(() => eqBandParam(m, 1000, 1, 'gain', { to: 3 })).toThrow(/low cut: it has no gain/)
		expect(() => eqBandParam(m, 1000, 1, 'q', { to: 3 })).toThrow(/only a peak band has a Q/)
		expect(() => eqBandParam(m, 1000, 2, 'q', { to: 3 })).toThrow(/only a peak band has a Q/)
		expect(sent(eqBandParam(m, 1000, 2, 'gain', { to: 3 })).value).toEqual({ gain: 3 })
		expect(sent(eqBandParam(m, 1000, 1, 'freq', { to: 80 })).value).toEqual({ freq: 80 })
	})

	it('sets frequency (whole Hz) and Q (whole, 1–100), stepping along their log knobs, and gain (to 0.1, ±24)', () => {
		expect(sent(eqBandParam(on(), 1000, 3, 'freq', { to: 2500.4 }))).toEqual({
			path: EQB(1000, 2),
			value: { freq: 2500 },
		})
		expect(eqBandParam(on(), 1000, 3, 'freq', { by: 1 })?.value).toEqual({ freq: 1069 })
		expect(eqBandParam(on(), 1000, 3, 'freq', { by: -1 })?.value).toEqual({ freq: 935 })
		expect(eqBandParam(on(), 1000, 1, 'freq', { by: 1 })?.value).toEqual({ freq: 71 })
		expect(eqBandParam(on(), 1000, 1, 'q', { by: 1 })?.value).toEqual({ Q: 11 })
		expect(eqBandParam(on(), 1000, 4, 'freq', { to: 30000 })?.value).toEqual({ freq: 20000 })
		expect(sent(eqBandParam(on(), 1000, 1, 'gain', { to: -3.46 })).value).toEqual({ gain: -3.5 })
		expect(eqBandParam(on(), 1000, 1, 'gain', { to: 0.04 })).toBeNull() // snaps to 0, as the knob
		expect(eqBandParam(on(), 1000, 1, 'gain', { by: 30 })?.value).toEqual({ gain: 24 })
		expect(sent(eqBandParam(on(), 1000, 1, 'q', { to: 12.4 })).value).toEqual({ Q: 12 })
		expect(eqBandParam(on(), 1000, 1, 'q', { by: -100 })?.value).toEqual({ Q: 1 })
		expect(() => eqBandParam(on(), 1000, 1, 'type' as never, { to: 1 })).toThrow(WriteRefused)
	})
})

describe('isAllowedWrite for processing', () => {
	const allowed = (path: string, value: Record<string, unknown>) => isAllowedWrite({ path, value: value as never })

	it('allows each EQ and dynamics field only in the web UI’s range and type', () => {
		expect(allowed(`${INPUT(1000)}.eq`, { enabled: true })).toBe(true)
		expect(allowed(`${INPUT(1000)}.eq`, { linked: true })).toBe(true)
		expect(allowed(`${INPUT(1000)}.deesser`, { enabled: true })).toBe(false)
		expect(allowed(`${INPUT(1000)}.dynamics`, { gain: 360 })).toBe(true)
		expect(allowed(`${INPUT(1000)}.dynamics`, { gain: 361 })).toBe(false)
		expect(allowed(`${INPUT(1000)}.dynamics`, { auto_gain: true })).toBe(true)
		expect(allowed(`${INPUT(1000)}.dynamics`, { dynamics_sidechain: -1 })).toBe(true)
		expect(allowed(`${INPUT(1000)}.dynamics`, { dynamics_sidechain: -2 })).toBe(false)
		expect(allowed(BAND(1000, 2), { threshold: -960 })).toBe(true)
		expect(allowed(BAND(1000, 2), { threshold: -961 })).toBe(false)
		expect(allowed(BAND(1000, 0), { threshold: -1440 })).toBe(true)
		expect(allowed(BAND(1000, 3), { threshold: 1 })).toBe(false)
		expect(allowed(BAND(1000, 2), { threshold: '-20' })).toBe(false)
		expect(allowed(BAND(1000, 2), { ratio: 4.5 })).toBe(true)
		expect(allowed(BAND(1000, 2), { ratio: 0.5 })).toBe(false)
		expect(allowed(BAND(1000, 2), { ratio: 4.55 })).toBe(false)
		expect(allowed(BAND(1000, 1), { ratio: 0.5 })).toBe(false) // no expander control in the web UI
		expect(allowed(BAND(1000, 1), { bypass: true })).toBe(false)
		expect(allowed(BAND(1000, 0), { ratio: 0.03125 })).toBe(false) // the gate's is fixed
		expect(allowed(BAND(1000, 3), { ratio: 32 })).toBe(false) // so is the limiter's
		expect(allowed(BAND(1000, 3), { release: 49999 })).toBe(false)
		expect(allowed(BAND(1000, 2), { release: 11000 })).toBe(true)
		expect(allowed(BAND(1000, 2), { attack: 99 })).toBe(false)
		expect(allowed(BAND(1000, 4), { bypass: true })).toBe(false)
		expect(allowed(EQB(1000, 0), { Q: 12 })).toBe(true)
		expect(allowed(EQB(1000, 0), { Q: '12' })).toBe(false) // a string Q once hung the web server
		expect(allowed(EQB(1000, 0), { Q: 0 })).toBe(false)
		expect(allowed(EQB(1000, 0), { freq: 20001 })).toBe(false)
		expect(allowed(EQB(1000, 0), { gain: -3.5 })).toBe(true)
		expect(allowed(EQB(1000, 0), { gain: 0.05 })).toBe(false)
		expect(allowed(EQB(1000, 0), { type: 5 })).toBe(false)
		expect(allowed(EQB(1000, 4), { bypass: true })).toBe(false)
		expect(allowed(`${INPUT(1000)}.eq`, { eq_bands: [] })).toBe(false)
		expect(allowed(`${BUS(4)}.dynamics`, { enabled: true })).toBe(true)
		expect(allowed(`${BUS(4)}.dynamics`, { gain: -360 })).toBe(true)
		expect(allowed(`${BUS(4)}.dynamics`, { linked: true })).toBe(false) // no link on a bus
		expect(allowed(`${BUS(4)}.dynamics`, { dynamics_sidechain: 1000 })).toBe(false) // nor a key input
		expect(allowed(`${BUS(4)}.dynamics.dynamics_bands[2]`, { ratio: 4.5 })).toBe(true)
		expect(allowed(`${BUS(4)}.dynamics.dynamics_bands[2]`, { threshold: -961 })).toBe(false)
		expect(allowed(`${BUS(4)}.dynamics.dynamics_bands[1]`, { bypass: true })).toBe(false)
		expect(allowed(`${BUS(4)}.dynamics.dynamics_bands[3]`, { release: 50000 })).toBe(true)
	})
})

const BUSD = (id: number, band: number) => `${BUS(id)}.dynamics.dynamics_bands[${band}]`
const busDynOnIn = (id: number): [string, Record<string, unknown>] => [`${BUS(id)}.dynamics`, { enabled: true }]

describe('bus dynamics (Bus Dynamics (…))', () => {
	it('reads a bus’s dynamics; none on REVERB or the DYNAMICS bus (effect returns), as the web UI', () => {
		expect(model().busDynamics(4)).toMatchObject({
			on: false,
			makeup: 0,
			comp: { threshold: -200, ratio: 4, on: true },
		})
		expect(model().busDynamics(7)).toBeNull()
		expect(() => busDynOn(model(), 7, 'on')).toThrow(/effect return/)
		expect(model().busDynamics(8)).toMatchObject({ alwaysOn: true })
		expect(model().busDynamics(4)).toMatchObject({ alwaysOn: false })
		expect(() => busDynOn(model(), 42, 'on')).toThrow(/no bus 42/)
	})

	it('turns the dynamics on with {enabled}, needing two free dynamics and a post-FX master gain', () => {
		expect(sent(busDynOn(model(), 4, 'toggle'))).toEqual({ path: `${BUS(4)}.dynamics`, value: { enabled: true } })
		expect(busDynOn(model(), 4, 'off')).toBeNull()
		expect(() => busDynOn(withDsp({ dynamics: 1 }), 4, 'on')).toThrow(/a bus needs 2/)
		const noGain = modelWith([`${MIX}.dsp_ressources`, { max_post_fx_mastergain: 5, allocated_post_fx_mastergain: 5 }])
		expect(() => busDynOn(noGain, 4, 'on')).toThrow(/post-FX master gain/)
		expect(() => channelSection(noGain, 1000, 'dynamics', 'on')).toThrow(/post-FX master gain/)
		expect(channelSection(noGain, 1000, 'eq', 'on')).not.toBeNull()
		// turning off is never refused
		expect(
			sent(busDynOn(modelWith(busDynOnIn(4), [`${MIX}.dsp_ressources`, { allocated_dynamics: 64 }]), 4, 'off')),
		).toMatchObject({ value: { enabled: false } })
	})

	it('changes bands, makeup and auto makeup only while on, as for a channel', () => {
		expect(() => busDynBandOn(model(), 4, 'comp', 'off')).toThrow(/turn the dynamics on/)
		expect(() => busDynParam(model(), 4, 'comp', 'threshold', { by: -1 })).toThrow(/turn the dynamics on/)
		expect(() => busDynMakeup(model(), 4, { to: 2 })).toThrow(/turn the dynamics on/)
		const m = modelWith(busDynOnIn(4))
		expect(sent(busDynBandOn(m, 4, 'comp', 'off'))).toEqual({ path: BUSD(4, 2), value: { bypass: true } })
		expect(sent(busDynParam(m, 4, 'comp', 'threshold', { to: -30 }))).toEqual({
			path: BUSD(4, 2),
			value: { threshold: -300 },
		})
		expect(sent(busDynParam(m, 4, 'comp', 'ratio', { by: 1 })).value).toEqual({ ratio: 4.2 })
		expect(sent(busDynParam(m, 4, 'lim', 'release', { by: 1 })).value).toMatchObject({})
		expect(() => busDynParam(m, 4, 'exp', 'ratio', { to: 0.5 })).toThrow(/no expander control/)
		expect(() =>
			busDynParam(modelWith(busDynOnIn(4), [BUSD(4, 2), { bypass: true }]), 4, 'comp', 'attack', { by: 1 }),
		).toThrow(/put the compressor in/)
		expect(sent(busDynMakeup(m, 4, { to: 2.5 }))).toEqual({ path: `${BUS(4)}.dynamics`, value: { gain: 25 } })
		expect(sent(busDynAutoMakeup(m, 4, 'toggle'))).toEqual({ path: `${BUS(4)}.dynamics`, value: { auto_gain: true } })
	})

	it('changes the DYNAMICS bus’s settings but never its on/off (always on, as the web UI)', () => {
		// as on the unit: on, with values stored outside the knobs' ranges (attack 2 µs, release 200 µs)
		const m = modelWith(busDynOnIn(8), [BUSD(8, 2), { threshold: -200, ratio: 1, attack: 2, release: 200 }])
		expect(() => busDynOn(m, 8, 'off')).toThrow(/always on/)
		expect(() => busDynOn(m, 8, 'toggle')).toThrow(/always on/)
		expect(sent(busDynParam(m, 8, 'comp', 'threshold', { by: -1 }))).toEqual({
			path: BUSD(8, 2),
			value: { threshold: -210 },
		})
		// a step down from below the knob's range doesn't jump up into it; a step up enters it
		expect(busDynParam(m, 8, 'comp', 'attack', { by: -1 })).toBeNull()
		expect(busDynParam(m, 8, 'comp', 'release', { by: -1 })).toBeNull()
		expect(sent(busDynParam(m, 8, 'comp', 'attack', { by: 1 })).value.attack).toBeGreaterThanOrEqual(100)
		expect(busDynParam(m, 8, 'comp', 'ratio', { by: -1 })).toBeNull() // 1:1 is the compressor's lowest
	})

	it('shows each such bus’s dynamics on in a variable, the rest by value', () => {
		const m = modelWith(busDynOnIn(4))
		const defs = variableDefinitions(m)
		expect(defs.bus_8_dynamics).toBeDefined()
		expect(defs.bus_7_dynamics).toBeUndefined()
		expect(variableValues(m)).toMatchObject({ bus_4_dynamics: true })
		const values = { makeup: 0, comp: true, comp_threshold: -20, comp_ratio: 4, comp_release: 200, dynamics: true }
		for (const [what, value] of Object.entries(values)) expect(busSetting(m, 4, what), what).toBe(value)
		expect(busSetting(m, 7, 'comp_threshold')).toBeNull() // REVERB has none
	})
})

describe('processing values', () => {
	it('gives each of a channel’s EQ, dynamics and band settings', () => {
		const m = model()
		const values = {
			eq: false,
			eq_link: true,
			eq2: true,
			eq2_type: 'Low Shelf',
			eq2_freq: 120,
			eq2_gain: -3.5,
			eq2_q: 7,
			dynamics: false,
			dyn_link: true,
			makeup: 3,
			auto_makeup: false,
			key: '',
			comp: true,
			comp_threshold: -14,
			lim: true,
			lim_threshold: -8,
		}
		for (const [what, value] of Object.entries(values)) expect(channelSetting(m, 1200, what), what).toBe(value)
		expect(channelSetting(m, 1200, 'gate_ratio')).toBeNull() // fixed
		expect(channelSetting(m, 1200, 'toString')).toBeNull()
		expect(channelSetting(m, 9999, 'eq')).toBeNull()
	})

	it('has a value for every setting it offers', () => {
		const m = model()
		for (const { id } of CHANNEL_SETTINGS) expect(channelSetting(m, 1200, id), id).not.toBeNull()
		const missing = BUS_SETTINGS.filter(({ id }) => busSetting(m, 5, id) === null).map(({ id }) => id)
		// CUE4 has 8 of the 12 bands a bus can have
		expect(missing.every((id) => /^eq(9|1[0-2])(_|$)/.test(id))).toBe(true)
		expect(missing).toHaveLength(20)
	})

	it('keeps only on and off as variables', () => {
		const names = Object.keys(variableDefinitions(model()))
		expect(names).toEqual(expect.arrayContaining(['strip_1200_eq', 'strip_1200_dynamics', 'bus_5_eq']))
		expect(names.filter((n) => /_(eq\d|eq_|makeup|comp|gate|lim|exp|dyn_)/.test(n))).toEqual([])
		expect(names.length).toBeLessThan(500)
	})
})

describe('upgrading 0.3.0’s channel actions', () => {
	const v = <T>(value: T) => ({ value, isExpression: false }) as const
	const run = (actions: Partial<CompanionMigrationAction>[]) =>
		UpgradeScripts[0](
			{ currentConfig: {} as never },
			{ config: null, secrets: null, actions: actions as CompanionMigrationAction[], feedbacks: [] },
		)

	it('turns them into the categorised actions, keeping the strip and values', () => {
		const strip = { value: 'round($(custom:anubis_channel))', isExpression: true } as const
		const result = run([
			{
				id: 'a',
				controlId: 'c',
				actionId: 'channel_section',
				options: { strip, section: v('dynamics'), set: v('toggle') },
			},
			{ id: 'b', controlId: 'c', actionId: 'channel_dyn_band', options: { strip, band: v('lim'), set: v('toggle') } },
			{
				id: 'c',
				controlId: 'c',
				actionId: 'channel_dyn_threshold_step',
				options: { strip, band: v('comp'), db: v(-1) },
			},
			{ id: 'd', controlId: 'c', actionId: 'channel_dyn_threshold', options: { strip, band: v('lim'), db: v(-6) } },
			{ id: 'e', controlId: 'c', actionId: 'strip_mute', options: {} },
		])
		expect(result.updatedActions.map((a) => [a.actionId, a.options])).toEqual([
			['dyn_on', { strip, set: v('toggle') }],
			['dyn_lim_in', { strip, set: v('toggle') }],
			['dyn_comp_step', { strip, param: v('threshold'), threshold: v(-1), ratio: v(1), attack: v(1), release: v(1) }],
			['dyn_lim', { strip, param: v('threshold'), threshold: v(-6), attack: v(10), release: v(200) }],
		])
	})
})

describe('bus EQ (Bus EQ: …)', () => {
	const busOn = (id: number): [string, Record<string, unknown>] => [`${BUS(id)}.eq`, { enabled: true }]

	it('reads each bus’s EQ; MIXER, MIXER-ALT and the cue buses can have more bands', () => {
		const m = model()
		expect(m.busEq(1)).toMatchObject({ on: true, moreBands: true })
		expect(m.busEq(1)!.bands[0]).toEqual({ type: 0, freq: 24.99698638916016, gain: 0, q: 10, on: true })
		expect(m.busEq(5)!.bands).toHaveLength(8)
		expect(m.busEq(6)).toMatchObject({ on: false, moreBands: true })
		expect(m.busEq(7)).toMatchObject({ moreBands: false }) // REVERB
		expect(m.busEq(99)).toBeNull()
	})

	it('turns a bus EQ on or off; on needs two free mixer EQs per four bands', () => {
		expect(sent(busEqOn(model(), 0, 'toggle'))).toEqual({ path: `${BUS(0)}.eq`, value: { enabled: true } })
		expect(busEqOn(model(), 1, 'on')).toBeNull()
		const short = modelWith([`${MIX}.dsp_ressources`, { max_eqs: 56, allocated_eqs: 55 }])
		expect(() => busEqOn(short, 0, 'on')).toThrow(/1 free; 4 bands need 2/)
		expect(sent(busEqOn(short, 1, 'off')).value).toEqual({ enabled: false })
		expect(() => busEqOn(model(), 99, 'on')).toThrow(/no bus 99/)
		// two mixer EQs per four bands: an 8-band EQ needs 4 to turn on
		const eight = modelWith(
			[`${MIX}.dsp_ressources`, { max_eqs: 56, allocated_eqs: 53 }],
			[`${BUS(6)}.eq`, { eq_bands: [...newEqBands(0), ...newEqBands(4)] }],
		)
		expect(() => busEqOn(eight, 6, 'on')).toThrow(/8 bands need 4/)
		expect(
			sent(busEqOn(modelWith([`${BUS(6)}.eq`, { eq_bands: [...newEqBands(0), ...newEqBands(4)] }]), 6, 'on')).value,
		).toEqual({ enabled: true })
	})

	it('changes any band the bus has, only while its EQ is on, as for a channel', () => {
		expect(sent(busEqBandParam(model(), 5, 8, 'gain', { by: -1 }))).toEqual({
			path: BUSB(5, 7),
			value: { gain: -3.5 },
		})
		expect(sent(busEqBandOn(model(), 5, 6, 'off')).path).toBe(BUSB(5, 5))
		expect(sent(busEqBandType(model(), 5, 5, 3)).value).toEqual({ type: 3 })
		expect(busEqBandParam(model(), 5, 5, 'freq', { by: 1 })?.value).toEqual({ freq: 179 })
		expect(() => busEqBandOn(model(), 5, 9, 'on')).toThrow(/has no band 9 \(it has 8\)/)
		expect(() => busEqBandOn(model(), 5, 13, 'on')).toThrow(/isn't 1–12/)
		expect(() => busEqBandOn(modelWith(busOn(7)), 7, 5, 'on')).toThrow(/isn't 1–4/)
		expect(() => busEqBandParam(model(), 6, 1, 'freq', { to: 80 })).toThrow(/turn the EQ on/)
		expect(() => busEqBandParam(model(), 1, 1, 'gain', { to: 3 })).toThrow(/low cut: it has no gain/)
	})

	it('adds four bands as ADD BANDS does, keeping the others exactly as the state has them', () => {
		const w = busEqBands(model(), 1, 'add')!
		expect(sent(w).path).toBe(`${BUS(1)}.eq`)
		const bands = w.value.eq_bands as Record<string, unknown>[]
		expect(bands).toHaveLength(8)
		expect(bands[0]).toEqual({ gain: 0, freq: 24.99698638916016, Q: 10, type: 0, bypass: false })
		expect(bands.slice(4)).toEqual(newEqBands(4))
		expect(bands.slice(4).map((b) => Number((b.freq as number).toFixed(2)))).toEqual([31.25, 162.38, 843.75, 4384.25])
		expect(newEqBands(8).map((b) => Number((b.freq as number).toFixed(2)))).toEqual([93.75, 487.14, 2531.25, 13152.76])
		expect(newEqBands(8)[0]).toEqual({ gain: 0, freq: 93.75, Q: 10, type: 2, bypass: false })
		expect(w.description).toBe('MIXER-ALT EQ: add bands 5–8')
		const twelve = busEqBands(model(), 5, 'add')!
		expect(sent(twelve).value.eq_bands).toHaveLength(12)
	})

	it('removes the last four bands, down to four; nothing past 4 or 12', () => {
		const w = busEqBands(model(), 5, 'remove')!
		expect(sent(w).value).toEqual({ eq_bands: (model().busEqRawBands(5) ?? []).slice(0, 4) })
		expect(w.description).toBe('CUE4 EQ: remove bands 5–8')
		expect(busEqBands(model(), 1, 'remove')).toBeNull()
		const full = modelWith([`${BUS(5)}.eq`, { eq_bands: [...(model().busEqRawBands(5) ?? []), ...newEqBands(8)] }])
		expect(full.busEq(5)!.bands).toHaveLength(12)
		expect(busEqBands(full, 5, 'add')).toBeNull()
	})

	it('adds bands only on MIXER, MIXER-ALT and the cue buses, and only while the EQ is on', () => {
		const short = modelWith([`${MIX}.dsp_ressources`, { max_eqs: 56, allocated_eqs: 55 }])
		expect(() => busEqBands(short, 1, 'add')).toThrow(/four more bands \(1 free, they need 2\)/)
		expect(sent(busEqBands(short, 5, 'remove')).value.eq_bands).toHaveLength(4)
		expect(() => busEqBands(modelWith(busOn(7)), 7, 'add')).toThrow(/has 4 bands/)
		expect(() => busEqBands(model(), 6, 'add')).toThrow(/turn the EQ on/)
		expect(() => busEqBands(model(), 1, 'flat' as never)).toThrow(WriteRefused)
	})

	it('allows a whole band list only as ADD / REMOVE BANDS builds it: numbers, the five fields, 4–12 bands', () => {
		const allowed = (value: Record<string, unknown>, path = `${BUS(5)}.eq`) =>
			isAllowedWrite({ path, value: value as never })
		const four = newEqBands(0)
		expect(allowed({ eq_bands: four })).toBe(true)
		expect(allowed({ eq_bands: [...four, ...four, ...four] })).toBe(true)
		expect(allowed({ eq_bands: [...four, ...four, ...four, ...four] })).toBe(false)
		expect(allowed({ eq_bands: four.slice(0, 3) })).toBe(false)
		expect(allowed({ eq_bands: [{ ...four[0], Q: '10' }, ...four.slice(1)] })).toBe(false)
		expect(allowed({ eq_bands: [{ ...four[0], freq: 10 }, ...four.slice(1)] })).toBe(false)
		expect(allowed({ eq_bands: [{ ...four[0], extra: 1 }, ...four.slice(1)] })).toBe(false)
		expect(allowed({ eq_bands: [{ ...four[0], type: 5 }, ...four.slice(1)] })).toBe(false)
		expect(allowed({ eq_bands: four }, `${INPUT(1000)}.eq`)).toBe(false) // a channel has 4, no list writes
		expect(allowed({ gain: 1 }, BUSB(5, 11))).toBe(true)
		expect(allowed({ gain: 1 }, BUSB(5, 12))).toBe(false)
		expect(allowed({ Q: '12' }, BUSB(5, 0))).toBe(false)
		expect(allowed({ linked: true })).toBe(false) // buses have no EQ link
	})

	it('gives the values of the bands a bus has, and none past them', () => {
		const m = model()
		expect(busSetting(m, 1, 'eq')).toBe(true)
		expect(busSetting(m, 1, 'eq_bands')).toBe(4)
		expect(busSetting(m, 1, 'eq1_type')).toBe('Low Cut')
		expect(busSetting(m, 1, 'eq1_freq')).toBe(25)
		expect(busSetting(m, 5, 'eq_bands')).toBe(8)
		expect(busSetting(m, 5, 'eq8_gain')).toBe(-2.5)
		expect(busSetting(m, 5, 'eq9_freq')).toBeNull()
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
		applyChange(fake.state, `${INPUT(1210)}.dynamics`, { enabled: true })
		fake.expect(BAND(1210, 2), { threshold: -250 })
		connection.start()
		const end = Date.now() + 3000
		while (!latest && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
		expect(await connection.write(dynamicsThreshold(latest!, 1210, 'comp', { to: -25 })!)).toBe(true)
		expect(fake.published).toEqual([{ path: BAND(1210, 2), value: { threshold: -250 } }])
		expect(fake.forbidden).toEqual([])
	})

	it('adds bands on a bus through the pretend Anubis: one publish, and the state takes the new list', async () => {
		fake = new FakeAnubis()
		const url = await fake.start()
		let latest: AnubisModel | null = null
		connection = new AnubisConnection(
			{ url, retryMs: 50 },
			{ log: () => undefined, status: () => undefined, loaded: (m) => (latest = m), changed: (m) => (latest = m) },
		)
		connection.start()
		const end = Date.now() + 3000
		while (!latest && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
		const w = busEqBands(latest!, 1, 'add')!
		fake.expect(w.path, w.value)
		expect(await connection.write(w)).toBe(true)
		expect(fake.published).toEqual([{ path: w.path, value: w.value }])
		expect(connection.model!.busEq(1)!.bands).toHaveLength(8)
		const back = busEqBands(connection.model!, 1, 'remove')!
		fake.expect(back.path, back.value)
		expect(await connection.write(back)).toBe(true)
		expect(connection.model!.busEq(1)!.bands).toHaveLength(4)
		expect(fake.forbidden).toEqual([])
	})
})
