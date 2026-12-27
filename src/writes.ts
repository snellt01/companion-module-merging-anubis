// The fixed list of changes the module can make to the Anubis. Each is a
// message the Anubis's web UI sends, built the way it builds it (see
// the notes decoded from it), and only after checking that
// what it addresses exists in the current state and that the web UI would
// let the user do it. There is no general "set a value".

import {
	type AnubisModel,
	type Bus,
	DYN_BAND_NAMES,
	DYN_BANDS,
	DYN_THRESHOLD_MAX,
	DYN_THRESHOLD_MIN,
	type DynBand,
	formatGain,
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
		// A channel input's EQ or dynamics section on or off
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.inputs\[\?\(@\.id==\d+\)\]\[0\]\.(eq|dynamics)$/,
		fields: { enabled: isBool },
	},
	{
		// The compressor band: in or out, threshold
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.inputs\[\?\(@\.id==\d+\)\]\[0\]\.dynamics\.dynamics_bands\[2\]$/,
		fields: { bypass: isBool, threshold: isIntIn(DYN_THRESHOLD_MIN.comp, DYN_THRESHOLD_MAX) },
	},
	{
		// The limiter band: in or out, threshold
		path: /^\$\._oem_ui_process_engine\.music\.mixer\.inputs\[\?\(@\.id==\d+\)\]\[0\]\.dynamics\.dynamics_bands\[3\]$/,
		fields: { bypass: isBool, threshold: isIntIn(DYN_THRESHOLD_MIN.lim, DYN_THRESHOLD_MAX) },
	},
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
	return {
		description: `${label} ${SECTION_NAMES[section]} ${on ? 'on' : 'off'}`,
		control: `strip ${stripId} ${section} enabled`,
		path: `${inputPath(stripId)}.${section}`,
		value: { enabled: on },
		confirmed: (m) => m.processing(stripId)?.[section] === on,
	}
}

function dynBand(band: DynBand): DynBand {
	if (band !== 'comp' && band !== 'lim') throw new WriteRefused(`${String(band)} isn't the compressor or limiter`)
	return band
}

/**
 * A channel's compressor or limiter in or out, as the band's button in the
 * dynamics section does (it writes the band's `bypass`). The band only
 * acts while the channel's dynamics are on.
 */
export function dynamicsBandOn(model: AnubisModel, stripId: number, band: DynBand, set: OnOff): Write | null {
	const b = dynBand(band)
	const { processing, label } = processingChannel(model, stripId)
	const current = processing[b].on
	const on = set === 'toggle' ? !current : set === 'on'
	if (on === current) return null
	return {
		description: `${label} ${DYN_BAND_NAMES[b].toLowerCase()} ${on ? 'in' : 'out'}`,
		control: `strip ${stripId} dynamics band ${b} bypass`,
		path: `${inputPath(stripId)}.dynamics.dynamics_bands[${DYN_BANDS[b]}]`,
		value: { bypass: !on },
		confirmed: (m) => m.processing(stripId)?.[b].on === on,
	}
}

/**
 * Set or step a channel's compressor or limiter threshold, in dB, kept in
 * the web UI's range (compressor −96…0 dB, limiter −144…0 dB), to tenths.
 */
export function dynamicsThreshold(
	model: AnubisModel,
	stripId: number,
	band: DynBand,
	change: LevelChange,
): Write | null {
	const b = dynBand(band)
	const { processing, label } = processingChannel(model, stripId)
	const current = processing[b].threshold
	const wanted = 'to' in change ? levelStep(change.to) : current + levelStep(change.by)
	const threshold = Math.min(DYN_THRESHOLD_MAX, Math.max(DYN_THRESHOLD_MIN[b], wanted))
	if (threshold === current) return null
	return {
		description: `${label} ${DYN_BAND_NAMES[b].toLowerCase()} threshold ${(threshold / 10).toFixed(1)} dB`,
		control: `strip ${stripId} dynamics band ${b} threshold`,
		path: `${inputPath(stripId)}.dynamics.dynamics_bands[${DYN_BANDS[b]}]`,
		value: { threshold },
		confirmed: (m) => m.processing(stripId)?.[b].threshold === threshold,
	}
}
