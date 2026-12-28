// Reads what the module needs out of the Anubis's state tree. Everything is
// addressed by the tree's own ids (strip, bus, input), never by on-screen
// position, which changes when strips are moved.

import { channelNames, type DynamicsBlock, type LevelMeter } from './meters.js'
import type { Json, JsonObject } from './tree.js'

export const MIXER_PATH = '$._oem_ui_process_engine.music.mixer'
/** Router module types: analogue outputs and analogue inputs */
const IO_OUTPUTS = 150
const IO_INPUTS = 151
export const MUSIC_MISSION = 3
/** Firmware the module has been tested on, newest first (any other gets a warning in the log) */
export const TESTED_FIRMWARE: readonly string[] = [
	'2.1.1-RL-26Q4-20261119.2+66bd8ca2',
	'2.0.0-RL-26Q2-20260605.2+9abce1f5',
]
// Levels are integer tenths of a dB; this is the bottom of the range (-inf).
export const GAIN_MIN = -1445
export const GAIN_MAX = 60

export interface Send {
	bus: number
	/** This strip's own level */
	gain: number
	/** What its fader shows: `link_gain` for a collapsed linked pair (whose two sides can differ), else `gain` */
	faderGain: number
	pan: number
	mute: boolean
	solo: boolean
	/** The strip is shown on this bus */
	visible: boolean
}

// Strip types (`strips[].type`) the web UI gives no mute or solo buttons:
// talk mics (local, peered) get none, cue returns get M > C, TALK, C > M.
const NO_MUTE_SOLO_TYPES = new Set([2, 3, 6])
// Strip types the web UI draws a fader on: music input, DAW input, effect return.
const FADER_TYPES = new Set([1, 4, 7])
// Strip types whose menu offers TALK INPUT (on a monitor bus): music input, talk mics.
const TALK_INPUT_TYPES = new Set([1, 2, 3])
// A cue bus's return strips: ids 2 × the bus id and the next.
export const CUE_RETURN_TYPE = 6

export interface Strip {
	id: number
	name: string
	type: number
	/** Its group, or -1 */
	groupId: number
	/** The web UI shows mute and solo buttons on strips of this type */
	hasMuteSolo: boolean
	/** The web UI shows a fader on strips of this type */
	hasFader: boolean
	/** The web UI's strip menu offers TALK INPUT on strips of this type */
	canTalk: boolean
	/** For a linked pair shown as one strip: the other strip's id */
	partnerId: number | null
	/** Shown as one strip with its partner, and this is the one shown (the lower id, as in the web UI) */
	isPairLeader: boolean
	/** Linked and collapsed, as the web UI tests it (whether or not the partner is in the mixer) */
	collapsedLink: boolean
	connected: boolean
	sends: Map<number, Send>
}

export interface Bus {
	id: number
	name: string
	/** 1 monitor, 2 cue, 3 effect, 4 insert (send) */
	type: number
	masterGain: number
	mute: boolean
	dim: boolean
	mono: boolean
	hasSolo: boolean
	/**
	 * A monitor bus, or a cue bus following the mix (cue mode 1): the web
	 * UI gives these Dim and Mono buttons, and pan on them is never linked
	 */
	monitors: boolean
	/** Strip pan can be changed on this bus (it isn't linked to the mix's) */
	panEditable: boolean
	/** A cue bus's `cue_mode` (0 its own mix, 1 following the mix), else -1 */
	cueMode: number
	/** Talkback to this cue bus is on */
	talking: boolean
	/** The web UI gives this bus a TALK button: a cue bus with its own mix (cue mode 0) */
	hasTalk: boolean
	/**
	 * The web UI gives this bus C > M (cue to monitors) and M > C (monitors
	 * to cue) buttons: a cue bus with its own mix
	 */
	hasCueToMonitors: boolean
	/** M > C: the monitor mix is sent to this cue bus */
	monitorsToCue: boolean
	/** The SoundID Reference profile in use (`soundid_profile`), -1 for none */
	soundId: number
	/** The web UI offers SoundID on this bus: a monitor or cue bus, not on the Neumann edition */
	hasSoundId: boolean
}

/** A SoundID Reference profile loaded on the Anubis */
export interface SoundIdProfile {
	id: number
	name: string
	/** 'Flat', 'Custom', 'TranslationCheck' or '' */
	targetMode: string
}

export const INPUT_MODES = ['Mic', 'Line', 'Instrument'] as const
/** Each input mode's gain field, and the capability flag that says the preamp has the mode */
export const GAIN_FIELDS = ['micGain', 'lineGain', 'instrumentGain'] as const
export const MODE_CAPABILITIES = ['mic', 'line', 'instrument'] as const

export interface Preamp {
	/** The input (and strip) this preamp feeds */
	inputId: number
	name: string
	moduleId: number
	channel: number
	mode: number
	/** No input mode reported: the web UI shows "Off Line" and disables the preamp */
	offline: boolean
	/** The gain field for the current mode (micGain, lineGain or instrumentGain) */
	gainField: string
	gain: number
	phantom: boolean
	pad: boolean
	lift: boolean
	phase: boolean
	cut: boolean
	lowCut: boolean
	lowCutFreq: number
	lock: boolean
	capabilities: JsonObject
}

/**
 * Snap (subset) categories a channel's effect section offers, in the web
 * UI's order. Reverb and Eventide snaps are for the reverb bus only.
 */
export const SNAP_CATEGORIES = ['eq', 'dynamics', 'deesser'] as const
export type SnapCategory = (typeof SNAP_CATEGORIES)[number]
export const SNAP_CATEGORY_NAMES: Record<SnapCategory, string> = {
	eq: 'EQ',
	dynamics: 'Dynamics',
	deesser: 'De-esser',
}
/** Snap slots per category */
export const SNAP_SLOTS = 18
// Strip types whose strip has EQ and DYN buttons for its own input: music and DAW inputs
const SNAP_STRIP_TYPES = new Set([1, 4])

/** A channel's dynamics bands: their place in `dynamics_bands` */
export const DYN_BANDS = { gate: 0, exp: 1, comp: 2, lim: 3 } as const
export type DynBand = keyof typeof DYN_BANDS
export const DYN_BAND_NAMES: Record<DynBand, string> = {
	gate: 'Gate',
	exp: 'Expander',
	comp: 'Compressor',
	lim: 'Limiter',
}
/**
 * The bands the web UI has buttons for (GATE, COMP, LIM): it has no
 * expander control, so the module never writes the expander (its state is
 * still shown)
 */
export const DYN_UI_BANDS: readonly DynBand[] = ['gate', 'comp', 'lim']
/** A band setting a key or dial can change */
export type DynParam = 'threshold' | 'ratio' | 'attack' | 'release'
/**
 * What the web UI lets the user set on each band, in the tree's units:
 * threshold in tenths of a dB, ratio as n (shown n:1), attack and release
 * in µs. The gate's ratio (1:32) and the limiter's (32:1) are fixed: the UI
 * has no control for them.
 */
export const DYN_RANGES: Record<DynBand, Partial<Record<DynParam, { min: number; max: number }>>> = {
	gate: { threshold: { min: -1440, max: 0 }, attack: { min: 100, max: 200000 }, release: { min: 12000, max: 2000000 } },
	exp: {
		threshold: { min: -1440, max: 0 },
		ratio: { min: 0.03125, max: 1 },
		attack: { min: 100, max: 200000 },
		release: { min: 12000, max: 2000000 },
	},
	comp: {
		threshold: { min: -960, max: 0 },
		ratio: { min: 1, max: 32 },
		attack: { min: 100, max: 200000 },
		release: { min: 11000, max: 2000000 },
	},
	lim: { threshold: { min: -1440, max: 0 }, attack: { min: 100, max: 200000 }, release: { min: 50000, max: 2000000 } },
}
/**
 * The web UI's log-scale knobs (frequency, Q, ratio, attack, release): a
 * value's place along the knob's travel is
 * (ln(v − min + 1) / ln(max − min + 1))^curve, with each knob's own curve.
 * A step of the module's "up or down" actions is 1/KNOB_STEPS of that travel.
 */
export const KNOB_CURVES = { freq: 2.5, q: 2.5, time: 2.7, ratio: 0.73 } as const
export const KNOB_STEPS = 100
export function knobPosition(min: number, max: number, value: number, curve: number): number {
	if (min === max || value > max) return 1
	if (value < min) return 0
	return (Math.log(value - min + 1) / Math.log(max - min + 1)) ** curve
}
export function knobValue(min: number, max: number, position: number, curve: number): number {
	const p = Math.min(1, Math.max(0, position))
	return Math.min(max, Math.max(min, Math.exp(Math.log(max - min + 1) * p ** (1 / curve)) + min - 1))
}

/** Makeup gain, tenths of a dB */
export const MAKEUP_MIN = -360
export const MAKEUP_MAX = 360

/** EQ bands per channel, and what each can be */
export const EQ_BANDS = 4
/**
 * A bus EQ's most bands: the web UI adds and removes them four at a time
 * (ADD BANDS 5–8, 9–12), on buses 0–6 only (MIXER, MIXER-ALT, the cue buses)
 */
export const EQ_MAX_BANDS = 12
export const EQ_BAND_GROUP = 4
/** The bus ids the web UI offers ADD BANDS on: 0 up to (not including) the reverb bus, 7 */
export const EQ_MORE_BANDS_BUSES = { min: 0, max: 6 }
export const EQ_TYPES = ['Low Cut', 'Low Shelf', 'Peak', 'High Shelf', 'High Cut'] as const
export type EqParam = 'freq' | 'gain' | 'q'
/** freq in Hz (whole), gain in dB (to 0.1), Q whole: as the web UI's knobs send them */
export const EQ_RANGES: Record<EqParam, { min: number; max: number }> = {
	freq: { min: 20, max: 20000 },
	gain: { min: -24, max: 24 },
	q: { min: 1, max: 100 },
}

export interface DynamicsBand {
	/** Tenths of a dB */
	threshold: number
	/** n of n:1 */
	ratio: number
	/** µs */
	attack: number
	/** µs */
	release: number
	/** Not bypassed */
	on: boolean
}

/** A bus's dynamics: as a section, and whether the web UI keeps it always on (the DYNAMICS bus) */
export type BusDynamics = DynamicsState & { alwaysOn: boolean }

export interface EqBand {
	/** Index in EQ_TYPES */
	type: number
	/** Hz */
	freq: number
	/** dB */
	gain: number
	q: number
	/** Not bypassed */
	on: boolean
}

/** A bus's EQ, as the web UI's effect section shows it (buses have no EQ link) */
export interface BusEq {
	on: boolean
	/** 4, or on buses that can have more, 8 or 12 */
	bands: EqBand[]
	/** The web UI offers ADD BANDS / REMOVE BANDS on this bus */
	moreBands: boolean
}

/**
 * A dynamics section's settings, a channel's or a bus's: on, makeup gain
 * (tenths of a dB), auto makeup, and its four bands
 */
export interface DynamicsState {
	on: boolean
	makeup: number
	autoMakeup: boolean
	gate: DynamicsBand
	exp: DynamicsBand
	comp: DynamicsBand
	lim: DynamicsBand
}

/** The bus type the web UI shows no BUS DYNAMICS for: REVERB and DYNAMICS (effect returns) */
export const BUS_TYPE_EFFECT = 3
/**
 * The DYNAMICS bus (parallel processing): an effect return, but the web UI
 * opens its dynamics from its return strips, always on (its on button
 * only explains that), so its settings can be changed but not its on/off
 */
export const DYNAMICS_BUS = 8

export interface ChannelProcessing {
	eq: boolean
	/** The pair's EQ linked (stereo) */
	eqLink: boolean
	/** Empty when the state holds none */
	eqBands: EqBand[]
	dynamics: boolean
	/** The pair's dynamics linked (stereo) */
	dynLink: boolean
	/** Makeup gain, tenths of a dB */
	makeup: number
	autoMakeup: boolean
	/** Key input id, or -1 for none */
	sidechain: number
	/** The other input of a linked pair, -1 when none */
	partnerInput: number
	gate: DynamicsBand
	exp: DynamicsBand
	comp: DynamicsBand
	lim: DynamicsBand
}

/** A stored snap: a slot that isn't empty */
export interface Snap {
	category: SnapCategory
	id: number
	name: string
	/** One of the Anubis's factory snaps */
	readOnly: boolean
}

function obj(v: Json | undefined): JsonObject {
	return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}
}
function arr(v: Json | undefined): Json[] {
	return Array.isArray(v) ? v : []
}
function num(v: Json | undefined, fallback = 0): number {
	return typeof v === 'number' ? v : fallback
}
function bool(v: Json | undefined): boolean {
	return v === true
}
function str(v: Json | undefined): string {
	return typeof v === 'string' ? v : ''
}

/** A `dynamics` block read into its settings; null when it doesn't have its four bands */
function dynamicsOf(dyn: JsonObject): DynamicsState | null {
	const bands = arr(dyn.dynamics_bands).map(obj)
	const band = (b: DynBand): DynamicsBand | null => {
		const raw = bands[DYN_BANDS[b]]
		return raw && typeof raw.threshold === 'number' && typeof raw.bypass === 'boolean'
			? {
					threshold: raw.threshold,
					ratio: num(raw.ratio),
					attack: num(raw.attack),
					release: num(raw.release),
					on: !raw.bypass,
				}
			: null
	}
	const gate = band('gate')
	const exp = band('exp')
	const comp = band('comp')
	const lim = band('lim')
	if (!gate || !exp || !comp || !lim) return null
	return { on: bool(dyn.enabled), makeup: num(dyn.gain), autoMakeup: bool(dyn.auto_gain), gate, exp, comp, lim }
}

function eqBandsOf(eq: JsonObject): EqBand[] {
	return arr(eq.eq_bands)
		.map(obj)
		.map((b) => ({ type: num(b.type), freq: num(b.freq), gain: num(b.gain), q: num(b.Q), on: !bool(b.bypass) }))
}

export class AnubisModel {
	constructor(readonly tree: JsonObject) {}

	private get mixer(): JsonObject {
		return obj(obj(obj(obj(this.tree._oem_ui_process_engine).music)).mixer)
	}

	get deviceName(): string {
		return str(obj(this.tree.identity).name)
	}

	get mission(): number {
		return num(obj(this.tree.identity).anubis_mission, -1)
	}

	get firmware(): string {
		return str(this.tree._firmware_version_long)
	}

	get identify(): boolean {
		return bool(obj(this.tree.identity).identify)
	}

	private inputs(): Map<number, JsonObject> {
		return new Map(arr(this.mixer.inputs).map((i) => [num(obj(i).id, -1), obj(i)]))
	}

	/** The strips shown in the mixer, in on-screen order */
	strips(): Strip[] {
		const inputs = this.inputs()
		const byId = new Map(arr(this.mixer.strips).map((s) => [num(obj(s).id, -1), obj(s)]))
		const shown = arr(this.mixer.displayed_strips)
			.map(obj)
			.sort((a, b) => num(a.display_number) - num(b.display_number))
			.map((d) => num(d.id, -1))
		const result: Strip[] = []
		for (const id of shown) {
			const s = byId.get(id)
			if (!s) continue
			const input = inputs.get(num(s.input_id, -1)) ?? {}
			const linked = num(input.linked_input_id, -1)
			const collapsedLink = linked !== -1 && bool(input.collapsed_link)
			const partnerId = collapsedLink && byId.has(linked) ? linked : null
			const type = num(s.type, -1)
			result.push({
				id,
				name: str(s.name),
				type,
				groupId: num(s.group_id, -1),
				hasMuteSolo: !NO_MUTE_SOLO_TYPES.has(type),
				hasFader: FADER_TYPES.has(type),
				canTalk: TALK_INPUT_TYPES.has(type),
				partnerId,
				isPairLeader: partnerId !== null && id < partnerId,
				collapsedLink,
				connected: bool(input.connected) && num(input.connection_state) === 1,
				sends: new Map(
					arr(s.sends).map((raw) => {
						const send = obj(raw)
						const bus = num(send.id, -1)
						const gain = num(send.gain, GAIN_MIN)
						return [
							bus,
							{
								bus,
								gain,
								faderGain: collapsedLink ? num(send.link_gain, gain) : gain,
								pan: num(send.pan),
								mute: bool(send.mute),
								solo: bool(send.solo),
								visible: bool(send.visible),
							},
						]
					}),
				),
			})
		}
		return result
	}

	strip(id: number): Strip | undefined {
		return this.strips().find((s) => s.id === id)
	}

	/**
	 * Whether a group is collapsed on a bus (its strips are then shown as
	 * one group strip there). Null when the group isn't in the state.
	 */
	groupCollapsedOn(groupId: number, busId: number): boolean | null {
		const group = arr(this.mixer.groups)
			.map(obj)
			.find((g) => num(g.id, -1) === groupId)
		const collapsed = group ? arr(group.collapsed_on_bus)[busId] : undefined
		return typeof collapsed === 'boolean' ? collapsed : null
	}

	/**
	 * The level a bus's REF puts its master at (mixer settings, tenths of a
	 * dB). A bus's own `ref` field is only a trigger: the Anubis resets it
	 * without saying so, so it says nothing about the bus.
	 */
	get refLevel(): number | null {
		const level = obj(this.mixer.settings).ref_level
		return typeof level === 'number' ? level : null
	}

	/** The input the talkback uses (a strip id; 998 is the built-in talk mic), from the mixer settings */
	get talkInput(): number | null {
		const input = obj(this.mixer.settings).talk_input
		return typeof input === 'number' ? input : null
	}

	/**
	 * The cue bus on the monitors by C > M (MIXER's `cue_to_monitoring`, as
	 * the web UI reads it): a bus id, -1 for none, null when not in the state
	 */
	get cueOnMonitors(): number | null {
		const mixerBus = arr(this.mixer.busses)
			.map(obj)
			.find((b) => num(b.id, -1) === 0)
		const cue = mixerBus?.cue_to_monitoring
		return typeof cue === 'number' ? cue : null
	}

	/** The settings page has turned C > M and M > C off; null when not in the state */
	get cueMonitoringDisabled(): boolean | null {
		const disabled = obj(this.mixer.settings).cue_monitoring_disabled
		return typeof disabled === 'boolean' ? disabled : null
	}

	/** A cue bus's first return strip (id 2 × the bus id), shown or not; undefined when it isn't in the mixer */
	cueReturnStrip(busId: number): number | undefined {
		const id = busId * 2
		const strip = arr(this.mixer.strips)
			.map(obj)
			.find((s) => num(s.id, -1) === id)
		return strip && num(strip.type, -1) === CUE_RETURN_TYPE ? id : undefined
	}

	/** The SoundID Reference profiles loaded on the Anubis; null when the state has no list */
	get soundIdProfiles(): SoundIdProfile[] | null {
		const profiles = obj(obj(this.tree._oem_ui_process_engine).room_correction).profiles
		if (!Array.isArray(profiles)) return null
		return profiles.map(obj).map((p) => ({ id: num(p.id, -1), name: str(p.name), targetMode: str(p.target_mode) }))
	}

	/** EQs the mixer's DSP has left (SoundID needs 10 on a bus that has none); null when not reported */
	get freeEqs(): number | null {
		const dsp = obj(this.mixer.dsp_ressources)
		return typeof dsp.max_eqs === 'number' && typeof dsp.allocated_eqs === 'number'
			? dsp.max_eqs - dsp.allocated_eqs
			: null
	}

	/** Dynamics the mixer's DSP has left; null when not reported */
	get freeDynamics(): number | null {
		const dsp = obj(this.mixer.dsp_ressources)
		return typeof dsp.max_dynamics === 'number' && typeof dsp.allocated_dynamics === 'number'
			? dsp.max_dynamics - dsp.allocated_dynamics
			: null
	}

	/**
	 * The mixer's post-FX master gains left (`max_post_fx_mastergain` −
	 * `allocated_…`): the web UI turns no dynamics on, channel or bus, with
	 * none left. Null when not reported.
	 */
	get freePostFxMasterGains(): number | null {
		const dsp = obj(this.mixer.dsp_ressources)
		return typeof dsp.max_post_fx_mastergain === 'number' && typeof dsp.allocated_post_fx_mastergain === 'number'
			? dsp.max_post_fx_mastergain - dsp.allocated_post_fx_mastergain
			: null
	}

	/**
	 * A channel input's EQ and dynamics as its effect section shows them;
	 * null when the input has no EQ or dynamics block, or the dynamics
	 * don't have their four bands
	 */
	processing(inputId: number): ChannelProcessing | null {
		const input = this.inputs().get(inputId)
		const eq = input?.eq
		const dyn = input?.dynamics
		if (typeof eq !== 'object' || eq === null || Array.isArray(eq)) return null
		if (typeof dyn !== 'object' || dyn === null || Array.isArray(dyn)) return null
		const d = dynamicsOf(dyn)
		if (!d) return null
		const { gate, exp, comp, lim } = d
		return {
			eq: bool(eq.enabled),
			eqLink: bool(eq.linked),
			eqBands: eqBandsOf(eq),
			dynamics: d.on,
			dynLink: bool(dyn.linked),
			makeup: d.makeup,
			autoMakeup: d.autoMakeup,
			sidechain: num(dyn.dynamics_sidechain, -1),
			partnerInput: num(input?.linked_input_id, -1),
			gate,
			exp,
			comp,
			lim,
		}
	}

	/** The channel's dynamics as a section (on, makeup, bands); null as for processing() */
	channelDynamics(inputId: number): DynamicsState | null {
		const p = this.processing(inputId)
		if (!p) return null
		const { dynamics: on, makeup, autoMakeup, gate, exp, comp, lim } = p
		return { on, makeup, autoMakeup, gate, exp, comp, lim }
	}

	/**
	 * A shown bus's dynamics, on the buses the web UI shows them for: those
	 * with BUS DYNAMICS (not the effect returns) and the DYNAMICS bus
	 * (always on); null otherwise, or when its block isn't in the state
	 */
	busDynamics(busId: number): BusDynamics | null {
		const bus = this.bus(busId)
		if (!bus || (bus.type === BUS_TYPE_EFFECT && busId !== DYNAMICS_BUS)) return null
		const raw = arr(this.mixer.busses)
			.map(obj)
			.find((b) => num(b.id, -1) === busId)
		const dyn = raw?.dynamics
		const state = typeof dyn === 'object' && dyn !== null && !Array.isArray(dyn) ? dynamicsOf(dyn) : null
		return state && { ...state, alwaysOn: busId === DYNAMICS_BUS }
	}

	busses(): Bus[] {
		const neumann = bool(obj(this.mixer.settings).neumann_edition)
		return arr(this.mixer.busses)
			.map(obj)
			.filter((b) => b.enabled !== false)
			.map((b) => {
				const type = num(b.type, -1)
				const cueMode = type === 2 ? num(b.cue_mode, -1) : -1
				const monitors = type === 1 || cueMode === 1
				return {
					id: num(b.id, -1),
					name: str(b.name),
					type,
					masterGain: num(b.master_gain, GAIN_MIN),
					mute: bool(b.mute),
					dim: bool(b.dim),
					mono: bool(b.downmix),
					hasSolo: bool(b.has_solo),
					monitors,
					panEditable: monitors || !bool(b.pan_linked),
					cueMode,
					talking: bool(b.talking_to_cue),
					hasTalk: cueMode === 0,
					hasCueToMonitors: cueMode === 0,
					monitorsToCue: bool(b.monitoring_to_cue),
					soundId: num(b.soundid_profile, -1),
					hasSoundId: (type === 1 || type === 2) && !neumann,
				}
			})
	}

	bus(id: number): Bus | undefined {
		return this.busses().find((b) => b.id === id)
	}

	/** A shown bus's EQ; null when the bus or its EQ block isn't in the state */
	busEq(busId: number): BusEq | null {
		if (!this.bus(busId)) return null
		const eq = this.rawBusEq(busId)
		if (!eq) return null
		return {
			on: bool(eq.enabled),
			bands: eqBandsOf(eq),
			moreBands: busId >= EQ_MORE_BANDS_BUSES.min && busId <= EQ_MORE_BANDS_BUSES.max,
		}
	}

	/**
	 * A bus EQ's bands exactly as the state holds them: what the web UI
	 * sends back, unchanged, when it adds or removes bands
	 */
	busEqRawBands(busId: number): Json[] | null {
		const eq = this.rawBusEq(busId)
		return eq && Array.isArray(eq.eq_bands) ? eq.eq_bands : null
	}

	private rawBusEq(busId: number): JsonObject | null {
		const raw = arr(this.mixer.busses)
			.map(obj)
			.find((b) => num(b.id, -1) === busId)
		const eq = raw?.eq
		return typeof eq === 'object' && eq !== null && !Array.isArray(eq) ? eq : null
	}

	private inputOfStrip(): (stripId: number) => number {
		const rawStrips = new Map(arr(this.mixer.strips).map((s) => [num(obj(s).id, -1), obj(s)]))
		return (stripId) => num(rawStrips.get(stripId)?.input_id, -1)
	}

	/**
	 * Dynamics and de-essers in use, for the gain-reduction meters. Dynamics:
	 * shown strips whose input has dynamics on (a linked pair shown as one
	 * strip once, by its first strip, covering both inputs), then buses with
	 * dynamics on. The meter lists give an input its input id and a bus its
	 * id × 2 and × 2 + 1; the ranges can overlap, so a bus id already used by
	 * an input with dynamics on is left out. Then, with the de-esser licence,
	 * the shown strips whose input has its de-esser on (inputs only have one).
	 */
	dynamicsBlocks(): DynamicsBlock[] {
		const inputs = this.inputs()
		const inputOf = this.inputOfStrip()
		const stage = (v: JsonObject | undefined, name: 'dynamics' | 'deesser'): JsonObject | null => {
			const d = obj(v?.[name])
			return bool(d.enabled) ? d : null
		}
		const blocks: DynamicsBlock[] = []
		const used = new Set<number>()
		const strips = this.strips()
		const stripBlocks = (name: 'dynamics' | 'deesser') => {
			for (const strip of strips) {
				if (strip.partnerId !== null && !strip.isPairLeader) continue
				const partner = strips.find((s) => s.id === strip.partnerId)
				const ids = [inputOf(strip.id)]
				if (strip.partnerId !== null) ids.push(inputOf(strip.partnerId))
				const on = ids.filter((id) => stage(inputs.get(id), name) !== null)
				if (on.length === 0) continue
				if (name === 'dynamics') for (const id of on) used.add(id)
				blocks.push({
					key: `${name === 'dynamics' ? 'gr' : 'deesser'}_strip_${strip.id}`,
					kind: 'strip',
					stage: name,
					id: strip.id,
					name: partner ? pairName(strip.name, partner.name) : strip.name,
					meterIds: on,
					makeup: name === 'dynamics' ? num(stage(inputs.get(on[0]), name)?.gain) : 0,
				})
			}
		}
		stripBlocks('dynamics')
		for (const raw of arr(this.mixer.busses).map(obj)) {
			const d = stage(raw, 'dynamics')
			const id = num(raw.id, -1)
			if (!d || id < 0 || raw.enabled === false) continue
			const ids = [id * 2, id * 2 + 1].filter((m) => !used.has(m))
			if (ids.length === 0) continue
			blocks.push({
				key: `gr_bus_${id}`,
				kind: 'bus',
				stage: 'dynamics',
				id,
				name: str(raw.name),
				meterIds: ids,
				makeup: num(d.gain),
			})
		}
		// The web UI shows the de-esser only with its licence
		if (this.deesserAuthorized) stripBlocks('deesser')
		return blocks
	}

	/**
	 * Level meters: the shown strips (a linked pair as one, both sides), the
	 * buses (L/R), and with `io` the analogue inputs and outputs (router
	 * modules of types 151 and 150, as the web UI lists them, not hidden).
	 */
	levelMeters(io: boolean): LevelMeter[] {
		const inputOf = this.inputOfStrip()
		const strips = this.strips()
		const result: LevelMeter[] = []
		for (const strip of strips) {
			if (strip.partnerId !== null && !strip.isPairLeader) continue
			const partner = strips.find((s) => s.id === strip.partnerId)
			const sides = partner ? [strip, partner] : [strip]
			result.push({
				key: `strip_${strip.id}`,
				kind: 'strip',
				name: partner ? pairName(strip.name, partner.name) : strip.name,
				channels: sides.map((s) => ({
					key: `level_strip_${s.id}`,
					name: s.name,
					source: { from: 'strip', id: inputOf(s.id) },
				})),
			})
		}
		for (const bus of this.busses()) {
			result.push({
				key: `bus_${bus.id}`,
				kind: 'bus',
				name: bus.name,
				channels: ['l', 'r'].map((side, index) => ({
					key: `level_bus_${bus.id}_${side}`,
					name: `${bus.name} ${side.toUpperCase()}`,
					source: { from: 'bus', id: bus.id, index },
				})),
			})
		}
		if (!io) return result
		for (const m of arr(this.tree._modules).map(obj)) {
			const type = num(m.type, -1)
			if ((type !== IO_OUTPUTS && type !== IO_INPUTS) || bool(m.io_hidden)) continue
			const id = num(m.id, -1)
			const outputs = type === IO_OUTPUTS
			const given = arr(outputs ? m.outputs_name : m.inputs_name).map(str)
			const name = `${str(m.name)} ${outputs ? 'out' : 'in'}`
			result.push({
				key: `io_${id}`,
				kind: 'io',
				name,
				channels: channelNames(str(m.name), given.length, given).map((channel, index) => ({
					key: `level_io_${id}_${index + 1}`,
					name: `${channel} ${outputs ? 'out' : 'in'}`,
					source: { from: 'io', module: id, direction: outputs ? 'outs' : 'ins', index },
				})),
			})
		}
		return result
	}

	/** Preamps of the shown strips' inputs, where the input has one */
	preamps(): Preamp[] {
		const inputs = this.inputs()
		const modules = new Map(arr(this.tree._modules).map((m) => [num(obj(m).id, -1), obj(m)]))
		const result: Preamp[] = []
		for (const strip of this.strips()) {
			const input = inputs.get(strip.id)
			if (!input) continue
			const moduleId = num(input.module_id, -1)
			const channel = num(input.channel_id, -1)
			const ins = obj(obj(modules.get(moduleId)?.custom).ins)
			const ch = obj(arr(ins.channels)[channel])
			if (Object.keys(ch).length === 0) continue
			const offline = typeof ch.inputMode !== 'number'
			const mode = num(ch.inputMode)
			const gainField = GAIN_FIELDS[mode] ?? 'micGain'
			result.push({
				inputId: strip.id,
				name: strip.name,
				moduleId,
				channel,
				mode,
				offline,
				gainField,
				gain: num(ch[gainField]),
				phantom: bool(ch.m48V),
				pad: bool(ch.pad),
				lift: bool(ch.lift),
				phase: bool(ch.phase),
				cut: bool(ch.cut),
				lowCut: bool(ch.lowCut),
				lowCutFreq: num(ch.lowCut_freq, -1),
				lock: bool(ch.lock),
				capabilities: obj(obj(ins.capabilities).channel),
			})
		}
		return result
	}

	preamp(inputId: number): Preamp | undefined {
		return this.preamps().find((p) => p.inputId === inputId)
	}

	/** The mixer has the de-esser licence: the web UI shows the de-esser (and its snaps) only then */
	get deesserAuthorized(): boolean {
		return bool(this.mixer.deesser_authorized)
	}

	/** The categories a channel's effect section shows */
	snapCategories(): SnapCategory[] {
		return SNAP_CATEGORIES.filter((c) => c !== 'deesser' || this.deesserAuthorized)
	}

	/** Stored snaps (not empty slots) of the categories a channel offers, by category then slot */
	snaps(): Snap[] {
		const subsets = obj(obj(this.tree._oem_ui_process_engine).subsets)
		return this.snapCategories().flatMap((category) =>
			arr(subsets[category])
				.map(obj)
				.filter((s) => s.empty === false && Number.isInteger(s.id))
				.map((s) => ({ category, id: num(s.id), name: str(s.name), readOnly: bool(s.read_only) })),
		)
	}

	snap(category: SnapCategory, id: number): Snap | undefined {
		return this.snaps().find((s) => s.category === category && s.id === id)
	}

	/**
	 * Channels a snap can be recalled onto, in on-screen order: music and DAW
	 * input strips (which have EQ and DYN buttons for their own input), a
	 * linked pair shown as one strip once, by its first strip
	 */
	snapStrips(): Strip[] {
		return this.strips().filter((s) => SNAP_STRIP_TYPES.has(s.type) && (s.partnerId === null || s.isPairLeader))
	}

	/** The input has this processing block (`eq`, `dynamics`, `deesser`) */
	inputHas(inputId: number, category: SnapCategory): boolean {
		const block = this.inputs().get(inputId)?.[category]
		return typeof block === 'object' && block !== null && !Array.isArray(block)
	}

	/**
	 * The mixer's inputs as the web UI shows them: strips with a fader (music
	 * and DAW inputs, effect returns), in on-screen order, a linked pair shown
	 * as one strip once (by its first strip), with a short name and whether
	 * its input is connected (a pair: either side)
	 */
	shownInputs(): { id: number; name: string; connected: boolean }[] {
		const strips = this.strips()
		return strips
			.filter((s) => s.hasFader && (s.partnerId === null || s.isPairLeader))
			.map((s) => {
				const partner = s.partnerId === null ? undefined : strips.find((p) => p.id === s.partnerId)
				return {
					id: s.id,
					name: partner ? pairName(s.name, partner.name) : s.name,
					connected: s.connected || partner?.connected === true,
				}
			})
	}
}

const SIDE = /^(.*?)[\s_-]?[LR]$/i

/**
 * A short name for a linked pair from its two strips' names: the shared
 * name without its sides ("Mac-L" and "Mac-R": "Mac"), or the shared start
 * with both endings, keeping numbers whole ("LINE 1" and "LINE 2": "LINE
 * 1/2"; "AES 9" and "AES 10": "AES 9/10"). Otherwise both names.
 */
export function pairName(left: string, right: string): string {
	const l = SIDE.exec(left)
	const r = SIDE.exec(right)
	if (l && r && l[1] !== '' && l[1] === r[1] && left.slice(-1).toUpperCase() !== right.slice(-1).toUpperCase()) {
		return l[1]
	}
	let common = 0
	while (common < left.length && common < right.length && left[common] === right[common]) common++
	// Don't split a number: "AES67-10" and "AES67-11" share "AES67-1"
	while (
		common > 0 &&
		/\d/.test(left[common - 1]) &&
		(/\d/.test(left[common] ?? '') || /\d/.test(right[common] ?? ''))
	) {
		common--
	}
	const start = left.slice(0, common)
	if (start.trim() === '' || common === left.length || common === right.length) return `${left} + ${right}`
	return `${start}${left.slice(common)}/${right.slice(common)}`
}

/** Tenths of a dB as text: "-12.5", "+6.0", "-inf" */
export function formatGain(tenths: number): string {
	if (tenths <= GAIN_MIN) return '-inf'
	const db = (tenths / 10).toFixed(1)
	return tenths > 0 ? `+${db}` : db
}

/** A strip's name for lists: a linked pair shown as one strip gets both names */
export function stripLabel(strip: Strip, strips: Strip[]): string {
	if (strip.partnerId === null) return strip.name
	const partner = strips.find((s) => s.id === strip.partnerId)
	return partner ? `${strip.name} + ${partner.name}` : strip.name
}
