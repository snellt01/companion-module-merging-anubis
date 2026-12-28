// The fixed list of changes the module can make to the Anubis. Each is a
// message the Anubis's web UI sends, built the way it builds it (see
// the notes decoded from it), and only after checking that
// what it addresses exists in the current state and that the web UI would
// let the user do it. There is no general "set a value".

import {
	type AnubisModel,
	type Bus,
	BUS_TYPE_EFFECT,
	type ChannelProcessing,
	DYN_BAND_NAMES,
	DYN_BANDS,
	DYN_RANGES,
	DYN_UI_BANDS,
	type DynamicsState,
	type DynBand,
	type DynParam,
	EQ_BAND_GROUP,
	EQ_BANDS,
	EQ_MAX_BANDS,
	type EqBand,
	EQ_RANGES,
	EQ_TYPES,
	type EqParam,
	formatGain,
	KNOB_CURVES,
	KNOB_STEPS,
	knobPosition,
	knobValue,
	MAKEUP_MAX,
	MAKEUP_MIN,
	GAIN_MAX,
	GAIN_MIN,
	INPUT_MODES,
	MIXER_PATH,
	MODE_CAPABILITIES,
	type Preamp,
	type Send,
	SNAP_CATEGORIES,
	SNAP_CATEGORY_NAMES,
	SNAP_SLOTS,
	type SnapCategory,
	type Strip,
} from './model.js'
import type { Json, JsonObject } from './tree.js'

export class WriteRefused extends Error {}

export interface Write {
	/** What it does, for the log */
	description: string
	/** The control it changes: one write per control every 50 ms, latest wins */
	control: string
	path: string
	value: JsonObject
	/**
	 * What the state will show for it, where that isn't just the message
	 * itself (the Anubis reports some writes elsewhere)
	 */
	shows?: { path: string; value: JsonObject }[]
	/** For talkback: the cue bus, and whether this turns it on or off */
	talk?: { bus: number; on: boolean }
	/** Whether the Anubis's state shows the change */
	confirmed(model: AnubisModel): boolean
}

export type OnOff = 'toggle' | 'on' | 'off'

const STRIP_PATH = /^\$\._oem_ui_process_engine\.music\.mixer\.strips\[\?\(@\.id==\d+\)\]\[0\]$/
const SEND_PATH =
	/^\$\._oem_ui_process_engine\.music\.mixer\.strips\[\?\(@\.id==\d+\)\]\[0\]\.sends\[\?\(@\.id==\d+\)\]\[0\]$/
const BUS_PATH = /^\$\._oem_ui_process_engine\.music\.mixer\.busses\[\?\(@\.id==\d+\)\]\[0\]$/
const PREAMP_PATH = /^\$\._modules\[\?\(@\.id==\d+\)\]\[0\]\.custom\.ins\.channels\[\d+\]$/
const SETTINGS_PATH = `${MIXER_PATH}.settings`

export const PAN_MIN = -100
export const PAN_MAX = 100

type FieldCheck = (value: Json) => boolean
const isBool: FieldCheck = (v) => typeof v === 'boolean'
const isTrue: FieldCheck = (v) => v === true
const isIntIn =
	(min: number, max: number): FieldCheck =>
	(v) =>
		Number.isInteger(v) && (v as number) >= min && (v as number) <= max
const isLevel = isIntIn(GAIN_MIN, GAIN_MAX)
/** A number in range with at most one decimal (sent as a JSON number, never a string) */
const isTenthIn =
	(min: number, max: number): FieldCheck =>
	(v) =>
		typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max && Math.abs(v * 10 - Math.round(v * 10)) < 1e-9
/**
 * A band's ratio as the web UI's knob sends it: one decimal, in the band's
 * range. The knob sends nothing below the minimum, so the expander's
 * default 1:32 (0.03125, from snaps and reset) is never sent: 0.1 is its lowest.
 */
function isRatio(band: DynBand): FieldCheck {
	const r = DYN_RANGES[band].ratio!
	return isTenthIn(r.min, r.max)
}

const isNumberIn =
	(min: number, max: number): FieldCheck =>
	(v) =>
		typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const BAND_KEYS = 'Q,bypass,freq,gain,type'

/**
 * A whole EQ band list, as ADD / REMOVE BANDS sends it: 4 to 12 bands,
 * each exactly {gain, freq, Q, type, bypass}, every value a number (or
 * bool) in range. Kept bands carry the state's own values (floats such as
 * 24.997 Hz, Q 2.5), so these allow decimals; never a string.
 */
const isBandList: FieldCheck = (v) =>
	Array.isArray(v) &&
	v.length >= EQ_BANDS &&
	v.length <= EQ_MAX_BANDS &&
	v.every(
		(b) =>
			typeof b === 'object' &&
			b !== null &&
			!Array.isArray(b) &&
			Object.keys(b).sort().join() === BAND_KEYS &&
			isIntIn(0, EQ_TYPES.length - 1)(b.type) &&
			isBool(b.bypass) &&
			isNumberIn(EQ_RANGES.freq.min, EQ_RANGES.freq.max)(b.freq) &&
			isNumberIn(EQ_RANGES.gain.min, EQ_RANGES.gain.max)(b.gain) &&
			isNumberIn(0, EQ_RANGES.q.max)(b.Q),
	)

// Every path and field a write may carry, checked again just before it is
// sent: one field, of the right type and range.
const ALLOWED: { path: RegExp; fields: Record<string, FieldCheck> }[] = [
	{
		// Only C > M and M > C, written to a cue bus's first return strip: for
		// C > M the bus's id, or -1 for off
		path: STRIP_PATH,
		fields: { cue_to_monitoring: isIntIn(-1, 255), monitoring_to_cue: isBool },
	},
	{
		// Only identify (the unit's blink): never its name or other identity settings
		path: /^\$\.identity$/,
		fields: { identify: isBool },
	},
	{
		path: SEND_PATH,
		fields: {
			mute: isBool,
			link_mute: isBool,
			solo: isBool,
			link_solo: isBool,
			gain: isLevel,
			link_gain: isLevel,
			pan: isIntIn(PAN_MIN, PAN_MAX),
		},
	},
	{
		path: BUS_PATH,
		fields: {
			master_gain: isLevel,
			mute: isBool,
			dim: isBool,
			downmix: isBool,
			// The web UI only ever sends ref: true
			ref: isTrue,
			talking_to_cue: isBool,
			// A profile's id from room_correction.profiles, or -1 for none
			soundid_profile: isIntIn(-1, 0xffffffff),
		},
	},
	{
		// Only the talkback source: the other mixer settings are the web UI's settings page
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.settings$/,
		fields: { talk_input: isIntIn(0, 99999) },
	},
	{
		path: PREAMP_PATH,
		fields: {
			inputMode: isIntIn(0, 2),
			// A sanity bound: the builder keeps to the preamp's own range (0…660 here)
			micGain: isIntIn(-1000, 1000),
			lineGain: isIntIn(-1000, 1000),
			instrumentGain: isIntIn(-1000, 1000),
			m48V: isBool,
			pad: isBool,
			lift: isBool,
			phase: isBool,
			cut: isBool,
			lowCut: isBool,
			lowCut_freq: isIntIn(1, 20000),
			lock: isBool,
		},
	},
	{
		// A channel input's EQ section: on or off, stereo link
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.inputs\[\?\(@\.id==\d+\)\]\[0\]\.eq$/,
		fields: { enabled: isBool, linked: isBool },
	},
	{
		// One of its four EQ bands: in or out, type, frequency (whole Hz), gain (dB, to 0.1), Q (whole)
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.inputs\[\?\(@\.id==\d+\)\]\[0\]\.eq\.eq_bands\[[0-3]\]$/,
		fields: {
			bypass: isBool,
			type: isIntIn(0, EQ_TYPES.length - 1),
			freq: isIntIn(EQ_RANGES.freq.min, EQ_RANGES.freq.max),
			gain: isTenthIn(EQ_RANGES.gain.min, EQ_RANGES.gain.max),
			Q: isIntIn(EQ_RANGES.q.min, EQ_RANGES.q.max),
		},
	},
	{
		// A bus's EQ section: on or off, or its whole band list (ADD / REMOVE BANDS)
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.busses\[\?\(@\.id==\d+\)\]\[0\]\.eq$/,
		fields: { enabled: isBool, eq_bands: isBandList },
	},
	{
		// One of its bands (up to 12): as a channel's
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.busses\[\?\(@\.id==\d+\)\]\[0\]\.eq\.eq_bands\[(\d|1[01])\]$/,
		fields: {
			bypass: isBool,
			type: isIntIn(0, EQ_TYPES.length - 1),
			freq: isIntIn(EQ_RANGES.freq.min, EQ_RANGES.freq.max),
			gain: isTenthIn(EQ_RANGES.gain.min, EQ_RANGES.gain.max),
			Q: isIntIn(EQ_RANGES.q.min, EQ_RANGES.q.max),
		},
	},
	{
		// A channel input's dynamics section: on or off, stereo link, makeup gain, auto makeup, key input
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.inputs\[\?\(@\.id==\d+\)\]\[0\]\.dynamics$/,
		fields: {
			enabled: isBool,
			linked: isBool,
			gain: isIntIn(MAKEUP_MIN, MAKEUP_MAX),
			auto_gain: isBool,
			dynamics_sidechain: isIntIn(-1, 99999),
		},
	},
	{
		// A bus's dynamics section: on or off, makeup gain, auto makeup (a bus has no link or key input)
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.busses\[\?\(@\.id==\d+\)\]\[0\]\.dynamics$/,
		fields: {
			enabled: isBool,
			gain: isIntIn(MAKEUP_MIN, MAKEUP_MAX),
			auto_gain: isBool,
		},
	},
	// Each dynamics band the web UI has a button for (not the expander), of a
	// channel or a bus: in or out and what the web UI lets the user set on it
	...(['inputs', 'busses'] as const).flatMap((owner) =>
		DYN_UI_BANDS.map((b) => {
			const r = DYN_RANGES[b]
			const fields: Record<string, FieldCheck> = { bypass: isBool }
			if (r.threshold) fields.threshold = isIntIn(r.threshold.min, r.threshold.max)
			if (r.attack) fields.attack = isIntIn(r.attack.min, r.attack.max)
			if (r.release) fields.release = isIntIn(r.release.min, r.release.max)
			if (r.ratio) fields.ratio = isRatio(b)
			return {
				path: new RegExp(
					`^\\$\\._oem_ui_process_engine\\.music\\.mixer\\.${owner}\\[\\?\\(@\\.id==\\d+\\)\\]\\[0\\]\\.dynamics\\.dynamics_bands\\[${DYN_BANDS[b]}\\]$`,
				),
				fields,
			}
		}),
	),
]

export const RECALL_SNAP_PATH = '$.actions.recall_from_subset'
const SNAP_TARGET = /^\$\._oem_ui_process_engine\.music\.mixer\.inputs\[\?\(@\.id==\d+\)\]\[0\]\.(eq|dynamics|deesser)$/

/**
 * The one action the module may send: a snap recall onto a channel,
 * exactly `{category, id, path}` with the path's block matching the category
 */
function isAllowedRecall(value: JsonObject): boolean {
	const keys = Object.keys(value).sort()
	if (keys.join() !== 'category,id,path') return false
	const { category, id, path } = value
	if (typeof category !== 'string' || !(SNAP_CATEGORIES as readonly string[]).includes(category)) return false
	if (!isIntIn(0, SNAP_SLOTS - 1)(id)) return false
	return typeof path === 'string' && SNAP_TARGET.exec(path)?.[1] === category
}

/** True when a message is one of the fixed list's */
export function isAllowedWrite(data: { path: string; value: JsonObject }): boolean {
	if (data.path === RECALL_SNAP_PATH) return isAllowedRecall(data.value)
	const keys = Object.keys(data.value)
	if (keys.length !== 1) return false
	const field = keys[0]
	return ALLOWED.some(
		(a) => a.path.test(data.path) && Object.hasOwn(a.fields, field) && a.fields[field](data.value[field]),
	)
}

function id(value: number, what: string): number {
	if (!Number.isInteger(value) || value < 0) throw new WriteRefused(`${what} ${String(value)} isn't an id`)
	return value
}

function stripPath(strip: number): string {
	return `${MIXER_PATH}.strips[?(@.id==${strip})][0]`
}

function sendPath(strip: number, bus: number): string {
	return `${MIXER_PATH}.strips[?(@.id==${strip})][0].sends[?(@.id==${bus})][0]`
}

function busPath(bus: number): string {
	return `${MIXER_PATH}.busses[?(@.id==${bus})][0]`
}

/**
 * A strip's send to a bus, where the web UI draws that strip: it is shown on
 * that bus, isn't the hidden half of a linked pair, and isn't inside a group
 * collapsed there. `control` names the control, for the messages.
 */
function shownSend(
	model: AnubisModel,
	stripId: number,
	busId: number,
	control: string,
	hasControl: (strip: Strip) => boolean,
): { strip: Strip; bus: Bus; send: Send; where: string } {
	id(stripId, 'strip')
	id(busId, 'bus')
	const strip = model.strip(stripId)
	if (!strip) throw new WriteRefused(`There is no strip ${stripId} in the mixer`)
	const bus = model.bus(busId)
	const send = strip.sends.get(busId)
	if (!bus || !send) throw new WriteRefused(`There is no bus ${busId} for strip ${stripId} (${strip.name})`)
	const where = `${strip.name} on ${bus.name}`
	if (!hasControl(strip)) throw new WriteRefused(`${strip.name} has no ${control} (strip type ${strip.type})`)
	if (strip.collapsedLink && !strip.isPairLeader) {
		throw new WriteRefused(`Strip ${stripId} (${strip.name}) is the hidden half of a linked pair`)
	}
	if (!send.visible) throw new WriteRefused(`${where}: the strip isn't shown on that bus`)
	if (strip.groupId !== -1 && model.groupCollapsedOn(strip.groupId, busId) !== false) {
		throw new WriteRefused(`${where}: the strip is in a group collapsed on that bus`)
	}
	return { strip, bus, send, where }
}

type StripButton = 'mute' | 'solo'
const BUTTON_WORDS: Record<StripButton, [on: string, off: string]> = {
	mute: ['Mute', 'Unmute'],
	solo: ['Solo', 'Unsolo'],
}

/**
 * A strip's mute or solo button on one bus, as the web UI's button sends
 * it: the button must be on screen (see shownSend; talk and cue return
 * strips have none) and enabled (its input is connected). A linked pair
 * shown as one strip is written once, to its first strip, with
 * `link_<field>`. Returns null when the strip is already in that state.
 */
function stripButton(
	model: AnubisModel,
	stripId: number,
	busId: number,
	button: StripButton,
	set: OnOff,
): Write | null {
	const { strip, bus, send, where } = shownSend(model, stripId, busId, `${button} button`, (s) => s.hasMuteSolo)
	if (!strip.connected) throw new WriteRefused(`${where}: its input isn't connected, so the ${button} button is off`)

	const on = set === 'toggle' ? !send[button] : set === 'on'
	if (on === send[button]) return null
	const partner = strip.partnerId
	return {
		description: `${BUTTON_WORDS[button][on ? 0 : 1]} ${strip.name}${partner === null ? '' : ' (linked pair)'} on ${bus.name}`,
		control: `strip ${stripId} bus ${busId} ${button}`,
		path: sendPath(stripId, busId),
		value: { [partner === null ? button : `link_${button}`]: on },
		shows: [stripId, ...(partner === null ? [] : [partner])].map((s) => ({
			path: sendPath(s, busId),
			value: { [button]: on },
		})),
		confirmed: (m) =>
			m.strip(stripId)?.sends.get(busId)?.[button] === on &&
			(partner === null || m.strip(partner)?.sends.get(busId)?.[button] === on),
	}
}

/** Mute or unmute a strip on one bus, as the strip's mute button does */
export function stripMute(model: AnubisModel, stripId: number, busId: number, set: OnOff): Write | null {
	return stripButton(model, stripId, busId, 'mute', set)
}

/** Solo a strip on one bus, as the strip's solo button does */
export function stripSolo(model: AnubisModel, stripId: number, busId: number, set: OnOff): Write | null {
	return stripButton(model, stripId, busId, 'solo', set)
}

export type LevelChange = { to: number } | { by: number }

/**
 * A level in dB as the web UI's gain entry turns it into the value it
 * sends: tenths of a dB, truncated, kept within −144.5 (−∞) … +6 dB.
 */
export function levelFromDb(db: number): number {
	return clampLevel(levelStep(db))
}

/** dB to whole tenths, truncated */
function levelStep(db: number): number {
	if (!Number.isFinite(db)) throw new WriteRefused(`${String(db)} isn't a level`)
	return Math.trunc(db * 10) || 0 // no -0
}

function clampLevel(tenths: number): number {
	return Math.min(GAIN_MAX, Math.max(GAIN_MIN, tenths))
}

/**
 * Move a strip's fader on one bus, to a level or by a step (in dB), as the
 * web UI's fader does. Strips without a fader (talk, monitor and cue
 * returns) are refused; a linked pair shown as one strip is written once,
 * to its first strip, with `link_gain`. Returns null when the fader is
 * already there.
 */
export function stripFader(model: AnubisModel, stripId: number, busId: number, change: LevelChange): Write | null {
	const { strip, bus, send } = shownSend(model, stripId, busId, 'fader', (s) => s.hasFader)
	const current = send.faderGain
	// A step from −∞ starts at the bottom of the range, as the fader does.
	const gain = 'to' in change ? levelFromDb(change.to) : clampLevel(current + levelStep(change.by))
	if (gain === current) return null
	const pair = strip.partnerId !== null
	return {
		description: `${strip.name}${pair ? ' (linked pair)' : ''} on ${bus.name} to ${formatGain(gain)} dB`,
		control: `strip ${stripId} bus ${busId} gain`,
		path: sendPath(stripId, busId),
		value: { [pair ? 'link_gain' : 'gain']: gain },
		confirmed: (m) => m.strip(stripId)?.sends.get(busId)?.faderGain === gain,
	}
}

export type PanChange = { to: number } | { by: number }

/**
 * Pan a strip on one bus, to a position or by a step, as the web UI's pan
 * control does: whole numbers from −100 (left) to 100 (right). The web UI
 * has no pan for a linked pair shown as one strip, disables pan on a bus
 * whose pan is linked to the mix (all but the monitor buses and a cue bus
 * following the mix), and while the strip's input isn't connected. The
 * Anubis applies a pan to every bus whose pan is linked.
 */
export function stripPan(model: AnubisModel, stripId: number, busId: number, change: PanChange): Write | null {
	const { strip, bus, send, where } = shownSend(model, stripId, busId, 'pan', () => true)
	if (strip.collapsedLink) throw new WriteRefused(`${strip.name} is a linked pair, which has no pan`)
	if (!bus.panEditable) throw new WriteRefused(`${where}: pan on ${bus.name} is linked to the mix`)
	if (!strip.connected) throw new WriteRefused(`${where}: its input isn't connected, so pan is off`)
	const requested = 'to' in change ? change.to : send.pan + change.by
	if (!Number.isFinite(requested)) throw new WriteRefused(`${String(requested)} isn't a pan position`)
	const pan = Math.min(PAN_MAX, Math.max(PAN_MIN, Math.trunc(requested) || 0))
	if (pan === send.pan) return null
	return {
		description: `Pan ${strip.name} on ${bus.name} to ${pan}`,
		control: `strip ${stripId} bus ${busId} pan`,
		path: sendPath(stripId, busId),
		value: { pan },
		confirmed: (m) => m.strip(stripId)?.sends.get(busId)?.pan === pan,
	}
}

function existingBus(model: AnubisModel, busId: number): Bus {
	id(busId, 'bus')
	const bus = model.bus(busId)
	if (!bus) throw new WriteRefused(`There is no bus ${busId} in the mixer`)
	return bus
}

/** Move a bus's master fader, to a level or by a step (in dB), as the web UI's master fader does */
export function busMaster(model: AnubisModel, busId: number, change: LevelChange): Write | null {
	const bus = existingBus(model, busId)
	const gain = 'to' in change ? levelFromDb(change.to) : clampLevel(bus.masterGain + levelStep(change.by))
	if (gain === bus.masterGain) return null
	return {
		description: `${bus.name} master to ${formatGain(gain)} dB`,
		control: `bus ${busId} master_gain`,
		path: busPath(busId),
		value: { master_gain: gain },
		confirmed: (m) => m.bus(busId)?.masterGain === gain,
	}
}

type BusButton = 'mute' | 'dim' | 'mono'
const BUS_FIELDS: Record<BusButton, string> = { mute: 'mute', dim: 'dim', mono: 'downmix' }
const BUS_WORDS: Record<BusButton, [on: string, off: string]> = {
	mute: ['Mute', 'Unmute'],
	dim: ['Dim', 'Undim'],
	mono: ['Mono', 'Stereo'],
}

/**
 * A bus's mute, dim or mono button, as the web UI sends it. Mute is on every
 * bus (the master level menu); Dim and Mono only on the monitor buses and a
 * cue bus following the mix. Returns null when the bus is already in that
 * state.
 */
export function busButton(model: AnubisModel, busId: number, button: BusButton, set: OnOff): Write | null {
	const bus = existingBus(model, busId)
	if (button !== 'mute' && !bus.monitors) throw new WriteRefused(`${bus.name} has no ${button} button`)
	const on = set === 'toggle' ? !bus[button] : set === 'on'
	if (on === bus[button]) return null
	return {
		description: `${BUS_WORDS[button][on ? 0 : 1]} ${bus.name}`,
		control: `bus ${busId} ${button}`,
		path: busPath(busId),
		value: { [BUS_FIELDS[button]]: on },
		confirmed: (m) => m.bus(busId)?.[button] === on,
	}
}

/**
 * Put a bus's master at the reference level (the mixer's `ref_level`), as
 * double-clicking its master fader (or REF in its level menu) does. Sends
 * `ref: true` every time, as the web UI does; the Anubis then moves the
 * master and resets `ref` by itself.
 */
export function busRef(model: AnubisModel, busId: number): Write {
	const bus = existingBus(model, busId)
	const level = model.refLevel
	if (level === null) throw new WriteRefused("The mixer's reference level isn't in the state")
	return {
		description: `${bus.name} master to the reference level (${formatGain(level)} dB)`,
		control: `bus ${busId} ref`,
		path: busPath(busId),
		value: { ref: true },
		shows: [{ path: busPath(busId), value: { master_gain: level } }],
		confirmed: (m) => m.bus(busId)?.masterGain === m.refLevel,
	}
}

/** EQs a bus's SoundID takes from the mixer's DSP */
export const SOUNDID_EQS = 10

/**
 * A bus's SoundID Reference profile, as SOUNDID REFERENCE in a monitor or
 * cue bus's menu sets it: on with a profile, off (none), or toggle (off if
 * the bus already uses that profile, as choosing it again in the list
 * does). Turning SoundID on where it's off needs 10 free EQs, as the web
 * UI checks. Returns null when the bus is already in that state.
 */
export function busSoundId(model: AnubisModel, busId: number, profileId: number, set: OnOff): Write | null {
	const bus = existingBus(model, busId)
	if (!bus.hasSoundId) throw new WriteRefused(`${bus.name} has no SoundID (only monitor and cue buses)`)
	const profiles = model.soundIdProfiles
	if (!profiles || profiles.length === 0) throw new WriteRefused('There are no SoundID profiles on the Anubis')
	const profile = profiles.find((p) => p.id === profileId)
	if (set !== 'off' && !profile) throw new WriteRefused(`There is no SoundID profile ${profileId} on the Anubis`)
	const target = set === 'off' || (set === 'toggle' && bus.soundId === profileId) ? -1 : profileId
	if (target === bus.soundId) return null
	if (bus.soundId === -1) {
		const free = model.freeEqs
		if (free === null) throw new WriteRefused("The mixer's EQ resources aren't in the state")
		if (free < SOUNDID_EQS) {
			const short = SOUNDID_EQS - free
			throw new WriteRefused(
				`Not enough EQ resources for SoundID on ${bus.name}: turn off ${short} strip EQs or ${Math.round(short / 2)} bus EQs`,
			)
		}
	}
	return {
		description: target === -1 ? `SoundID off on ${bus.name}` : `SoundID on ${bus.name}: ${profile?.name ?? profileId}`,
		control: `bus ${busId} soundid`,
		path: busPath(busId),
		value: { soundid_profile: target },
		confirmed: (m) => m.bus(busId)?.soundId === target,
	}
}

/**
 * Talkback to a cue bus, as the bus's TALK button (or TALK on its cue
 * return strip) sends it: only on cue buses with their own mix (cue mode
 * 0). On and off are sent even when the bus already shows that state, so
 * a talk button released before the Anubis has reported the press still
 * stops talking.
 */
export function talkToCue(model: AnubisModel, busId: number, set: OnOff): Write {
	const bus = existingBus(model, busId)
	if (!bus.hasTalk) throw new WriteRefused(`${bus.name} has no TALK button (only cue buses with their own mix)`)
	const on = set === 'toggle' ? !bus.talking : set === 'on'
	return {
		description: `${on ? 'Talk to' : 'Stop talking to'} ${bus.name}`,
		control: `bus ${busId} talk`,
		path: busPath(busId),
		value: { talking_to_cue: on },
		talk: { bus: busId, on },
		confirmed: (m) => m.bus(busId)?.talking === on,
	}
}

/**
 * TALK ALL, as the web UI sends it: one write to every cue bus with its own
 * mix, all on, or (when talkback to any cue bus is on) all off. On and off
 * set them all whatever the current state.
 */
export function talkToAll(model: AnubisModel, set: OnOff): Write[] {
	const cues = model.busses().filter((b) => b.type === 2)
	const targets = cues.filter((b) => b.hasTalk)
	if (targets.length === 0) throw new WriteRefused('No cue bus has a TALK button')
	const on = set === 'toggle' ? !cues.some((b) => b.talking) : set === 'on'
	return targets.map((b) => talkToCue(model, b.id, on ? 'on' : 'off'))
}

/**
 * C > M: listen to a cue bus on the monitors, as its C > M button (on the
 * cue bus's page, or on its return strip) sends it. Only on cue buses with
 * their own mix, and not while the settings page has cue monitoring turned
 * off. One cue bus at a time, held in MIXER's `cue_to_monitoring`; the web
 * UI writes it to the cue bus's first return strip (id 2 × the bus id), the
 * bus's id for on and -1 for off. Returns null when the bus is already in
 * that state (off when another cue bus is on the monitors).
 */
export function cueToMonitors(model: AnubisModel, busId: number, set: OnOff): Write | null {
	const bus = existingBus(model, busId)
	if (!bus.hasCueToMonitors) {
		throw new WriteRefused(`${bus.name} has no C > M button (only cue buses with their own mix)`)
	}
	checkCueMonitoring(model)
	const stripId = model.cueReturnStrip(busId)
	if (stripId === undefined) throw new WriteRefused(`${bus.name}'s return strip isn't in the mixer`)
	const current = model.cueOnMonitors
	if (current === null) throw new WriteRefused("The cue on the monitors isn't in MIXER's state")
	const on = set === 'toggle' ? current !== busId : set === 'on'
	if (on === (current === busId)) return null
	const target = on ? busId : -1
	return {
		description: `${bus.name} ${on ? 'on' : 'off'} the monitors (C > M)`,
		control: 'cue to monitors',
		path: stripPath(stripId),
		value: { cue_to_monitoring: target },
		shows: [{ path: busPath(0), value: { cue_to_monitoring: target } }],
		confirmed: (m) => m.cueOnMonitors === target,
	}
}

/** A cue bus that has M > C, with its first return strip; refused as the web UI refuses it */
function monitorsToCueBus(model: AnubisModel, busId: number): { bus: Bus; stripId: number } {
	const bus = existingBus(model, busId)
	if (!bus.hasCueToMonitors)
		throw new WriteRefused(`${bus.name} has no M > C button (only cue buses with their own mix)`)
	checkCueMonitoring(model)
	const stripId = model.cueReturnStrip(busId)
	if (stripId === undefined) throw new WriteRefused(`${bus.name}'s return strip isn't in the mixer`)
	return { bus, stripId }
}

function checkCueMonitoring(model: AnubisModel): void {
	const disabled = model.cueMonitoringDisabled
	if (disabled === null) throw new WriteRefused("Cue monitoring isn't in the mixer settings")
	if (disabled) throw new WriteRefused('Cue monitoring is turned off in the mixer settings')
}

function monitorsToCueWrite(bus: Bus, stripId: number, on: boolean): Write {
	return {
		description: `M > C ${on ? 'on' : 'off'} for ${bus.name}`,
		control: `bus ${bus.id} monitors to cue`,
		path: stripPath(stripId),
		value: { monitoring_to_cue: on },
		shows: [{ path: busPath(bus.id), value: { monitoring_to_cue: on } }],
		confirmed: (m) => m.bus(bus.id)?.monitorsToCue === on,
	}
}

/**
 * M > C: send the monitor mix to a cue bus, as the M > C button on its
 * return strip sends it: to the cue bus's first return strip (id 2 × the
 * bus id), which also takes that cue bus off the monitors if C > M had put
 * it there. Only on cue buses with their own mix, and not while the
 * settings page has cue monitoring turned off. Returns null when the bus is
 * already in that state.
 */
export function monitorsToCue(model: AnubisModel, busId: number, set: OnOff): Write | null {
	const { bus, stripId } = monitorsToCueBus(model, busId)
	const on = set === 'toggle' ? !bus.monitorsToCue : set === 'on'
	if (on === bus.monitorsToCue) return null
	return monitorsToCueWrite(bus, stripId, on)
}

/**
 * M > C ALL, as the web UI sends it: one write to every cue bus with its
 * own mix, all on, or (when any cue bus has M > C on) all off ("M > C
 * CLEAR"). On and off set them all whatever the current state. A cue bus
 * whose return strip isn't in the mixer is left out.
 */
export function monitorsToCueAll(model: AnubisModel, set: OnOff): Write[] {
	checkCueMonitoring(model)
	const cues = model.busses().filter((b) => b.type === 2)
	const targets = cues.flatMap((b) => {
		const stripId = b.hasCueToMonitors ? model.cueReturnStrip(b.id) : undefined
		return stripId === undefined ? [] : [{ bus: b, stripId }]
	})
	if (targets.length === 0) throw new WriteRefused('No cue bus has an M > C button')
	const on = set === 'toggle' ? !cues.some((b) => b.monitorsToCue) : set === 'on'
	return targets.map(({ bus, stripId }) => monitorsToCueWrite(bus, stripId, on))
}

/**
 * Identify: makes the Anubis show itself (as the Advanced UI's "Identify
 * me" toggle does), or stops it. Returns null when it's already in that state.
 */
export function identify(model: AnubisModel, set: OnOff): Write | null {
	const on = set === 'toggle' ? !model.identify : set === 'on'
	if (on === model.identify) return null
	return {
		description: `Identify ${on ? 'on' : 'off'}`,
		control: 'identify',
		path: '$.identity',
		value: { identify: on },
		confirmed: (m) => m.identify === on,
	}
}

/**
 * The talkback's source, as TALK INPUT in a strip's menu sets it: offered
 * on music input and talk mic strips shown on a monitor bus (MIXER or
 * MIXER-ALT). The web UI's item toggles (choosing the current source again
 * goes back to the built-in talk mic, 998); this only sets, and returns
 * null when the strip is already the source.
 */
export function talkInput(model: AnubisModel, stripId: number): Write | null {
	id(stripId, 'strip')
	const strip = model.strip(stripId)
	if (!strip) throw new WriteRefused(`There is no strip ${stripId} in the mixer`)
	if (!strip.canTalk) throw new WriteRefused(`${strip.name} can't be the talk input (strip type ${strip.type})`)
	const shownOnMonitor = model
		.busses()
		.filter((b) => b.type === 1)
		.some((b) => {
			try {
				shownSend(model, stripId, b.id, 'TALK INPUT', (s) => s.canTalk)
				return true
			} catch (e) {
				if (e instanceof WriteRefused) return false
				throw e
			}
		})
	if (!shownOnMonitor) throw new WriteRefused(`${strip.name} isn't shown on a monitor bus, where TALK INPUT is offered`)
	const current = model.talkInput
	if (current === null) throw new WriteRefused("The talkback source isn't in the mixer settings")
	if (current === stripId) return null
	return {
		description: `Talkback source to ${strip.name}`,
		control: 'talk input',
		path: SETTINGS_PATH,
		value: { talk_input: stripId },
		confirmed: (m) => m.talkInput === stripId,
	}
}

function preampPath(p: Preamp): string {
	return `$._modules[?(@.id==${p.moduleId})][0].custom.ins.channels[${p.channel}]`
}

/** The preamp lists the control in its capabilities and doesn't mark it read-only */
function hasCapability(p: Preamp, capability: string): boolean {
	return p.capabilities[capability] === true && p.capabilities[`${capability}_ro`] !== true
}

/**
 * A preamp the web UI lets you change: it is reporting (not "Off Line")
 * and, for anything but its lock, isn't locked.
 */
function usablePreamp(model: AnubisModel, inputId: number, lockItself = false): Preamp {
	id(inputId, 'preamp')
	const p = model.preamp(inputId)
	if (!p) throw new WriteRefused(`There is no preamp on strip ${inputId}`)
	if (p.offline) throw new WriteRefused(`${p.name}'s preamp is off line`)
	if (p.lock && !lockItself) throw new WriteRefused(`${p.name}'s preamp is locked`)
	return p
}

function preampWrite(
	p: Preamp,
	field: string,
	value: Json,
	description: string,
	confirmed: (p: Preamp) => boolean,
): Write {
	return {
		description: `${p.name} preamp: ${description}`,
		control: `preamp ${p.inputId} ${field}`,
		path: preampPath(p),
		value: { [field]: value },
		confirmed: (m) => {
			const now = m.preamp(p.inputId)
			return now !== undefined && confirmed(now)
		},
	}
}

/** Set a preamp's input type (0 Mic, 1 Line, 2 Instrument), where the preamp has it */
export function preampMode(model: AnubisModel, inputId: number, mode: number): Write | null {
	const p = usablePreamp(model, inputId)
	if (p.capabilities.inputMode_ro === true) throw new WriteRefused(`${p.name}'s input type can't be changed`)
	const capability = MODE_CAPABILITIES[mode]
	if (!Number.isInteger(mode) || !capability || p.capabilities[capability] !== true) {
		throw new WriteRefused(`${p.name}'s preamp has no ${INPUT_MODES[mode] ?? `mode ${mode}`} input`)
	}
	if (mode === p.mode) return null
	return preampWrite(p, 'inputMode', mode, `input ${INPUT_MODES[mode]}`, (now) => now.mode === mode)
}

/**
 * Gain in dB for the gain entry: as the web UI's entry rounds it, to the
 * nearest 0.5 dB, then tenths.
 */
function preampGainFromDb(db: number): number {
	if (!Number.isFinite(db)) throw new WriteRefused(`${String(db)} isn't a gain`)
	let rounded = db
	if (db % 0.5 !== 0) {
		const fraction = db - Math.trunc(db)
		rounded = Math.trunc(db) + (fraction < 0.25 ? 0 : fraction < 0.75 ? 0.5 : 1)
	}
	return Math.round(rounded * 10) || 0
}

/**
 * Set or step a preamp's gain for its current input type, within the range
 * the preamp reports for it (`<mode>Gain_info`). A level is rounded to 0.5
 * dB as the web UI's gain entry does; a step moves by whole tenths.
 */
export function preampGain(model: AnubisModel, inputId: number, change: LevelChange): Write | null {
	const p = usablePreamp(model, inputId)
	const field = p.gainField
	const info = p.capabilities[`${field}_info`]
	const range = typeof info === 'object' && info !== null && !Array.isArray(info) ? info : {}
	if (!hasCapability(p, field) || typeof range.min !== 'number' || typeof range.max !== 'number') {
		throw new WriteRefused(`${p.name}'s preamp has no ${INPUT_MODES[p.mode]} gain to change`)
	}
	const wanted = 'to' in change ? preampGainFromDb(change.to) : p.gain + levelStep(change.by)
	const gain = Math.min(range.max, Math.max(range.min, wanted))
	if (gain === p.gain) return null
	return preampWrite(p, field, gain, `${INPUT_MODES[p.mode]} gain ${(gain / 10).toFixed(1)} dB`, (now) => {
		return now.gainField === field && now.gain === gain
	})
}

export type PreampSwitch = 'phantom' | 'phase' | 'cut' | 'lock'
const SWITCHES: Record<PreampSwitch, { field: string; capability: string; name: string }> = {
	phantom: { field: 'm48V', capability: '48V', name: '48 V' },
	phase: { field: 'phase', capability: 'phase', name: 'phase invert' },
	cut: { field: 'cut', capability: 'cut', name: 'cut' },
	lock: { field: 'lock', capability: 'lock', name: 'lock' },
}

/**
 * A preamp's 48 V, phase, cut or lock button. 48 V only on a preamp that
 * has it, set to Mic; nothing but the lock while it is locked.
 */
export function preampSwitch(model: AnubisModel, inputId: number, which: PreampSwitch, set: OnOff): Write | null {
	const p = usablePreamp(model, inputId, which === 'lock')
	const { field, capability, name } = SWITCHES[which]
	if (!hasCapability(p, capability)) throw new WriteRefused(`${p.name}'s preamp has no ${name}`)
	if (which === 'phantom' && p.mode !== 0) throw new WriteRefused(`${p.name}'s preamp isn't on Mic, so 48 V is off`)
	const on = set === 'toggle' ? !p[which] : set === 'on'
	if (on === p[which]) return null
	return preampWrite(p, field, on, `${name} ${on ? 'on' : 'off'}`, (now) => now[which] === on)
}

export type PadMode = 'lift' | 'off' | 'pad'

/**
 * The preamp's pad/boost selector, sent as the web UI sends it: two writes,
 * `lift` (shown as Boost) then `pad`. Only on a preamp with both, set to Mic.
 */
export function preampPad(model: AnubisModel, inputId: number, mode: PadMode): Write[] | null {
	const p = usablePreamp(model, inputId)
	if (!hasCapability(p, 'lift') || !hasCapability(p, 'pad'))
		throw new WriteRefused(`${p.name}'s preamp has no pad and boost`)
	if (p.mode !== 0) throw new WriteRefused(`${p.name}'s preamp isn't on Mic, so pad and boost are off`)
	const lift = mode === 'lift'
	const pad = mode === 'pad'
	if (p.lift === lift && p.pad === pad) return null
	return [
		preampWrite(p, 'lift', lift, `boost ${lift ? 'on' : 'off'}`, (now) => now.lift === lift),
		preampWrite(p, 'pad', pad, `pad ${pad ? 'on' : 'off'}`, (now) => now.pad === pad),
	]
}

/**
 * The preamp's low cut. Turning it on sends `lowCut: true`, then the
 * frequency (the current one if the preamp offers it, else its first), as
 * the web UI does.
 */
export function preampLowCut(model: AnubisModel, inputId: number, set: OnOff): Write[] | null {
	const p = usablePreamp(model, inputId)
	if (!hasCapability(p, 'lowCut')) throw new WriteRefused(`${p.name}'s preamp has no low cut`)
	const on = set === 'toggle' ? !p.lowCut : set === 'on'
	if (on === p.lowCut) return null
	const off = preampWrite(p, 'lowCut', false, 'low cut off', (now) => !now.lowCut)
	if (!on) return [off]
	const offered = p.capabilities.lowCut_info
	const freqs = Array.isArray(offered)
		? offered.filter((f): f is number => Number.isInteger(f) && (f as number) > 0)
		: []
	if (freqs.length === 0) throw new WriteRefused(`${p.name}'s preamp offers no low cut frequency`)
	const freq = freqs.includes(p.lowCutFreq) ? p.lowCutFreq : freqs[0]
	return [
		preampWrite(p, 'lowCut', true, 'low cut on', (now) => now.lowCut),
		preampWrite(p, 'lowCut_freq', freq, `low cut at ${freq} Hz`, (now) => now.lowCutFreq === freq),
	]
}

/**
 * Recall a snap (subset) onto a channel, as choosing it in the snap list of
 * a channel's EQ, dynamics or de-esser section does: one
 * `recall_from_subset` naming the channel's input block. Only music and DAW
 * input strips, a linked pair by its first strip (the Anubis applies it to
 * both sides); only a stored snap, of a category the channel's section
 * shows (the de-esser needs its licence). The recall also sets the block's
 * on/off as the snap holds it. The Anubis keeps no record of which snap a
 * channel last had, so nothing in its state confirms the recall: its
 * acknowledgement is the check.
 */
export function recallSnap(model: AnubisModel, stripId: number, category: SnapCategory, snapId: number): Write {
	id(stripId, 'strip')
	id(snapId, 'snap')
	if (!(SNAP_CATEGORIES as readonly string[]).includes(category)) {
		throw new WriteRefused(`${String(category)} isn't a snap type for a channel`)
	}
	const kind = SNAP_CATEGORY_NAMES[category]
	if (!model.snapCategories().includes(category)) {
		throw new WriteRefused(`${kind} snaps aren't offered on this Anubis (no ${kind.toLowerCase()} licence)`)
	}
	const strip = model.strip(stripId)
	if (!strip) throw new WriteRefused(`There is no strip ${stripId} in the mixer`)
	if (!model.snapStrips().some((s) => s.id === stripId)) {
		throw new WriteRefused(
			strip.collapsedLink && !strip.isPairLeader
				? `Strip ${stripId} (${strip.name}) is the hidden half of a linked pair`
				: `${strip.name} has no snaps (only music and DAW inputs; strip type ${strip.type})`,
		)
	}
	if (!model.inputHas(stripId, category)) throw new WriteRefused(`${strip.name} has no ${kind} in the state`)
	const snap = model.snap(category, snapId)
	if (!snap) throw new WriteRefused(`${kind} snap ${snapId} is empty or isn't on the Anubis`)
	return {
		description: `Recall ${kind} snap ${snap.name || snapId} onto ${strip.name}${strip.partnerId === null ? '' : ' (linked pair)'}`,
		control: `strip ${stripId} ${category} snap`,
		path: RECALL_SNAP_PATH,
		value: { category, id: snapId, path: `${MIXER_PATH}.inputs[?(@.id==${stripId})][0].${category}` },
		confirmed: () => true,
	}
}

/**
 * A channel whose effect section the web UI shows: a music or DAW input
 * strip, a linked pair by its first strip (the Anubis mirrors EQ and
 * dynamics changes to the other side), with EQ and dynamics in the state
 */
function processingChannel(model: AnubisModel, stripId: number) {
	id(stripId, 'strip')
	const strip = model.strip(stripId)
	if (!strip) throw new WriteRefused(`There is no strip ${stripId} in the mixer`)
	if (!model.snapStrips().some((s) => s.id === stripId)) {
		throw new WriteRefused(
			strip.collapsedLink && !strip.isPairLeader
				? `Strip ${stripId} (${strip.name}) is the hidden half of a linked pair`
				: `${strip.name} has no EQ or dynamics (only music and DAW inputs; strip type ${strip.type})`,
		)
	}
	const processing = model.processing(stripId)
	if (!processing) throw new WriteRefused(`${strip.name} has no EQ or dynamics in the state`)
	const pair = strip.partnerId !== null
	return { strip, processing, pair, label: `${strip.name}${pair ? ' (linked pair)' : ''}` }
}

function inputPath(stripId: number): string {
	return `${MIXER_PATH}.inputs[?(@.id==${stripId})][0]`
}

export type ChannelSection = 'eq' | 'dynamics'
const SECTION_NAMES: Record<ChannelSection, string> = { eq: 'EQ', dynamics: 'dynamics' }

/**
 * A channel's EQ or dynamics on or off, as the section's on button does.
 * Turning one on takes a block of the mixer's DSP for each side: refused
 * when the Anubis reports too few left.
 */
export function channelSection(model: AnubisModel, stripId: number, section: ChannelSection, set: OnOff): Write | null {
	if (section !== 'eq' && section !== 'dynamics') throw new WriteRefused(`${String(section)} isn't EQ or dynamics`)
	const { processing, pair, label } = processingChannel(model, stripId)
	const current = processing[section]
	const on = set === 'toggle' ? !current : set === 'on'
	if (on === current) return null
	const free = section === 'eq' ? model.freeEqs : model.freeDynamics
	if (on && free !== null && free < (pair ? 2 : 1)) {
		throw new WriteRefused(`${label}: the mixer has no ${SECTION_NAMES[section]} left to turn on (${free} free)`)
	}
	if (on && section === 'dynamics') postFxMasterGainFree(model, label)
	return {
		description: `${label} ${SECTION_NAMES[section]} ${on ? 'on' : 'off'}`,
		control: `strip ${stripId} ${section} enabled`,
		path: `${inputPath(stripId)}.${section}`,
		value: { enabled: on },
		confirmed: (m) => m.processing(stripId)?.[section] === on,
	}
}

/** The web UI turns no dynamics on (channel or bus) without a post-FX master gain left */
function postFxMasterGainFree(model: AnubisModel, label: string): void {
	const free = model.freePostFxMasterGains
	if (free !== null && free < 1)
		throw new WriteRefused(`${label}: the mixer has no post-FX master gain left to turn dynamics on`)
}

/**
 * A band the web UI has a button for: the gate, compressor or limiter. It
 * has no expander control, so the expander is refused.
 */
function dynBand(band: DynBand): DynBand {
	if (!Object.hasOwn(DYN_BANDS, band)) throw new WriteRefused(`${String(band)} isn't a dynamics band`)
	if (!DYN_UI_BANDS.includes(band))
		throw new WriteRefused(`The web UI has no ${DYN_BAND_NAMES[band].toLowerCase()} control: not changed`)
	return band
}

function onOff(current: boolean, set: OnOff): boolean {
	return set === 'toggle' ? !current : set === 'on'
}

/** A dynamics section as its effect section shows it: a channel's or a bus's */
interface DynSection {
	label: string
	state: DynamicsState
	/** Its `.dynamics` node */
	path: string
	/** For `control`: "strip 1002" or "bus 4" */
	control: string
	/** The section in another state, to confirm a write */
	stateIn: (m: AnubisModel) => DynamicsState | null
}

function channelDyn(model: AnubisModel, stripId: number): DynSection {
	const { label } = processingChannel(model, stripId)
	const state = model.channelDynamics(stripId)
	if (!state) throw new WriteRefused(`${label} has no dynamics in the state`)
	return {
		label,
		state,
		path: `${inputPath(stripId)}.dynamics`,
		control: `strip ${stripId}`,
		stateIn: (m) => m.channelDynamics(stripId),
	}
}

function busDyn(model: AnubisModel, busId: number): DynSection {
	const bus = existingBus(model, busId)
	const state = model.busDynamics(busId)
	if (!state)
		throw new WriteRefused(
			bus.type === BUS_TYPE_EFFECT
				? `${bus.name} is an effect return: the web UI has no dynamics for it`
				: `${bus.name} has no dynamics in the state`,
		)
	return {
		label: bus.name,
		state,
		path: `${busPath(busId)}.dynamics`,
		control: `bus ${busId}`,
		stateIn: (m) => m.busDynamics(busId),
	}
}

/** The web UI changes the dynamics' settings (makeup, key, bands) only while they are on */
function dynSectionOn(section: DynSection, what: string): void {
	if (!section.state.on) throw new WriteRefused(`${section.label}: turn the dynamics on to change ${what}`)
}

const dynBandPathOf = (section: DynSection, b: DynBand) => `${section.path}.dynamics_bands[${DYN_BANDS[b]}]`

function dynSectionBandOn(section: DynSection, band: DynBand, set: OnOff): Write | null {
	const b = dynBand(band)
	dynSectionOn(section, `the ${DYN_BAND_NAMES[b].toLowerCase()} in or out`)
	const current = section.state[b].on
	const on = onOff(current, set)
	if (on === current) return null
	return {
		description: `${section.label} ${DYN_BAND_NAMES[b].toLowerCase()} ${on ? 'in' : 'out'}`,
		control: `${section.control} dynamics band ${b} bypass`,
		path: dynBandPathOf(section, b),
		value: { bypass: !on },
		confirmed: (m) => section.stateIn(m)?.[b].on === on,
	}
}

/**
 * A channel's gate, compressor or limiter in or out, as the band's button
 * in the dynamics section does (it writes the band's `bypass`). Only while
 * the channel's dynamics are on, as in the web UI.
 */
export function dynamicsBandOn(model: AnubisModel, stripId: number, band: DynBand, set: OnOff): Write | null {
	return dynSectionBandOn(channelDyn(model, stripId), band, set)
}

/**
 * A change to a band, EQ or makeup setting: `to` a value, or `by` an
 * amount. For the settings the web UI turns with a log-scale knob
 * (frequency, Q, ratio, attack, release) the amount is in knob steps,
 * 1/KNOB_STEPS of the knob's travel each; for thresholds and gains, dB.
 */
export type ParamChange = { to: number } | { by: number }

/**
 * Move a value along a log-scale knob by whole steps, rounding as the knob
 * does; at least one rounded unit, so a step never gets stuck where the
 * scale is dense
 */
function knobStep(
	range: { min: number; max: number },
	curve: number,
	current: number,
	steps: number,
	round: (v: number) => number,
): number {
	finite(steps, 'number of steps')
	if (steps === 0) return current
	const from = knobPosition(range.min, range.max, current, curve)
	const dir = Math.sign(steps)
	for (let k = Math.abs(steps); k <= KNOB_STEPS; k++) {
		const v = round(knobValue(range.min, range.max, from + (dir * k) / KNOB_STEPS, curve))
		// never against the step's direction: a value stored outside the knob's
		// range (the DYNAMICS bus holds a 2 µs attack) only moves into it going that way
		if ((v - current) * dir < 0) return current
		if (!same(v, current)) return v
	}
	return current
}

function finite(n: number, what: string): number {
	if (!Number.isFinite(n)) throw new WriteRefused(`${String(n)} isn't a ${what}`)
	return n
}
const clamp = (n: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, n))
/**
 * The same setting: the Anubis keeps ratios (and EQ values) as 32-bit
 * floats, so a ratio of 4.2 reads back as 4.1999998 after a fresh read
 * (its push echoes 4.2)
 */
const same = (a: number, b: number) => Math.abs(a - b) < 1e-4
const tenth = (n: number) => Math.round(n * 10) / 10

const DYN_PARAM_NAMES: Record<DynParam, string> = {
	threshold: 'threshold',
	ratio: 'ratio',
	attack: 'attack',
	release: 'release',
}

/** A band setting in the tree's units, from what an action gives: dB, n:1, or ms */
function dynParamValue(b: DynBand, param: DynParam, current: number, change: ParamChange): number {
	const range = DYN_RANGES[b][param]!
	switch (param) {
		case 'threshold': {
			const wanted = 'to' in change ? levelStep(change.to) : current + levelStep(change.by)
			return clamp(wanted, range)
		}
		case 'ratio': {
			// one decimal, as the knob sends, and never under the band's minimum (the expander: 0.1)
			const lowest = Math.ceil(range.min * 10) / 10
			const fit = (v: number) => Math.max(lowest, tenth(clamp(v, range)))
			return 'to' in change
				? fit(finite(change.to, 'ratio'))
				: knobStep(range, KNOB_CURVES.ratio, current, change.by, fit)
		}
		case 'attack':
		case 'release': {
			// whole µs, as the knob sends
			const fit = (v: number) => Math.round(clamp(v, range))
			return 'to' in change
				? fit(finite(change.to, 'time') * 1000)
				: knobStep(range, KNOB_CURVES.time, current, change.by, fit)
		}
	}
}

function formatDynParam(param: DynParam, v: number): string {
	switch (param) {
		case 'threshold':
			return `${(v / 10).toFixed(1)} dB`
		case 'ratio':
			return `${v}:1`
		default:
			return `${(v / 1000).toFixed(1)} ms`
	}
}

function dynSectionParam(section: DynSection, band: DynBand, param: DynParam, change: ParamChange): Write | null {
	const b = dynBand(band)
	if (!DYN_RANGES[b][param]) {
		throw new WriteRefused(`The ${DYN_BAND_NAMES[b].toLowerCase()} has no ${String(param)} the web UI can set`)
	}
	const label = section.label
	// As in the web UI: nothing while the dynamics are off, and the knobs (not the threshold) only while the band is in
	dynSectionOn(section, `the ${DYN_BAND_NAMES[b].toLowerCase()}'s ${DYN_PARAM_NAMES[param]}`)
	if (param !== 'threshold' && !section.state[b].on)
		throw new WriteRefused(
			`${label}: put the ${DYN_BAND_NAMES[b].toLowerCase()} in to change its ${param}, as in the web UI`,
		)
	const current = section.state[b][param]
	const value = dynParamValue(b, param, current, change)
	if (same(value, current)) return null
	return {
		description: `${label} ${DYN_BAND_NAMES[b].toLowerCase()} ${DYN_PARAM_NAMES[param]} ${formatDynParam(param, value)}`,
		control: `${section.control} dynamics band ${b} ${param}`,
		path: dynBandPathOf(section, b),
		value: { [param]: value },
		confirmed: (m) => same(section.stateIn(m)?.[b][param] ?? NaN, value),
	}
}

/**
 * Set or step a channel band's threshold (dB), ratio (n of n:1: the
 * compressor only), attack or release (ms), kept in the web UI's range for
 * that band and to its resolution (tenths of a dB, one decimal of ratio,
 * whole µs)
 */
export function dynamicsParam(
	model: AnubisModel,
	stripId: number,
	band: DynBand,
	param: DynParam,
	change: ParamChange,
): Write | null {
	return dynSectionParam(channelDyn(model, stripId), band, param, change)
}

/** Set or step a band's threshold in dB (the 0.3.0 call) */
export function dynamicsThreshold(
	model: AnubisModel,
	stripId: number,
	band: DynBand,
	change: LevelChange,
): Write | null {
	return dynamicsParam(model, stripId, band, 'threshold', change)
}

/** The web UI changes the dynamics' settings (makeup, key, bands) only while they are on */
function dynamicsOn(processing: ChannelProcessing, label: string, what: string): void {
	if (!processing.dynamics) throw new WriteRefused(`${label}: turn the dynamics on to change ${what}`)
}

function dynSectionMakeup(section: DynSection, change: LevelChange): Write | null {
	dynSectionOn(section, 'the makeup gain')
	const current = section.state.makeup
	const wanted = 'to' in change ? levelStep(change.to) : current + levelStep(change.by)
	const gain = clamp(wanted, { min: MAKEUP_MIN, max: MAKEUP_MAX })
	if (gain === current) return null
	return {
		description: `${section.label} makeup gain ${(gain / 10).toFixed(1)} dB`,
		control: `${section.control} dynamics gain`,
		path: section.path,
		value: { gain },
		confirmed: (m) => section.stateIn(m)?.makeup === gain,
	}
}

function dynSectionAutoMakeup(section: DynSection, set: OnOff): Write | null {
	dynSectionOn(section, 'auto makeup')
	const on = onOff(section.state.autoMakeup, set)
	if (on === section.state.autoMakeup) return null
	return {
		description: `${section.label} auto makeup ${on ? 'on' : 'off'}`,
		control: `${section.control} dynamics auto_gain`,
		path: section.path,
		value: { auto_gain: on },
		confirmed: (m) => section.stateIn(m)?.autoMakeup === on,
	}
}

/** Set or step a channel's makeup gain in dB (−36…+36, to tenths) */
export function dynamicsMakeup(model: AnubisModel, stripId: number, change: LevelChange): Write | null {
	return dynSectionMakeup(channelDyn(model, stripId), change)
}

/** Auto makeup on or off: the Anubis then writes the makeup gain itself */
export function dynamicsAutoMakeup(model: AnubisModel, stripId: number, set: OnOff): Write | null {
	return dynSectionAutoMakeup(channelDyn(model, stripId), set)
}

/**
 * A bus's dynamics on or off, as the section's on button does (buses the
 * web UI has BUS DYNAMICS for; the DYNAMICS bus is always on). Turning
 * them on is refused, as in the web UI, with fewer than two dynamics or no
 * post-FX master gain left on the mixer.
 */
export function busDynOn(model: AnubisModel, busId: number, set: OnOff): Write | null {
	const section = busDyn(model, busId)
	if (model.busDynamics(busId)?.alwaysOn)
		throw new WriteRefused(
			`${section.label}'s dynamics are always on (parallel processing): mute its return strip to turn it off, as the web UI says`,
		)
	const on = onOff(section.state.on, set)
	if (on === section.state.on) return null
	if (on) {
		const free = model.freeDynamics
		if (free !== null && free < 2)
			throw new WriteRefused(
				`${section.label}: the mixer has too few dynamics left to turn them on (${free} free, a bus needs 2)`,
			)
		postFxMasterGainFree(model, section.label)
	}
	return {
		description: `${section.label} dynamics ${on ? 'on' : 'off'}`,
		control: `bus ${busId} dynamics enabled`,
		path: section.path,
		value: { enabled: on },
		confirmed: (m) => m.busDynamics(busId)?.on === on,
	}
}

/** A bus's gate, compressor or limiter in or out; only while its dynamics are on */
export function busDynBandOn(model: AnubisModel, busId: number, band: DynBand, set: OnOff): Write | null {
	return dynSectionBandOn(busDyn(model, busId), band, set)
}

/** Set or step a bus band's threshold, ratio, attack or release, as for a channel */
export function busDynParam(
	model: AnubisModel,
	busId: number,
	band: DynBand,
	param: DynParam,
	change: ParamChange,
): Write | null {
	return dynSectionParam(busDyn(model, busId), band, param, change)
}

/** Set or step a bus's makeup gain in dB (−36…+36); only while its dynamics are on */
export function busDynMakeup(model: AnubisModel, busId: number, change: LevelChange): Write | null {
	return dynSectionMakeup(busDyn(model, busId), change)
}

/** A bus's auto makeup on or off; only while its dynamics are on */
export function busDynAutoMakeup(model: AnubisModel, busId: number, set: OnOff): Write | null {
	return dynSectionAutoMakeup(busDyn(model, busId), set)
}

/**
 * A linked pair's EQ or dynamics stereo link on or off. As the section's
 * link button does, it is written to both inputs of the pair; a channel
 * that isn't half of a pair has no link.
 */
export function sectionLink(model: AnubisModel, stripId: number, section: ChannelSection, set: OnOff): Write[] | null {
	if (section !== 'eq' && section !== 'dynamics') throw new WriteRefused(`${String(section)} isn't EQ or dynamics`)
	const { processing, label } = processingChannel(model, stripId)
	const partner = processing.partnerInput
	if (partner < 0) throw new WriteRefused(`${label} isn't a linked pair: its ${SECTION_NAMES[section]} has no link`)
	const field = section === 'eq' ? 'eqLink' : 'dynLink'
	const current = processing[field]
	const on = onOff(current, set)
	if (on === current) return null
	return [stripId, partner].map((input) => ({
		description: `${label} ${SECTION_NAMES[section]} link ${on ? 'on' : 'off'}${input === stripId ? '' : ' (other side)'}`,
		control: `input ${input} ${section} linked`,
		path: `${inputPath(input)}.${section}`,
		value: { linked: on },
		confirmed: (m: AnubisModel) => m.processing(input)?.[field] === on,
	}))
}

/**
 * A channel's dynamics key (sidechain) input, or none (-1). The web UI
 * offers any other input whose dynamics are on; with the pair's dynamics
 * linked it writes both sides (the Anubis doesn't mirror this one).
 */
export function dynamicsSidechain(model: AnubisModel, stripId: number, keyInput: number): Write[] | null {
	const { processing, label } = processingChannel(model, stripId)
	dynamicsOn(processing, label, 'the key input')
	if (!Number.isInteger(keyInput) || keyInput < -1) throw new WriteRefused(`${String(keyInput)} isn't an input`)
	if (keyInput !== -1) {
		if (keyInput === stripId) throw new WriteRefused(`${label} can't key its own dynamics`)
		const key = model.processing(keyInput)
		const keyStrip = model.strip(keyInput)
		if (!key || !keyStrip) throw new WriteRefused(`Input ${keyInput} has no dynamics or strip to key from`)
		if (!key.dynamics)
			throw new WriteRefused(`${keyStrip.name}'s dynamics are off: the web UI only offers inputs with dynamics on`)
	}
	if (processing.sidechain === keyInput) return null
	const keyName = keyInput === -1 ? 'none' : model.strip(keyInput)!.name
	const inputs = processing.dynLink && processing.partnerInput >= 0 ? [stripId, processing.partnerInput] : [stripId]
	return inputs.map((input) => ({
		description: `${label} dynamics key input ${keyName}${input === stripId ? '' : ' (other side)'}`,
		control: `input ${input} dynamics sidechain`,
		path: `${inputPath(input)}.dynamics`,
		value: { dynamics_sidechain: keyInput },
		confirmed: (m: AnubisModel) => m.processing(input)?.sidechain === keyInput,
	}))
}

/** An EQ as its effect section shows it: a channel's or a bus's */
interface EqSection {
	label: string
	on: boolean
	bands: EqBand[]
	/** The highest band number the section can have */
	maxBands: number
	/** Its `.eq` node */
	path: string
	/** For `control`: "strip 1002" or "bus 4" */
	control: string
	/** The bands in another state, to confirm a write */
	bandsIn: (m: AnubisModel) => EqBand[] | undefined
}

function channelEq(model: AnubisModel, stripId: number): EqSection {
	const { processing, label } = processingChannel(model, stripId)
	return {
		label,
		on: processing.eq,
		bands: processing.eqBands,
		maxBands: EQ_BANDS,
		path: `${inputPath(stripId)}.eq`,
		control: `strip ${stripId}`,
		bandsIn: (m) => m.processing(stripId)?.eqBands,
	}
}

function busEqSection(model: AnubisModel, busId: number) {
	id(busId, 'bus')
	const bus = model.bus(busId)
	if (!bus) throw new WriteRefused(`There is no bus ${busId} in the mixer`)
	const eq = model.busEq(busId)
	if (!eq) throw new WriteRefused(`${bus.name} has no EQ in the state`)
	const section: EqSection = {
		label: bus.name,
		on: eq.on,
		bands: eq.bands,
		maxBands: eq.moreBands ? EQ_MAX_BANDS : EQ_BANDS,
		path: `${busPath(busId)}.eq`,
		control: `bus ${busId}`,
		bandsIn: (m) => m.busEq(busId)?.bands,
	}
	return { bus, eq, section }
}

/**
 * One of a section's bands. As in the web UI, every band control (and the
 * bands menu) is disabled while the EQ is off: refused.
 */
function eqBand(section: EqSection, band: number): EqBand {
	if (!Number.isInteger(band) || band < 1 || band > section.maxBands)
		throw new WriteRefused(`EQ band ${String(band)} isn't 1–${section.maxBands}`)
	const b = section.bands[band - 1]
	if (!b) throw new WriteRefused(`${section.label}'s EQ has no band ${band} (it has ${section.bands.length})`)
	if (!section.on) throw new WriteRefused(`${section.label}: turn the EQ on to change its bands, as in the web UI`)
	return b
}

const eqBandPathOf = (section: EqSection, band: number) => `${section.path}.eq_bands[${band - 1}]`

function eqSectionBandOn(section: EqSection, band: number, set: OnOff): Write | null {
	const current = eqBand(section, band).on
	const on = onOff(current, set)
	if (on === current) return null
	return {
		description: `${section.label} EQ band ${band} ${on ? 'in' : 'out'}`,
		control: `${section.control} eq band ${band} bypass`,
		path: eqBandPathOf(section, band),
		value: { bypass: !on },
		confirmed: (m) => section.bandsIn(m)?.[band - 1]?.on === on,
	}
}

function eqSectionBandType(section: EqSection, band: number, type: number): Write | null {
	const current = eqBand(section, band).type
	if (!Number.isInteger(type) || type < 0 || type >= EQ_TYPES.length)
		throw new WriteRefused(`EQ type ${String(type)} isn't 0–4`)
	if (type === current) return null
	return {
		description: `${section.label} EQ band ${band} ${EQ_TYPES[type]}`,
		control: `${section.control} eq band ${band} type`,
		path: eqBandPathOf(section, band),
		value: { type },
		confirmed: (m) => section.bandsIn(m)?.[band - 1]?.type === type,
	}
}

const EQ_FIELDS: Record<EqParam, 'freq' | 'gain' | 'Q'> = { freq: 'freq', gain: 'gain', q: 'Q' }
const EQ_TYPE_LOW_CUT = 0
const EQ_TYPE_PEAK = 2
const EQ_TYPE_HIGH_CUT = 4

function eqSectionBandParam(section: EqSection, band: number, param: EqParam, change: ParamChange): Write | null {
	if (!Object.hasOwn(EQ_RANGES, param)) throw new WriteRefused(`${String(param)} isn't an EQ band setting`)
	const b = eqBand(section, band)
	// As in the web UI: a cut has no gain, and only a peak has a Q
	if (param === 'gain' && (b.type === EQ_TYPE_LOW_CUT || b.type === EQ_TYPE_HIGH_CUT))
		throw new WriteRefused(`${section.label} EQ band ${band} is a ${EQ_TYPES[b.type].toLowerCase()}: it has no gain`)
	if (param === 'q' && b.type !== EQ_TYPE_PEAK)
		throw new WriteRefused(`${section.label} EQ band ${band} isn't a peak: only a peak band has a Q`)
	const current = b[param]
	const range = EQ_RANGES[param]
	let value: number
	if (param === 'gain') {
		// a linear knob: dB, to 0.1; under ±0.1 is 0
		const wanted = 'to' in change ? finite(change.to, 'gain') : current + finite(change.by, 'gain step')
		value = tenth(clamp(wanted, range))
		if (Math.abs(value) < 0.1) value = 0
	} else {
		// whole Hz and whole Q, as the knobs send; steps along their log scale
		const fit = (v: number) => Math.round(clamp(v, range))
		value =
			'to' in change ? fit(finite(change.to, param)) : knobStep(range, KNOB_CURVES[param], current, change.by, fit)
	}
	if (same(value, current)) return null
	const shown = param === 'freq' ? `${value} Hz` : param === 'gain' ? `${value.toFixed(1)} dB` : `Q ${value}`
	return {
		description: `${section.label} EQ band ${band} ${param === 'q' ? '' : `${param} `}${shown}`,
		control: `${section.control} eq band ${band} ${param}`,
		path: eqBandPathOf(section, band),
		value: { [EQ_FIELDS[param]]: value },
		confirmed: (m) => same(section.bandsIn(m)?.[band - 1]?.[param] ?? NaN, value),
	}
}

/** A channel's EQ band (1–4) in or out, as the band's button does (its `bypass`); only while the EQ is on */
export function eqBandOn(model: AnubisModel, stripId: number, band: number, set: OnOff): Write | null {
	return eqSectionBandOn(channelEq(model, stripId), band, set)
}

/** A channel's EQ band type: 0 Low Cut, 1 Low Shelf, 2 Peak, 3 High Shelf, 4 High Cut; only while the EQ is on */
export function eqBandType(model: AnubisModel, stripId: number, band: number, type: number): Write | null {
	return eqSectionBandType(channelEq(model, stripId), band, type)
}

/**
 * Set or step a channel's EQ band frequency (Hz, whole), gain (dB to 0.1,
 * ±24; under ±0.1 is 0, as the knob does) or Q (1–100, whole), as the
 * band's knobs send them; frequency and Q step along their knobs' log
 * scale. Only while the EQ is on; no gain on a cut, Q only on a peak.
 */
export function eqBandParam(
	model: AnubisModel,
	stripId: number,
	band: number,
	param: EqParam,
	change: ParamChange,
): Write | null {
	return eqSectionBandParam(channelEq(model, stripId), band, param, change)
}

/**
 * The mixer EQs a bus EQ takes while on: two (a bus is stereo) for each
 * group of four bands (measured on a unit, 2026-12-14: 2, 4 and 6 for 4, 8
 * and 12 bands)
 */
const busEqCost = (bands: number) => 2 * Math.max(1, Math.ceil(bands / EQ_BAND_GROUP))

/**
 * A bus's EQ on or off, as the section's on button does. Turning it on
 * takes two of the mixer's EQs per four bands: refused when the Anubis
 * reports fewer left (the web UI asks for two whatever the bands; this is
 * stricter, so a 12-band EQ never turns on short of DSP).
 */
export function busEqOn(model: AnubisModel, busId: number, set: OnOff): Write | null {
	const { bus, eq } = busEqSection(model, busId)
	const on = onOff(eq.on, set)
	if (on === eq.on) return null
	const free = model.freeEqs
	const cost = busEqCost(eq.bands.length)
	if (on && free !== null && free < cost)
		throw new WriteRefused(
			`${bus.name}: the mixer has too few EQs left to turn it on (${free} free; ${eq.bands.length} bands need ${cost})`,
		)
	return {
		description: `${bus.name} EQ ${on ? 'on' : 'off'}`,
		control: `bus ${busId} eq enabled`,
		path: `${busPath(busId)}.eq`,
		value: { enabled: on },
		confirmed: (m) => m.busEq(busId)?.on === on,
	}
}

/** A bus's EQ band (1–12, as many as it has) in or out; only while the EQ is on */
export function busEqBandOn(model: AnubisModel, busId: number, band: number, set: OnOff): Write | null {
	return eqSectionBandOn(busEqSection(model, busId).section, band, set)
}

/** A bus's EQ band type; only while the EQ is on */
export function busEqBandType(model: AnubisModel, busId: number, band: number, type: number): Write | null {
	return eqSectionBandType(busEqSection(model, busId).section, band, type)
}

/** Set or step a bus's EQ band frequency, gain or Q, as for a channel */
export function busEqBandParam(
	model: AnubisModel,
	busId: number,
	band: number,
	param: EqParam,
	change: ParamChange,
): Write | null {
	return eqSectionBandParam(busEqSection(model, busId).section, band, param, change)
}

/**
 * The four bands the web UI's ADD BANDS appends to a list of `count`: flat
 * peaks, Q 10, from 31.25 Hz times 1, √3 or 3 (by the count) upwards in
 * steps of 3√3
 */
export function newEqBands(count: number): JsonObject[] {
	const r3 = Math.sqrt(3)
	let freq = [31.25 * r3, 31.25, 31.25 * 3][count % 3]
	const bands: JsonObject[] = []
	for (let i = 0; i < EQ_BAND_GROUP; i++) {
		bands.push({ gain: 0, freq, Q: 10, type: 2, bypass: false })
		freq *= r3 * 3
	}
	return bands
}

/**
 * Add four bands to a bus's EQ (up to 12) or remove its last four (down to
 * 4), as the EQ's bands menu does: the whole band list is sent, the bands
 * kept exactly as the state holds them. Only on MIXER, MIXER-ALT and the cue
 * buses, and only while the EQ is on (the menu is disabled otherwise).
 * Adding needs two free mixer EQs.
 */
export function busEqBands(model: AnubisModel, busId: number, change: 'add' | 'remove'): Write | null {
	const { bus, eq, section } = busEqSection(model, busId)
	if (change !== 'add' && change !== 'remove') throw new WriteRefused(`${String(change)} isn't add or remove`)
	if (!eq.moreBands)
		throw new WriteRefused(
			`${bus.name}'s EQ has 4 bands: the web UI only adds bands on MIXER, MIXER-ALT and the cue buses`,
		)
	if (!section.on) throw new WriteRefused(`${bus.name}: turn the EQ on to add or remove bands, as in the web UI`)
	const raw = model.busEqRawBands(busId)
	if (!raw) throw new WriteRefused(`${bus.name}'s EQ has no band list in the state`)
	const count = raw.length
	if (change === 'add' && count + EQ_BAND_GROUP > EQ_MAX_BANDS) return null
	if (change === 'remove' && count - EQ_BAND_GROUP < EQ_BANDS) return null
	// Four more bands take two more of the mixer's EQs: the web UI doesn't check, the module does
	const free = model.freeEqs
	if (change === 'add' && free !== null && free < 2)
		throw new WriteRefused(
			`${bus.name}: the mixer has too few EQs left for four more bands (${free} free, they need 2)`,
		)
	const bands: Json[] =
		change === 'add'
			? [...raw.map((b) => structuredClone(b)), ...newEqBands(count)]
			: raw.slice(0, count - EQ_BAND_GROUP).map((b) => structuredClone(b))
	const n = bands.length
	return {
		description:
			change === 'add'
				? `${bus.name} EQ: add bands ${count + 1}–${n}`
				: `${bus.name} EQ: remove bands ${n + 1}–${count}`,
		control: `bus ${busId} eq bands`,
		path: `${busPath(busId)}.eq`,
		value: { eq_bands: bands },
		confirmed: (m) => m.busEq(busId)?.bands.length === n,
	}
}
