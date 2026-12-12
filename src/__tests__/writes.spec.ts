import { describe, expect, it } from 'vitest'
import { AnubisModel } from '../model.js'
import { applyChange } from '../tree.js'
import {
	busButton,
	busMaster,
	busRef,
	busSoundId,
	cueToMonitors,
	identify,
	isAllowedWrite,
	levelFromDb,
	monitorsToCue,
	monitorsToCueAll,
	preampGain,
	preampLowCut,
	preampMode,
	preampPad,
	preampSwitch,
	stripFader,
	stripMute,
	stripPan,
	stripSolo,
	talkInput,
	talkToAll,
	talkToCue,
	WriteRefused,
} from '../writes.js'
import { fixtureState } from './fake-anubis.js'

const MIX = '$._oem_ui_process_engine.music.mixer'
const SEND = (strip: number, bus: number) => `${MIX}.strips[?(@.id==${strip})][0].sends[?(@.id==${bus})][0]`
const INPUT = (id: number) => `${MIX}.inputs[?(@.id==${id})][0]`

const model = () => new AnubisModel(fixtureState())

describe('stripMute', () => {
	it('mutes a single strip with mute, as the mute button does', () => {
		const write = stripMute(model(), 1210, 0, 'toggle')
		expect(write).toMatchObject({ path: SEND(1210, 0), value: { mute: true }, control: 'strip 1210 bus 0 mute' })
		expect(write?.description).toBe('Mute Stream 3 on MIXER')
	})

	it('toggles from the current state, and does nothing when already there', () => {
		// MIC 1 is muted on MIXER in the fixture
		expect(stripMute(model(), 1000, 0, 'toggle')?.value).toEqual({ mute: false })
		expect(stripMute(model(), 1000, 0, 'off')?.value).toEqual({ mute: false })
		expect(stripMute(model(), 1000, 0, 'on')).toBeNull()
	})

	it('writes a collapsed linked pair once, to its first strip, with link_mute', () => {
		const write = stripMute(model(), 1200, 0, 'on')
		expect(write).toMatchObject({ path: SEND(1200, 0), value: { link_mute: true } })
	})

	it('is confirmed only when both strips of a pair show the change', () => {
		const write = stripMute(model(), 1200, 0, 'on')
		const tree = fixtureState()
		applyChange(tree, SEND(1200, 0), { mute: true, link_mute: true })
		expect(write?.confirmed(new AnubisModel(tree))).toBe(false)
		applyChange(tree, SEND(1201, 0), { mute: true, link_mute: true })
		expect(write?.confirmed(new AnubisModel(tree))).toBe(true)
	})

	it("refuses strips and buses that aren't there", () => {
		expect(() => stripMute(model(), 999, 0, 'on')).toThrow(WriteRefused)
		expect(() => stripMute(model(), 1210, 12, 'on')).toThrow(WriteRefused)
		expect(() => stripMute(model(), 1.5, 0, 'on')).toThrow(WriteRefused)
		expect(() => stripMute(model(), Number.NaN, 0, 'on')).toThrow(WriteRefused)
	})

	it('refuses the hidden half of a linked pair', () => {
		expect(() => stripMute(model(), 1201, 0, 'on')).toThrow('hidden half')
	})

	it("refuses a strip whose input isn't connected, as the web UI does", () => {
		const tree = fixtureState()
		applyChange(tree, INPUT(1210), { connection_state: 0 })
		expect(() => stripMute(new AnubisModel(tree), 1210, 0, 'on')).toThrow("isn't connected")
	})

	it('refuses strips the web UI gives no mute button: cue returns, talk mics', () => {
		expect(() => stripMute(model(), 4, 0, 'on')).toThrow('has no mute button')
		const tree = fixtureState()
		applyChange(tree, `${MIX}.strips[?(@.id==1210)][0]`, { type: 2 })
		expect(() => stripMute(new AnubisModel(tree), 1210, 0, 'on')).toThrow('has no mute button')
	})

	it("refuses a bus the strip isn't shown on", () => {
		const tree = fixtureState()
		applyChange(tree, SEND(1210, 7), { visible: false })
		expect(() => stripMute(new AnubisModel(tree), 1210, 7, 'on')).toThrow("isn't shown on that bus")
		expect(stripMute(new AnubisModel(tree), 1210, 0, 'on')).not.toBeNull()
	})

	it('refuses a strip inside a group collapsed on the bus, or a group it can’t read', () => {
		const tree = fixtureState()
		applyChange(tree, `${MIX}.strips[?(@.id==1210)][0]`, { group_id: 0 })
		// No groups in the state: can't tell, so refused
		expect(() => stripMute(new AnubisModel(tree), 1210, 0, 'on')).toThrow('group collapsed')
		applyChange(tree, MIX, { groups: [{ id: 0, collapsed_on_bus: [true, false] }] })
		expect(() => stripMute(new AnubisModel(tree), 1210, 0, 'on')).toThrow('group collapsed')
		expect(stripMute(new AnubisModel(tree), 1210, 1, 'on')?.value).toEqual({ mute: true })
	})
})

describe('stripSolo', () => {
	it('solos with solo, and a collapsed pair with link_solo', () => {
		const write = stripSolo(model(), 1210, 0, 'toggle')
		expect(write).toMatchObject({ path: SEND(1210, 0), value: { solo: true }, control: 'strip 1210 bus 0 solo' })
		expect(write?.description).toBe('Solo Stream 3 on MIXER')
		expect(stripSolo(model(), 1200, 0, 'on')?.value).toEqual({ link_solo: true })
		expect(stripSolo(model(), 1210, 0, 'off')).toBeNull()
	})

	it('has the same limits as mute', () => {
		expect(() => stripSolo(model(), 4, 0, 'on')).toThrow('has no solo button')
		expect(() => stripSolo(model(), 1201, 0, 'on')).toThrow('hidden half')
	})
})

describe('stripFader', () => {
	it('sets a level in whole tenths of a dB, truncated and kept in range, as the gain entry does', () => {
		expect(levelFromDb(-12.34)).toBe(-123)
		expect(levelFromDb(-0.07)).toBe(0)
		expect(levelFromDb(4.35)).toBe(43)
		expect(levelFromDb(10)).toBe(60)
		expect(levelFromDb(-200)).toBe(-1445)
		expect(() => levelFromDb(Number.NaN)).toThrow(WriteRefused)
	})

	it('moves a single strip with gain', () => {
		const write = stripFader(model(), 1210, 0, { to: -10 })
		expect(write).toMatchObject({ path: SEND(1210, 0), value: { gain: -100 }, control: 'strip 1210 bus 0 gain' })
		expect(write?.description).toBe('Stream 3 on MIXER to -10.0 dB')
		expect(stripFader(model(), 1210, 0, { to: 0 })).toBeNull()
	})

	it('steps from the current level, from -inf too, and stops at the ends', () => {
		expect(stripFader(model(), 1210, 0, { by: -3 })?.value).toEqual({ gain: -30 })
		expect(stripFader(model(), 1210, 0, { by: 10 })?.value).toEqual({ gain: 60 })
		// MIC 1 is at -inf on MIXER
		expect(stripFader(model(), 1000, 0, { by: 1 })?.value).toEqual({ gain: -1435 })
		expect(stripFader(model(), 1000, 0, { by: -1 })).toBeNull()
	})

	it('moves a collapsed pair with link_gain, from what its fader shows', () => {
		const tree = fixtureState()
		applyChange(tree, SEND(1200, 0), { gain: -170, link_gain: -120 })
		const write = stripFader(new AnubisModel(tree), 1200, 0, { by: 1 })
		expect(write).toMatchObject({ path: SEND(1200, 0), value: { link_gain: -110 } })
		applyChange(tree, SEND(1200, 0), { link_gain: -110 })
		expect(write?.confirmed(new AnubisModel(tree))).toBe(true)
		expect(() => stripFader(model(), 1201, 0, { to: 0 })).toThrow('hidden half')
	})

	it('refuses strips without a fader and buses the strip isn’t shown on', () => {
		expect(() => stripFader(model(), 4, 0, { to: 0 })).toThrow('has no fader')
		const tree = fixtureState()
		applyChange(tree, `${MIX}.strips[?(@.id==1210)][0]`, { type: 5 }) // monitor return
		expect(() => stripFader(new AnubisModel(tree), 1210, 0, { to: 0 })).toThrow('has no fader')
		applyChange(tree, `${MIX}.strips[?(@.id==1210)][0]`, { type: 7 }) // effect return
		applyChange(tree, SEND(1210, 7), { visible: false })
		expect(stripFader(new AnubisModel(tree), 1210, 0, { to: -1 })).not.toBeNull()
		expect(() => stripFader(new AnubisModel(tree), 1210, 7, { to: 0 })).toThrow("isn't shown")
	})

	it('moves the fader of a strip whose input is disconnected, as the web UI allows', () => {
		const tree = fixtureState()
		applyChange(tree, INPUT(1210), { connection_state: 0 })
		expect(stripFader(new AnubisModel(tree), 1210, 0, { to: -1 })?.value).toEqual({ gain: -10 })
	})
})

describe('stripPan', () => {
	it('pans in whole steps from -100 to 100, to a position or by a step', () => {
		const write = stripPan(model(), 1210, 0, { to: -25.7 })
		expect(write).toMatchObject({ path: SEND(1210, 0), value: { pan: -25 }, control: 'strip 1210 bus 0 pan' })
		expect(stripPan(model(), 1210, 0, { to: 300 })?.value).toEqual({ pan: 100 })
		expect(stripPan(model(), 1210, 1, { by: -10 })?.value).toEqual({ pan: -10 })
		expect(stripPan(model(), 1210, 0, { to: 0 })).toBeNull()
		expect(() => stripPan(model(), 1210, 0, { to: Number.NaN })).toThrow(WriteRefused)
	})

	it('pans only on buses whose pan isn’t linked: monitor buses and a cue bus following the mix', () => {
		expect(stripPan(model(), 1210, 2, { to: 10 })).not.toBeNull() // CUE1, cue mode 1
		expect(() => stripPan(model(), 1210, 3, { to: 10 })).toThrow('linked to the mix') // CUE2
		expect(() => stripPan(model(), 1210, 7, { to: 10 })).toThrow('linked to the mix') // REVERB
		const tree = fixtureState()
		applyChange(tree, `${MIX}.busses[?(@.id==3)][0]`, { pan_linked: false })
		expect(stripPan(new AnubisModel(tree), 1210, 3, { to: 10 })?.value).toEqual({ pan: 10 })
	})

	it('refuses a linked pair and a disconnected input, as the web UI does', () => {
		expect(() => stripPan(model(), 1200, 0, { to: 0 })).toThrow('linked pair')
		expect(() => stripPan(model(), 1201, 0, { to: 0 })).toThrow('hidden half')
		const tree = fixtureState()
		applyChange(tree, INPUT(1210), { connected: false })
		expect(() => stripPan(new AnubisModel(tree), 1210, 0, { to: 10 })).toThrow("isn't connected")
	})
})

describe('bus writes', () => {
	const BUS = (id: number) => `${MIX}.busses[?(@.id==${id})][0]`

	it('moves a master fader, to a level or by a step', () => {
		expect(busMaster(model(), 1, { to: -20 })).toMatchObject({ path: BUS(1), value: { master_gain: -200 } })
		expect(busMaster(model(), 1, { by: 2.5 })?.value).toEqual({ master_gain: -289 })
		expect(busMaster(model(), 3, { by: 1 })?.value).toEqual({ master_gain: -1435 }) // CUE2 at -inf
		expect(busMaster(model(), 0, { by: 10 })?.value).toEqual({ master_gain: 60 })
		expect(busMaster(model(), 0, { to: 0 })).toBeNull()
		expect(() => busMaster(model(), 12, { to: 0 })).toThrow('no bus 12')
	})

	it('mutes any bus, and sends mono as downmix', () => {
		expect(busButton(model(), 6, 'mute', 'toggle')).toMatchObject({ path: BUS(6), value: { mute: true } })
		expect(busButton(model(), 5, 'mute', 'on')).toBeNull() // CUE4 is muted
		expect(busButton(model(), 0, 'mono', 'on')?.value).toEqual({ downmix: true })
		expect(busButton(model(), 0, 'dim', 'toggle')?.description).toBe('Dim MIXER')
	})

	it('dims and monos only monitor buses and a cue bus following the mix', () => {
		expect(busButton(model(), 2, 'dim', 'on')?.value).toEqual({ dim: true }) // CUE1, cue mode 1
		expect(() => busButton(model(), 6, 'dim', 'on')).toThrow('no dim button')
		expect(() => busButton(model(), 9, 'mono', 'on')).toThrow('no mono button')
	})

	it('sends ref: true every time, and is confirmed by the master reaching ref_level', () => {
		const write = busRef(model(), 6)
		expect(write).toMatchObject({ path: BUS(6), value: { ref: true } })
		const tree = fixtureState()
		applyChange(tree, `${MIX}.settings`, { ref_level: -200 })
		// What a real unit sent back: ref, then the master; ref is reset later without a message
		applyChange(tree, BUS(6), { ref: true })
		expect(write.confirmed(new AnubisModel(tree))).toBe(false)
		applyChange(tree, BUS(6), { master_gain: -200 })
		expect(write.confirmed(new AnubisModel(tree))).toBe(true)
		expect(busRef(model(), 4).value).toEqual({ ref: true })
	})
})

describe('preamp writes', () => {
	const CH = (module: number, channel: number) => `$._modules[?(@.id==${module})][0].custom.ins.channels[${channel}]`
	const withChannel = (module: number, channel: number, value: Record<string, unknown>) => {
		const tree = fixtureState()
		applyChange(tree, CH(module, channel), value as never)
		return new AnubisModel(tree)
	}

	it('sets the input type, only to one the preamp has', () => {
		expect(preampMode(model(), 1000, 1)).toMatchObject({ path: CH(154, 0), value: { inputMode: 1 } })
		expect(preampMode(model(), 1000, 0)).toBeNull()
		expect(() => preampMode(model(), 1000, 2)).toThrow('no Instrument input') // Combo: mic and line
		expect(() => preampMode(model(), 1002, 0)).toThrow('no Mic input') // Jack: line and instrument
		expect(preampMode(model(), 1002, 1)?.value).toEqual({ inputMode: 1 })
	})

	it('sets gain for the current input type, rounded to 0.5 dB and kept in range', () => {
		expect(preampGain(model(), 1000, { to: 57.3 })?.value).toEqual({ micGain: 575 })
		expect(preampGain(model(), 1000, { to: 57.2 })?.value).toEqual({ micGain: 570 })
		expect(preampGain(model(), 1000, { to: 80 })?.value).toEqual({ micGain: 660 })
		expect(preampGain(model(), 1000, { by: -1 })?.value).toEqual({ micGain: 550 })
		expect(preampGain(model(), 1000, { to: 56 })).toBeNull()
		expect(preampGain(model(), 1002, { to: 10 })?.value).toEqual({ instrumentGain: 100 })
		expect(preampGain(model(), 1002, { by: -1 })).toBeNull() // already at the bottom
		expect(() => preampGain(withChannel(154, 0, {}), 1000, { to: Number.NaN })).toThrow(WriteRefused)
	})

	it('refuses a control the preamp marks read-only', () => {
		const tree = fixtureState()
		applyChange(tree, '$._modules[?(@.id==154)][0].custom.ins.capabilities.channel', { micGain_ro: true })
		expect(() => preampGain(new AnubisModel(tree), 1000, { to: 10 })).toThrow('no Mic gain')
	})

	it('switches 48 V only on a preamp that has it, set to Mic', () => {
		expect(preampSwitch(model(), 1000, 'phantom', 'toggle')).toMatchObject({ path: CH(154, 0), value: { m48V: true } })
		expect(preampSwitch(model(), 1000, 'phantom', 'off')).toBeNull()
		expect(() => preampSwitch(model(), 1002, 'phantom', 'on')).toThrow('no 48 V')
		expect(() => preampSwitch(withChannel(154, 0, { inputMode: 1 }), 1000, 'phantom', 'on')).toThrow("isn't on Mic")
		expect(preampSwitch(model(), 1002, 'phase', 'on')?.value).toEqual({ phase: true })
		expect(preampSwitch(model(), 1002, 'cut', 'toggle')?.value).toEqual({ cut: true })
	})

	it('changes nothing but the lock while locked, and nothing at all while off line', () => {
		const locked = withChannel(154, 0, { lock: true })
		expect(() => preampGain(locked, 1000, { to: 10 })).toThrow('locked')
		expect(() => preampSwitch(locked, 1000, 'phantom', 'on')).toThrow('locked')
		expect(() => preampPad(locked, 1000, 'pad')).toThrow('locked')
		expect(preampSwitch(locked, 1000, 'lock', 'toggle')?.value).toEqual({ lock: false })
		const offline = withChannel(154, 0, { inputMode: null })
		expect(() => preampSwitch(offline, 1000, 'lock', 'on')).toThrow('off line')
		expect(() => preampMode(offline, 1000, 0)).toThrow('off line')
	})

	it('sends pad/boost as two writes, lift then pad, only on Mic', () => {
		const writes = preampPad(model(), 1000, 'pad')
		expect(writes?.map((w) => w.value)).toEqual([{ lift: false }, { pad: true }])
		expect(preampPad(model(), 1000, 'lift')?.map((w) => w.value)).toEqual([{ lift: true }, { pad: false }])
		expect(preampPad(model(), 1000, 'off')).toBeNull()
		expect(() => preampPad(model(), 1002, 'pad')).toThrow('no pad and boost')
		expect(() => preampPad(withChannel(154, 0, { inputMode: 1 }), 1000, 'pad')).toThrow("isn't on Mic")
	})

	it('turns low cut on with its frequency, and off with one write', () => {
		expect(preampLowCut(model(), 1000, 'on')?.map((w) => w.value)).toEqual([{ lowCut: true }, { lowCut_freq: 80 }])
		expect(preampLowCut(withChannel(154, 0, { lowCut_freq: 120 }), 1000, 'on')?.[1].value).toEqual({ lowCut_freq: 80 })
		expect(preampLowCut(withChannel(154, 0, { lowCut: true }), 1000, 'toggle')?.map((w) => w.value)).toEqual([
			{ lowCut: false },
		])
		expect(preampLowCut(model(), 1000, 'off')).toBeNull()
	})
})

describe('talkback writes', () => {
	const BUS = (id: number) => `${MIX}.busses[?(@.id==${id})][0]`
	const talking = (...busses: number[]) => {
		const tree = fixtureState()
		for (const b of busses) applyChange(tree, BUS(b), { talking_to_cue: true })
		return new AnubisModel(tree)
	}

	it('talks to a cue bus with its own mix, as its TALK button does', () => {
		const write = talkToCue(model(), 3, 'toggle')
		expect(write).toMatchObject({ path: BUS(3), value: { talking_to_cue: true }, control: 'bus 3 talk' })
		expect(write.description).toBe('Talk to CUE2')
		expect(write.confirmed(talking(3))).toBe(true)
		expect(talkToCue(talking(3), 3, 'toggle').value).toEqual({ talking_to_cue: false })
	})

	it('sends on and off even when the bus already shows it, for a talk button that is released quickly', () => {
		expect(talkToCue(model(), 3, 'off').value).toEqual({ talking_to_cue: false })
		expect(talkToCue(talking(3), 3, 'on').value).toEqual({ talking_to_cue: true })
	})

	it('has no TALK on a cue bus following the mix, or on other buses', () => {
		expect(() => talkToCue(model(), 2, 'on')).toThrow('CUE1 has no TALK button') // cue mode 1
		expect(() => talkToCue(model(), 0, 'on')).toThrow('no TALK button')
		expect(() => talkToCue(model(), 12, 'on')).toThrow('no bus 12')
	})

	it('TALK ALL turns every cue bus with its own mix on, or all off if any cue bus is talking', () => {
		const on = talkToAll(model(), 'toggle')
		expect(on.map((w) => w.path)).toEqual([BUS(3), BUS(4), BUS(5), BUS(6)])
		expect(on.every((w) => w.value.talking_to_cue === true)).toBe(true)
		// Talking to CUE1 (following the mix) counts, though TALK ALL doesn't write to it
		const off = talkToAll(talking(2), 'toggle')
		expect(off.map((w) => w.path)).toEqual([BUS(3), BUS(4), BUS(5), BUS(6)])
		expect(off.every((w) => w.value.talking_to_cue === false)).toBe(true)
		expect(talkToAll(talking(4), 'on').every((w) => w.value.talking_to_cue === true)).toBe(true)
	})

	it('follows a cue bus switched from following the mix to its own mix, and back', () => {
		const tree = fixtureState()
		applyChange(tree, BUS(2), { cue_mode: 0, pan_linked: true })
		const own = new AnubisModel(tree)
		expect(own.bus(2)).toMatchObject({ hasTalk: true, monitors: false, panEditable: false })
		expect(talkToCue(own, 2, 'on').value).toEqual({ talking_to_cue: true })
		expect(talkToAll(own, 'on').map((w) => w.path)).toEqual([BUS(2), BUS(3), BUS(4), BUS(5), BUS(6)])
		expect(() => busButton(own, 2, 'dim', 'on')).toThrow('no dim button')
		expect(() => stripPan(own, 1210, 2, { to: 0 })).toThrow('linked to the mix')
		applyChange(tree, BUS(2), { cue_mode: 1, pan_linked: false })
		const following = new AnubisModel(tree)
		expect(following.bus(2)).toMatchObject({ hasTalk: false, monitors: true, panEditable: true })
		expect(() => talkToCue(following, 2, 'on')).toThrow('no TALK button')
	})

	it('sets the talkback source, as TALK INPUT in a strip menu does', () => {
		const write = talkInput(model(), 1000)
		expect(write).toMatchObject({ path: `${MIX}.settings`, value: { talk_input: 1000 }, control: 'talk input' })
		expect(write?.description).toBe('Talkback source to MIC 1')
		const tree = fixtureState()
		applyChange(tree, `${MIX}.settings`, { talk_input: 1000 })
		expect(write?.confirmed(new AnubisModel(tree))).toBe(true)
		// Already the source: nothing to send (the web UI's item would switch back to the built-in mic)
		expect(talkInput(new AnubisModel(tree), 1000)).toBeNull()
		expect(talkInput(model(), 1200)?.value).toEqual({ talk_input: 1200 }) // a linked pair, by its shown strip
	})

	it('offers TALK INPUT only on music input and talk mic strips shown on MIXER or MIXER-ALT', () => {
		expect(() => talkInput(model(), 4)).toThrow("CUE1-L can't be the talk input")
		expect(() => talkInput(model(), 1201)).toThrow("isn't shown on a monitor bus") // hidden half of a pair
		const tree = fixtureState()
		applyChange(tree, SEND(1001, 0), { visible: false })
		applyChange(tree, SEND(1001, 1), { visible: false })
		expect(() => talkInput(new AnubisModel(tree), 1001)).toThrow("MIC 2 isn't shown on a monitor bus")
		expect(() => talkInput(model(), 9999)).toThrow('no strip 9999')
	})
})

describe('cueToMonitors', () => {
	const BUS = (id: number) => `${MIX}.busses[?(@.id==${id})][0]`
	const STRIP = (id: number) => `${MIX}.strips[?(@.id==${id})][0]`
	const onMonitors = (cue: number) => {
		const tree = fixtureState()
		applyChange(tree, BUS(0), { cue_to_monitoring: cue })
		return new AnubisModel(tree)
	}

	it('puts a cue bus on the monitors through its first return strip, as its C > M button does', () => {
		const write = cueToMonitors(model(), 3, 'toggle')
		expect(write).toMatchObject({ path: STRIP(6), value: { cue_to_monitoring: 3 }, control: 'cue to monitors' })
		expect(write?.description).toBe('CUE2 on the monitors (C > M)')
		expect(write?.confirmed(model())).toBe(false)
		expect(write?.confirmed(onMonitors(3))).toBe(true)
	})

	it('takes it off with -1, and does nothing when already there', () => {
		const write = cueToMonitors(onMonitors(3), 3, 'toggle')
		expect(write).toMatchObject({ path: STRIP(6), value: { cue_to_monitoring: -1 } })
		expect(write?.confirmed(model())).toBe(true)
		expect(cueToMonitors(onMonitors(3), 3, 'on')).toBeNull()
		expect(cueToMonitors(model(), 3, 'off')).toBeNull()
	})

	it('leaves another cue bus on the monitors alone when told off, and replaces it when told on', () => {
		expect(cueToMonitors(onMonitors(4), 3, 'off')).toBeNull()
		expect(cueToMonitors(onMonitors(4), 3, 'toggle')?.value).toEqual({ cue_to_monitoring: 3 })
	})

	it('is only on cue buses with their own mix whose return strip is in the mixer', () => {
		expect(() => cueToMonitors(model(), 2, 'on')).toThrow('CUE1 has no C > M button') // cue mode 1
		expect(() => cueToMonitors(model(), 0, 'on')).toThrow('MIXER has no C > M button')
		expect(() => cueToMonitors(model(), 12, 'on')).toThrow('no bus 12')
		expect(() => cueToMonitors(model(), 4, 'on')).toThrow("CUE3's return strip isn't in the mixer")
	})

	it('refuses while the settings page has cue monitoring off, as the web UI does', () => {
		const tree = fixtureState()
		applyChange(tree, `${MIX}.settings`, { cue_monitoring_disabled: true })
		expect(() => cueToMonitors(new AnubisModel(tree), 3, 'on')).toThrow('turned off in the mixer settings')
	})
})

describe('monitorsToCue', () => {
	const BUS = (id: number) => `${MIX}.busses[?(@.id==${id})][0]`
	const STRIP = (id: number) => `${MIX}.strips[?(@.id==${id})][0]`
	const withMonToCue = (...busses: number[]) => {
		const tree = fixtureState()
		for (const b of busses) applyChange(tree, BUS(b), { monitoring_to_cue: true })
		return new AnubisModel(tree)
	}

	it('sends the monitor mix to a cue bus through its first return strip, as its M > C button does', () => {
		const write = monitorsToCue(model(), 3, 'toggle')
		expect(write).toMatchObject({ path: STRIP(6), value: { monitoring_to_cue: true } })
		expect(write?.description).toBe('M > C on for CUE2')
		expect(write?.confirmed(model())).toBe(false)
		expect(write?.confirmed(withMonToCue(3))).toBe(true)
	})

	it('turns it off, and does nothing when already there', () => {
		expect(monitorsToCue(withMonToCue(3), 3, 'toggle')?.value).toEqual({ monitoring_to_cue: false })
		expect(monitorsToCue(withMonToCue(3), 3, 'on')).toBeNull()
		expect(monitorsToCue(model(), 3, 'off')).toBeNull()
	})

	it('is only on cue buses with their own mix whose return strip is in the mixer', () => {
		expect(() => monitorsToCue(model(), 2, 'on')).toThrow('CUE1 has no M > C button')
		expect(() => monitorsToCue(model(), 0, 'on')).toThrow('MIXER has no M > C button')
		expect(() => monitorsToCue(model(), 4, 'on')).toThrow("CUE3's return strip isn't in the mixer")
	})

	it('refuses while the settings page has cue monitoring off, as the web UI does', () => {
		const tree = fixtureState()
		applyChange(tree, `${MIX}.settings`, { cue_monitoring_disabled: true })
		expect(() => monitorsToCue(new AnubisModel(tree), 3, 'on')).toThrow('turned off in the mixer settings')
		expect(() => monitorsToCueAll(new AnubisModel(tree), 'on')).toThrow('turned off in the mixer settings')
	})

	it('M > C ALL: all on, or all off when any cue bus has it, to every cue bus with a return strip', () => {
		// Only CUE2's return strips are in the fixture
		expect(monitorsToCueAll(model(), 'toggle').map((w) => [w.path, w.value])).toEqual([
			[STRIP(6), { monitoring_to_cue: true }],
		])
		// CUE3 (no return strip here) having M > C still makes the toggle clear
		expect(monitorsToCueAll(withMonToCue(4), 'toggle')[0].value).toEqual({ monitoring_to_cue: false })
		// On and off are sent whatever the state, as the web UI does
		expect(monitorsToCueAll(withMonToCue(3), 'on')[0].value).toEqual({ monitoring_to_cue: true })
	})
})

describe('identify', () => {
	it('turns identify on and off on $.identity, as the web UI does', () => {
		const write = identify(model(), 'toggle')
		expect(write).toMatchObject({ path: '$.identity', value: { identify: true }, control: 'identify' })
		const tree = fixtureState()
		applyChange(tree, '$.identity', { identify: true })
		const on = new AnubisModel(tree)
		expect(write?.confirmed(on)).toBe(true)
		expect(identify(on, 'toggle')?.value).toEqual({ identify: false })
		expect(identify(on, 'on')).toBeNull()
		expect(identify(model(), 'off')).toBeNull()
	})
})

describe('busSoundId', () => {
	const BUS = (id: number) => `${MIX}.busses[?(@.id==${id})][0]`
	const HEADPHONES = 757008898 // on MIXER-ALT and CUE1 in the fixture
	const SPEAKERS = 220994182
	const changed = (...changes: [string, Record<string, unknown>][]) => {
		const tree = fixtureState()
		for (const [path, value] of changes) applyChange(tree, path, value as never)
		return new AnubisModel(tree)
	}

	it('turns SoundID on with a profile, as the bus menu does', () => {
		const write = busSoundId(model(), 0, SPEAKERS, 'on')
		expect(write).toMatchObject({ path: BUS(0), value: { soundid_profile: SPEAKERS }, control: 'bus 0 soundid' })
		expect(write?.description).toBe('SoundID on MIXER: Speakers')
		expect(write?.confirmed(changed([BUS(0), { soundid_profile: SPEAKERS }]))).toBe(true)
	})

	it('toggles off when the bus already uses that profile, and switches from another', () => {
		expect(busSoundId(model(), 1, HEADPHONES, 'toggle')?.value).toEqual({ soundid_profile: -1 })
		expect(busSoundId(model(), 1, SPEAKERS, 'toggle')?.value).toEqual({ soundid_profile: SPEAKERS })
		expect(busSoundId(model(), 0, HEADPHONES, 'toggle')?.value).toEqual({ soundid_profile: HEADPHONES })
		expect(busSoundId(model(), 2, 0, 'off')?.description).toBe('SoundID off on CUE1')
	})

	it('does nothing when the bus is already in that state', () => {
		expect(busSoundId(model(), 0, SPEAKERS, 'off')).toBeNull()
		expect(busSoundId(model(), 1, HEADPHONES, 'on')).toBeNull()
	})

	it('is only on monitor and cue buses, with a profile the Anubis has', () => {
		expect(() => busSoundId(model(), 7, SPEAKERS, 'on')).toThrow('REVERB has no SoundID')
		expect(() => busSoundId(model(), 0, 12345, 'on')).toThrow('no SoundID profile 12345')
		const tree = fixtureState()
		;(tree._oem_ui_process_engine as Record<string, unknown>).room_correction = { profiles: [] }
		expect(() => busSoundId(new AnubisModel(tree), 0, SPEAKERS, 'on')).toThrow('no SoundID profiles')
		const neumann = changed([`${MIX}.settings`, { neumann_edition: true }])
		expect(() => busSoundId(neumann, 0, SPEAKERS, 'on')).toThrow(WriteRefused)
	})

	it('needs 10 free EQs to turn SoundID on, as the web UI checks', () => {
		const busy = changed([`${MIX}.dsp_ressources`, { allocated_eqs: 50 }])
		expect(() => busSoundId(busy, 0, SPEAKERS, 'on')).toThrow(
			'Not enough EQ resources for SoundID on MIXER: turn off 4 strip EQs or 2 bus EQs',
		)
		// Switching profile or turning it off takes no more
		expect(busSoundId(busy, 1, SPEAKERS, 'on')?.value).toEqual({ soundid_profile: SPEAKERS })
		expect(busSoundId(busy, 1, 0, 'off')?.value).toEqual({ soundid_profile: -1 })
	})
})

describe('isAllowedWrite', () => {
	it('allows the fixed list only', () => {
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { mute: true } })).toBe(true)
		expect(isAllowedWrite({ path: SEND(1200, 0), value: { link_mute: false } })).toBe(true)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { solo: true } })).toBe(true)
		expect(isAllowedWrite({ path: SEND(1200, 0), value: { link_solo: true } })).toBe(true)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { solo_safe: true } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { gain: -1445 } })).toBe(true)
		expect(isAllowedWrite({ path: SEND(1200, 0), value: { link_gain: 60 } })).toBe(true)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { gain: 61 } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { gain: -1446 } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { gain: -10.5 } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { gain: '0' } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { group_gain: 0 } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { toString: 0 } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { mute: 1 } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { mute: true, solo: true } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { pan: 0 } })).toBe(true)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { pan: 101 } })).toBe(false)
		expect(isAllowedWrite({ path: SEND(1210, 0), value: { pan_linked: false } })).toBe(false)
		const BUS = `${MIX}.busses[?(@.id==6)][0]`
		expect(isAllowedWrite({ path: BUS, value: { master_gain: -1445 } })).toBe(true)
		expect(isAllowedWrite({ path: BUS, value: { downmix: true } })).toBe(true)
		expect(isAllowedWrite({ path: BUS, value: { ref: true } })).toBe(true)
		expect(isAllowedWrite({ path: BUS, value: { ref: false } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { soundid_profile: -1 } })).toBe(true)
		expect(isAllowedWrite({ path: BUS, value: { soundid_profile: 757008898 } })).toBe(true)
		expect(isAllowedWrite({ path: BUS, value: { soundid_profile: -2 } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { soundid_profile: 1.5 } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { gain: 0 } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { pan_linked: false } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { has_solo: false } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { reset: true } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { name: 'X' } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { talking_to_cue: true } })).toBe(true)
		expect(isAllowedWrite({ path: BUS, value: { talking_to_cue: 1 } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { dim_level_on_talk: -150 } })).toBe(false)
		const STRIP = `${MIX}.strips[?(@.id==6)][0]`
		expect(isAllowedWrite({ path: STRIP, value: { cue_to_monitoring: 3 } })).toBe(true)
		expect(isAllowedWrite({ path: STRIP, value: { cue_to_monitoring: -1 } })).toBe(true)
		expect(isAllowedWrite({ path: STRIP, value: { cue_to_monitoring: -2 } })).toBe(false)
		expect(isAllowedWrite({ path: STRIP, value: { cue_to_monitoring: true } })).toBe(false)
		expect(isAllowedWrite({ path: STRIP, value: { monitoring_to_cue: true } })).toBe(true)
		expect(isAllowedWrite({ path: STRIP, value: { monitoring_to_cue: 1 } })).toBe(false)
		expect(isAllowedWrite({ path: STRIP, value: { talking_to_cue: true } })).toBe(false)
		expect(isAllowedWrite({ path: STRIP, value: { name: 'X' } })).toBe(false)
		expect(isAllowedWrite({ path: BUS, value: { cue_to_monitoring: -1 } })).toBe(false)
		const SETTINGS = `${MIX}.settings`
		expect(isAllowedWrite({ path: SETTINGS, value: { talk_input: 1000 } })).toBe(true)
		expect(isAllowedWrite({ path: SETTINGS, value: { talk_input: -1 } })).toBe(false)
		expect(isAllowedWrite({ path: SETTINGS, value: { talk_latch: true } })).toBe(false)
		expect(isAllowedWrite({ path: SETTINGS, value: { ref_level: -200 } })).toBe(false)
		expect(isAllowedWrite({ path: `${SETTINGS}.x`, value: { talk_input: 1000 } })).toBe(false)
		const CH = '$._modules[?(@.id==154)][0].custom.ins.channels[0]'
		expect(isAllowedWrite({ path: CH, value: { micGain: 575 } })).toBe(true)
		expect(isAllowedWrite({ path: CH, value: { m48V: true } })).toBe(true)
		expect(isAllowedWrite({ path: CH, value: { inputMode: 3 } })).toBe(false)
		expect(isAllowedWrite({ path: CH, value: { micAlignment: 10 } })).toBe(false)
		expect(isAllowedWrite({ path: CH, value: { z_in: true } })).toBe(false)
		expect(isAllowedWrite({ path: '$._modules[?(@.id==154)][0].custom.ins', value: { lock: true } })).toBe(false)
		expect(isAllowedWrite({ path: '$._modules[?(@.id==154)][0]', value: { lock: true } })).toBe(false)
		expect(isAllowedWrite({ path: `${SEND(1210, 0)}.x`, value: { mute: true } })).toBe(false)
		expect(isAllowedWrite({ path: '$.identity', value: { identify: true } })).toBe(true)
		expect(isAllowedWrite({ path: '$.identity', value: { identify: 'on' } })).toBe(false)
		expect(isAllowedWrite({ path: '$.identity', value: { name: 'X' } })).toBe(false)
		expect(isAllowedWrite({ path: '$.identity', value: { anubis_mission: 3 } })).toBe(false)
		expect(isAllowedWrite({ path: '$.identity.x', value: { identify: true } })).toBe(false)
		expect(isAllowedWrite({ path: '$.network', value: { mute: true } })).toBe(false)
	})
})
