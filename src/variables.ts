import type { CompanionVariableDefinitions, CompanionVariableValues } from '@companion-module/base'
import type ModuleInstance from './main.js'
import {
	type AnubisModel,
	type ChannelProcessing,
	DYN_BANDS,
	type DynamicsState,
	DYN_RANGES,
	type DynBand,
	EQ_BANDS,
	EQ_MAX_BANDS,
	EQ_TYPES,
	formatGain,
	INPUT_MODES,
} from './model.js'
import type { DynamicsBlock, LevelMeter } from './meters.js'
import { selectedInput } from './selection.js'

export type VariablesSchema = CompanionVariableValues

// strip_<id>_* are for the MIXER bus. Level and pan on the other buses are
// strip_<id>_bus<B>_*, for each bus the strip is shown on (as the web UI
// draws it); mute and solo there are in the feedbacks.
const MIXER_BUS = 0

/** The sends, other than MIXER's, that get their own variables */
function otherSends(model: AnubisModel, strip: ReturnType<AnubisModel['strips']>[number]) {
	return [...strip.sends.values()].filter((send) => send.bus !== MIXER_BUS && send.visible && model.bus(send.bus))
}

export function UpdateVariableDefinitions(self: ModuleInstance): void {
	self.setVariableDefinitions(variableDefinitions(self.anubis?.model ?? null, self.grBlocks, self.levelMeters))
}

/**
 * A meter's variables: the reading itself is `<key>` (`gr_strip_<id>`,
 * `deesser_strip_<id>`, `level_bus_<id>_l` …), its peak `<key>_peak`, and
 * a level's clip `<key>_clip`.
 */
export function meterVariable(key: string, what: 'value' | 'peak' | 'clip' = 'value'): string {
	return what === 'value' ? key : `${key}_${what}`
}

/**
 * Variable definitions. `grBlocks` and `levelMeters`: what is metered
 * (empty unless the connection's meters are on).
 */
export function variableDefinitions(
	model: AnubisModel | null,
	grBlocks: DynamicsBlock[] = [],
	levelMeters: LevelMeter[] = [],
): CompanionVariableDefinitions<VariablesSchema> {
	const defs: CompanionVariableDefinitions<VariablesSchema> = {
		device_name: { name: 'Anubis name' },
		firmware: { name: 'Anubis firmware version' },
		identify: { name: 'Anubis identify on' },
	}
	if (!model) return defs
	defs.inputs = { name: 'Inputs as shown: strip ids in on-screen order, linked pairs once (a list)' }
	defs.input_names = { name: 'Inputs as shown: short names, in the same order (a list)' }
	defs.input_count = { name: 'Inputs as shown: how many' }
	defs.connected_inputs = { name: 'Connected inputs: strip ids in on-screen order, linked pairs once (a list)' }
	defs.connected_input_names = { name: 'Connected inputs: short names, in the same order (a list)' }
	defs.connected_input_count = { name: 'Connected inputs: how many' }
	defs.selected_input = { name: 'Selected input (the ▲ / ▼ keys): strip id' }
	defs.selected_input_name = { name: 'Selected input: short name' }
	defs.selected_input_number = { name: 'Selected input: its place among the connected inputs (empty if not connected)' }
	defs.selected_input_gain = { name: 'Selected input: level on MIXER (dB)' }
	defs.selected_input_connected = { name: 'Selected input: connected' }
	model.shownInputs().forEach((_, i) => {
		defs[`input_${i + 1}_id`] = { name: `Input ${i + 1} on screen: strip id` }
		defs[`input_${i + 1}_name`] = { name: `Input ${i + 1} on screen: short name` }
	})
	for (const s of model.strips()) {
		defs[`strip_${s.id}_name`] = { name: `${s.name}: name` }
		defs[`strip_${s.id}_connected`] = { name: `${s.name}: input connected` }
		defs[`strip_${s.id}_gain`] = { name: `${s.name}: level on MIXER (dB)` }
		defs[`strip_${s.id}_mute`] = { name: `${s.name}: muted on MIXER` }
		defs[`strip_${s.id}_solo`] = { name: `${s.name}: solo on MIXER` }
		defs[`strip_${s.id}_pan`] = { name: `${s.name}: pan on MIXER (-100 left to 100 right)` }
		for (const send of otherSends(model, s)) {
			const bus = model.bus(send.bus)!.name
			defs[`strip_${s.id}_bus${send.bus}_gain`] = { name: `${s.name}: level on ${bus} (dB)` }
			defs[`strip_${s.id}_bus${send.bus}_pan`] = { name: `${s.name}: pan on ${bus}` }
		}
	}
	for (const s of model.snapStrips()) {
		if (!model.processing(s.id)) continue
		Object.assign(defs, processingDefinitions(s.id, s.name))
	}
	for (const b of model.busses()) {
		defs[`bus_${b.id}_name`] = { name: `${b.name}: name` }
		defs[`bus_${b.id}_gain`] = { name: `${b.name}: master level (dB)` }
		defs[`bus_${b.id}_mute`] = { name: `${b.name}: muted` }
		defs[`bus_${b.id}_dim`] = { name: `${b.name}: dimmed` }
		defs[`bus_${b.id}_mono`] = { name: `${b.name}: mono` }
		if (b.hasTalk) defs[`bus_${b.id}_talk`] = { name: `${b.name}: talkback on` }
		if (b.hasCueToMonitors) defs[`bus_${b.id}_mon_to_cue`] = { name: `${b.name}: M > C on` }
		const eq = model.busEq(b.id)
		if (eq) {
			defs[`bus_${b.id}_eq`] = { name: `${b.name}: EQ on` }
			defs[`bus_${b.id}_eq_bands`] = { name: `${b.name}: EQ bands (4, 8 or 12)` }
			for (let n = 1; n <= (eq.moreBands ? EQ_MAX_BANDS : EQ_BANDS); n++) {
				defs[`bus_${b.id}_eq${n}`] = { name: `${b.name}: EQ band ${n} in` }
				defs[`bus_${b.id}_eq${n}_type`] = { name: `${b.name}: EQ band ${n} type` }
				defs[`bus_${b.id}_eq${n}_freq`] = { name: `${b.name}: EQ band ${n} frequency (Hz)` }
				defs[`bus_${b.id}_eq${n}_gain`] = { name: `${b.name}: EQ band ${n} gain (dB)` }
				defs[`bus_${b.id}_eq${n}_q`] = { name: `${b.name}: EQ band ${n} Q` }
			}
		}
		if (model.busDynamics(b.id)) {
			const d = (key: string, what: string) => (defs[`bus_${b.id}_${key}`] = { name: `${b.name}: ${what}` })
			d('dynamics', 'dynamics on')
			dynamicsDefinitions(d)
		}
		if (b.hasSoundId) {
			defs[`bus_${b.id}_soundid`] = { name: `${b.name}: SoundID profile (empty when off)` }
			defs[`bus_${b.id}_soundid_target`] = { name: `${b.name}: SoundID target mode` }
		}
	}
	defs.cue_on_monitors = { name: 'Cue bus on the monitors by C > M (empty when none)' }
	defs.talk_input = { name: 'Talkback source (strip name)' }
	defs.talk_input_id = { name: 'Talkback source (strip id; 998 is the built-in talk mic)' }
	for (const p of model.preamps()) {
		const caps = p.capabilities
		defs[`preamp_${p.inputId}_mode`] = { name: `${p.name} preamp: input type` }
		defs[`preamp_${p.inputId}_gain`] = { name: `${p.name} preamp: gain (dB)` }
		if (caps['48V'] === true) defs[`preamp_${p.inputId}_48v`] = { name: `${p.name} preamp: 48 V` }
		if (caps.pad === true) defs[`preamp_${p.inputId}_pad`] = { name: `${p.name} preamp: pad` }
		if (caps.lift === true) defs[`preamp_${p.inputId}_lift`] = { name: `${p.name} preamp: boost` }
		defs[`preamp_${p.inputId}_phase`] = { name: `${p.name} preamp: phase invert` }
		defs[`preamp_${p.inputId}_lowcut`] = { name: `${p.name} preamp: low cut` }
		defs[`preamp_${p.inputId}_cut`] = { name: `${p.name} preamp: cut` }
		defs[`preamp_${p.inputId}_lock`] = { name: `${p.name} preamp: locked` }
	}
	for (const b of grBlocks) {
		const what = `${b.kind === 'bus' ? `${b.name} bus` : b.name}: ${b.stage === 'deesser' ? 'de-esser' : 'dynamics'} gain reduction`
		defs[meterVariable(b.key)] = { name: `${what} (dB)` }
		defs[meterVariable(b.key, 'peak')] = { name: `${what}, peak hold (dB)` }
	}
	for (const meter of levelMeters) {
		for (const c of meter.channels) {
			const what = meter.kind === 'bus' ? `${c.name} bus` : c.name
			defs[meterVariable(c.key)] = { name: `${what}: level (dBFS)` }
			defs[meterVariable(c.key, 'peak')] = { name: `${what}: level, peak hold (dBFS)` }
			defs[meterVariable(c.key, 'clip')] = { name: `${what}: clipped within the peak hold` }
		}
	}
	return defs
}

export function variableValues(model: AnubisModel, selected: number | null = null): CompanionVariableValues {
	const values: CompanionVariableValues = {
		device_name: model.deviceName,
		firmware: model.firmware,
		identify: model.identify,
	}
	const inputs = model.shownInputs()
	values.inputs = inputs.map((i) => i.id)
	values.input_names = inputs.map((i) => i.name)
	values.input_count = inputs.length
	const connected = inputs.filter((i) => i.connected)
	values.connected_inputs = connected.map((i) => i.id)
	values.connected_input_names = connected.map((i) => i.name)
	values.connected_input_count = connected.length
	const sel = selectedInput(model, selected)
	const selInput = inputs.find((i) => i.id === sel)
	const selPlace = connected.findIndex((i) => i.id === sel)
	const selSend = sel === null ? undefined : model.strip(sel)?.sends.get(MIXER_BUS)
	values.selected_input = sel ?? ''
	values.selected_input_name = selInput?.name ?? ''
	values.selected_input_number = selPlace === -1 ? '' : selPlace + 1
	values.selected_input_gain = selSend ? formatGain(selSend.faderGain) : ''
	values.selected_input_connected = selInput?.connected ?? false
	inputs.forEach((input, i) => {
		values[`input_${i + 1}_id`] = input.id
		values[`input_${i + 1}_name`] = input.name
	})
	for (const s of model.strips()) {
		const send = s.sends.get(MIXER_BUS)
		values[`strip_${s.id}_name`] = s.name
		values[`strip_${s.id}_connected`] = s.connected
		values[`strip_${s.id}_gain`] = send ? formatGain(send.faderGain) : ''
		values[`strip_${s.id}_mute`] = send?.mute ?? false
		values[`strip_${s.id}_solo`] = send?.solo ?? false
		values[`strip_${s.id}_pan`] = send?.pan ?? 0
		for (const other of otherSends(model, s)) {
			values[`strip_${s.id}_bus${other.bus}_gain`] = formatGain(other.faderGain)
			values[`strip_${s.id}_bus${other.bus}_pan`] = other.pan
		}
	}
	for (const s of model.snapStrips()) {
		const p = model.processing(s.id)
		if (!p) continue
		Object.assign(values, processingValues(model, s.id, p))
	}
	for (const b of model.busses()) {
		values[`bus_${b.id}_name`] = b.name
		values[`bus_${b.id}_gain`] = formatGain(b.masterGain)
		values[`bus_${b.id}_mute`] = b.mute
		values[`bus_${b.id}_dim`] = b.dim
		values[`bus_${b.id}_mono`] = b.mono
		if (b.hasTalk) values[`bus_${b.id}_talk`] = b.talking
		if (b.hasCueToMonitors) values[`bus_${b.id}_mon_to_cue`] = b.monitorsToCue
		const eq = model.busEq(b.id)
		if (eq) {
			values[`bus_${b.id}_eq`] = eq.on
			values[`bus_${b.id}_eq_bands`] = eq.bands.length
			// blank for a band the EQ doesn't have (yet)
			for (let n = 1; n <= (eq.moreBands ? EQ_MAX_BANDS : EQ_BANDS); n++) {
				const band = eq.bands[n - 1]
				values[`bus_${b.id}_eq${n}`] = band?.on ?? false
				values[`bus_${b.id}_eq${n}_type`] = band ? (EQ_TYPES[band.type] ?? String(band.type)) : ''
				values[`bus_${b.id}_eq${n}_freq`] = band ? Math.round(band.freq) : ''
				values[`bus_${b.id}_eq${n}_gain`] = band ? band.gain.toFixed(1) : ''
				values[`bus_${b.id}_eq${n}_q`] = band ? Number(band.q.toFixed(1)) : ''
			}
		}
		const dyn = model.busDynamics(b.id)
		if (dyn) {
			const v = (key: string, value: string | number | boolean) => (values[`bus_${b.id}_${key}`] = value)
			v('dynamics', dyn.on)
			dynamicsValues(v, dyn)
		}
		if (b.hasSoundId) {
			const profile = model.soundIdProfiles?.find((p) => p.id === b.soundId)
			values[`bus_${b.id}_soundid`] = b.soundId === -1 ? '' : (profile?.name ?? String(b.soundId))
			values[`bus_${b.id}_soundid_target`] = profile?.targetMode ?? ''
		}
	}
	const cue = model.cueOnMonitors
	values.cue_on_monitors = cue === null || cue === -1 ? '' : (model.bus(cue)?.name ?? String(cue))
	const talk = model.talkInput
	values.talk_input = talk === null ? '' : (model.strip(talk)?.name ?? String(talk))
	values.talk_input_id = talk ?? ''
	for (const p of model.preamps()) {
		values[`preamp_${p.inputId}_mode`] = INPUT_MODES[p.mode] ?? String(p.mode)
		values[`preamp_${p.inputId}_gain`] = (p.gain / 10).toFixed(1)
		if (p.capabilities['48V'] === true) values[`preamp_${p.inputId}_48v`] = p.phantom
		if (p.capabilities.pad === true) values[`preamp_${p.inputId}_pad`] = p.pad
		if (p.capabilities.lift === true) values[`preamp_${p.inputId}_lift`] = p.lift
		values[`preamp_${p.inputId}_phase`] = p.phase
		values[`preamp_${p.inputId}_lowcut`] = p.lowCut
		values[`preamp_${p.inputId}_cut`] = p.cut
		values[`preamp_${p.inputId}_lock`] = p.lock
	}
	return values
}

const BAND_WORDS: Record<DynBand, string> = { gate: 'gate', exp: 'expander', comp: 'compressor', lim: 'limiter' }

/** A channel's EQ and dynamics variables: strip_<id>_… */
function processingDefinitions(id: number, name: string): Record<string, { name: string }> {
	const defs: Record<string, { name: string }> = {}
	const d = (key: string, what: string) => (defs[`strip_${id}_${key}`] = { name: `${name}: ${what}` })
	d('eq', 'EQ on')
	d('eq_link', 'EQ linked')
	for (let n = 1; n <= EQ_BANDS; n++) {
		d(`eq${n}`, `EQ band ${n} in`)
		d(`eq${n}_type`, `EQ band ${n} type`)
		d(`eq${n}_freq`, `EQ band ${n} frequency (Hz)`)
		d(`eq${n}_gain`, `EQ band ${n} gain (dB)`)
		d(`eq${n}_q`, `EQ band ${n} Q`)
	}
	d('dynamics', 'dynamics on')
	d('dyn_link', 'dynamics linked')
	d('key', 'dynamics key input (empty when none)')
	dynamicsDefinitions(d)
	return defs
}

/** A dynamics section's makeup and band variables, a channel's or a bus's (`d` adds the prefix) */
function dynamicsDefinitions(d: (key: string, what: string) => void): void {
	d('makeup', 'dynamics makeup gain (dB)')
	d('auto_makeup', 'dynamics auto makeup on')
	for (const b of Object.keys(DYN_BANDS) as DynBand[]) {
		const w = BAND_WORDS[b]
		d(b, `${w} in`)
		d(`${b}_threshold`, `${w} threshold (dB)`)
		if (DYN_RANGES[b].ratio) d(`${b}_ratio`, `${w} ratio (n of n:1)`)
		d(`${b}_attack`, `${w} attack (ms)`)
		d(`${b}_release`, `${w} release (ms)`)
	}
}

function dynamicsValues(v: (key: string, value: string | number | boolean) => void, s: DynamicsState): void {
	v('makeup', (s.makeup / 10).toFixed(1))
	v('auto_makeup', s.autoMakeup)
	for (const b of Object.keys(DYN_BANDS) as DynBand[]) {
		const band = s[b]
		v(b, band.on)
		v(`${b}_threshold`, (band.threshold / 10).toFixed(1))
		if (DYN_RANGES[b].ratio) v(`${b}_ratio`, Number(band.ratio.toFixed(band.ratio < 0.1 ? 5 : 1)))
		v(`${b}_attack`, ms(band.attack))
		v(`${b}_release`, ms(band.release))
	}
}

const ms = (us: number) => {
	const v = us / 1000
	return v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : v.toFixed(0)
}

function processingValues(
	model: AnubisModel,
	id: number,
	p: ChannelProcessing,
): Record<string, string | number | boolean> {
	const values: Record<string, string | number | boolean> = {}
	const v = (key: string, value: string | number | boolean) => (values[`strip_${id}_${key}`] = value)
	v('eq', p.eq)
	v('eq_link', p.eqLink)
	for (let n = 1; n <= EQ_BANDS; n++) {
		// blank when the state holds no bands
		const band = p.eqBands[n - 1]
		v(`eq${n}`, band?.on ?? false)
		v(`eq${n}_type`, band ? (EQ_TYPES[band.type] ?? String(band.type)) : '')
		v(`eq${n}_freq`, band ? Math.round(band.freq) : '')
		v(`eq${n}_gain`, band ? band.gain.toFixed(1) : '')
		v(`eq${n}_q`, band ? Number(band.q.toFixed(1)) : '')
	}
	v('dynamics', p.dynamics)
	v('dyn_link', p.dynLink)
	v('key', p.sidechain >= 0 ? (model.strip(p.sidechain)?.name ?? String(p.sidechain)) : '')
	dynamicsValues(v, { on: p.dynamics, ...p })
	return values
}
