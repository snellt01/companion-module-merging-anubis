// The settings of a channel's or bus's EQ and dynamics, for the "value"
// feedbacks. There are dozens for each channel and bus, so they aren't
// module variables: a button that shows one asks for it (channel_value,
// bus_value) and keeps it in a local variable of its own.

import {
	type AnubisModel,
	DYN_BAND_NAMES,
	DYN_BANDS,
	DYN_RANGES,
	type DynamicsState,
	type DynBand,
	EQ_BANDS,
	EQ_MAX_BANDS,
	EQ_TYPES,
	type EqBand,
} from './model.js'

/** Numbers are numbers: dB, Hz, ms, n of n:1. Null: not there (no such band, strip or bus) */
export type SettingValue = number | string | boolean | null
type Settings = Record<string, SettingValue>
type Choice = { id: string; label: string }

const BANDS = Object.keys(DYN_BANDS) as DynBand[]

function eqChoices(bands: number): Choice[] {
	return Array.from({ length: bands }, (_, i) => i + 1).flatMap((n) => [
		{ id: `eq${n}`, label: `EQ band ${n}: in` },
		{ id: `eq${n}_type`, label: `EQ band ${n}: type` },
		{ id: `eq${n}_freq`, label: `EQ band ${n}: frequency (Hz)` },
		{ id: `eq${n}_gain`, label: `EQ band ${n}: gain (dB)` },
		{ id: `eq${n}_q`, label: `EQ band ${n}: Q` },
	])
}

const DYNAMICS_CHOICES: Choice[] = [
	{ id: 'makeup', label: 'Dynamics: makeup gain (dB)' },
	{ id: 'auto_makeup', label: 'Dynamics: auto makeup on' },
	...BANDS.flatMap((b) => {
		const name = DYN_BAND_NAMES[b]
		return [
			{ id: b, label: `${name}: in` },
			{ id: `${b}_threshold`, label: `${name}: threshold (dB)` },
			...(DYN_RANGES[b].ratio ? [{ id: `${b}_ratio`, label: `${name}: ratio (n of n:1)` }] : []),
			{ id: `${b}_attack`, label: `${name}: attack (ms)` },
			{ id: `${b}_release`, label: `${name}: release (ms)` },
		]
	}),
]

export const CHANNEL_SETTINGS: Choice[] = [
	{ id: 'eq', label: 'EQ: on' },
	{ id: 'eq_link', label: 'EQ: linked' },
	...eqChoices(EQ_BANDS),
	{ id: 'dynamics', label: 'Dynamics: on' },
	{ id: 'dyn_link', label: 'Dynamics: linked' },
	{ id: 'key', label: 'Dynamics: key input (empty when none)' },
	...DYNAMICS_CHOICES,
]

export const BUS_SETTINGS: Choice[] = [
	{ id: 'eq', label: 'EQ: on' },
	{ id: 'eq_bands', label: 'EQ: how many bands' },
	...eqChoices(EQ_MAX_BANDS),
	{ id: 'dynamics', label: 'Dynamics: on' },
	...DYNAMICS_CHOICES,
]

const round = (v: number, decimals: number) => Number(v.toFixed(decimals))

/** µs as ms, to about three figures */
function ms(us: number): number {
	const v = us / 1000
	return round(v, v < 10 ? 2 : v < 100 ? 1 : 0)
}

function eqSettings(bands: EqBand[]): Settings {
	const result: Settings = {}
	bands.forEach((band, i) => {
		const key = `eq${i + 1}`
		result[key] = band.on
		result[`${key}_type`] = EQ_TYPES[band.type] ?? String(band.type)
		result[`${key}_freq`] = Math.round(band.freq)
		result[`${key}_gain`] = round(band.gain, 1)
		result[`${key}_q`] = round(band.q, 1)
	})
	return result
}

function dynamicsSettings(state: DynamicsState): Settings {
	const result: Settings = { dynamics: state.on, makeup: state.makeup / 10, auto_makeup: state.autoMakeup }
	for (const b of BANDS) {
		const band = state[b]
		result[b] = band.on
		result[`${b}_threshold`] = band.threshold / 10
		// The expander's 1:32 is 0.03125
		if (DYN_RANGES[b].ratio) result[`${b}_ratio`] = round(band.ratio, band.ratio < 0.1 ? 5 : 1)
		result[`${b}_attack`] = ms(band.attack)
		result[`${b}_release`] = ms(band.release)
	}
	return result
}

/** One setting of a channel's EQ or dynamics */
export function channelSetting(model: AnubisModel, strip: number, what: string): SettingValue {
	const p = model.processing(strip)
	if (!p) return null
	const settings: Settings = {
		...eqSettings(p.eqBands),
		...dynamicsSettings({ on: p.dynamics, ...p }),
		eq: p.eq,
		eq_link: p.eqLink,
		dyn_link: p.dynLink,
		key: p.sidechain >= 0 ? (model.strip(p.sidechain)?.name ?? String(p.sidechain)) : '',
	}
	return Object.hasOwn(settings, what) ? settings[what] : null
}

/** One setting of a bus's EQ or dynamics */
export function busSetting(model: AnubisModel, bus: number, what: string): SettingValue {
	const eq = model.busEq(bus)
	const dynamics = model.busDynamics(bus)
	const settings: Settings = {
		...(eq ? { ...eqSettings(eq.bands), eq: eq.on, eq_bands: eq.bands.length } : {}),
		...(dynamics ? dynamicsSettings(dynamics) : {}),
	}
	return Object.hasOwn(settings, what) ? settings[what] : null
}
