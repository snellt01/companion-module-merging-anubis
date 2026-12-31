import type { CompanionFeedbackDefinitions, DropdownChoice } from '@companion-module/base'
import type ModuleInstance from './main.js'
import {
	type AnubisModel,
	type ChannelProcessing,
	DYN_BAND_NAMES,
	DYN_BANDS,
	type DynBand,
	EQ_MAX_BANDS,
	INPUT_MODES,
	type Preamp,
	SNAP_CATEGORIES,
	SNAP_CATEGORY_NAMES,
	type SnapCategory,
	stripLabel,
} from './model.js'
import { BUS_SETTINGS, busSetting, CHANNEL_SETTINGS, channelSetting, type SettingValue } from './processing.js'
import { SELECTED_INPUT } from './selection.js'
import {
	drawGrBar,
	drawLevelTile,
	postFaderDb,
	type DynamicsBlock,
	FLOOR_DB,
	type LevelMeter,
	levelValue,
	MAX_HOLD_S,
} from './meters.js'

type StripOptions = { strip: number; bus: number }
type BusOptions = { bus: number }
type LevelOptions = StripOptions & { compare: Compare; db: number }
type Compare = 'atOrAbove' | 'below'
/** What of a channel's processing a key shows: a section, or a dynamics band */
type ProcessingPart =
	| 'eq'
	| 'eq_link'
	| 'eq1'
	| 'eq2'
	| 'eq3'
	| 'eq4'
	| 'dynamics'
	| 'dyn_link'
	| 'auto_makeup'
	| 'key'
	| 'gate'
	| 'exp'
	| 'comp'
	| 'lim'
const PROCESSING_PARTS: DropdownChoice<ProcessingPart>[] = [
	{ id: 'eq', label: 'EQ on' },
	{ id: 'eq_link', label: 'EQ linked' },
	{ id: 'eq1', label: 'EQ band 1 in' },
	{ id: 'eq2', label: 'EQ band 2 in' },
	{ id: 'eq3', label: 'EQ band 3 in' },
	{ id: 'eq4', label: 'EQ band 4 in' },
	{ id: 'dynamics', label: 'Dynamics on' },
	{ id: 'dyn_link', label: 'Dynamics linked' },
	{ id: 'auto_makeup', label: 'Dynamics auto makeup on' },
	{ id: 'key', label: 'Dynamics keyed (sidechain input set)' },
	{ id: 'gate', label: 'Gate in' },
	{ id: 'exp', label: 'Expander in' },
	{ id: 'comp', label: 'Compressor in' },
	{ id: 'lim', label: 'Limiter in' },
]

/** Whether a part of a channel's processing is on, linked or in */
export function processingPartOn(p: ChannelProcessing, what: ProcessingPart): boolean {
	switch (what) {
		case 'eq':
			return p.eq
		case 'eq_link':
			return p.eqLink
		case 'eq1':
		case 'eq2':
		case 'eq3':
		case 'eq4':
			return p.eqBands[Number(what.slice(2)) - 1]?.on ?? false
		case 'dynamics':
			return p.dynamics
		case 'dyn_link':
			return p.dynLink
		case 'auto_makeup':
			return p.autoMakeup
		case 'key':
			return p.sidechain >= 0
		case 'gate':
		case 'exp':
		case 'comp':
		case 'lim':
			return p[what].on
		default:
			return false
	}
}

export type FeedbacksSchema = {
	strip_mute: { type: 'boolean'; options: StripOptions }
	strip_solo: { type: 'boolean'; options: StripOptions }
	strip_level: { type: 'boolean'; options: LevelOptions }
	bus_mute: { type: 'boolean'; options: BusOptions }
	bus_dim: { type: 'boolean'; options: BusOptions }
	bus_mono: { type: 'boolean'; options: BusOptions }
	bus_solo: { type: 'boolean'; options: BusOptions }
	preamp_setting: { type: 'boolean'; options: { preamp: number; setting: PreampSetting } }
	preamp_mode: { type: 'boolean'; options: { preamp: number; mode: number } }
	talk_cue: { type: 'boolean'; options: BusOptions }
	talk_any: { type: 'boolean'; options: Record<string, never> }
	talk_input: { type: 'boolean'; options: { strip: number } }
	bus_soundid: { type: 'boolean'; options: { bus: number; profile: number } }
	cue_to_monitors: { type: 'boolean'; options: BusOptions }
	monitors_to_cue: { type: 'boolean'; options: BusOptions }
	monitors_to_cue_any: { type: 'boolean'; options: Record<string, never> }
	strip_disconnected: { type: 'boolean'; options: { strip: number } }
	identify: { type: 'boolean'; options: Record<string, never> }
	channel_processing: { type: 'boolean'; options: { strip: number; what: ProcessingPart } }
	bus_eq: { type: 'boolean'; options: { bus: number; what: string } }
	bus_dynamics: { type: 'boolean'; options: { bus: number; what: string } }
	channel_value: { type: 'value'; options: { strip: number; what: string }; result: SettingValue }
	bus_value: { type: 'value'; options: { bus: number; what: string }; result: SettingValue }
	gr_meter: { type: 'advanced'; options: { block: string; range: number } & BarOptions & HoldOptions }
	level_meter: {
		type: 'advanced'
		options: {
			meter: string
			range: number
			withGr: boolean
			grRange: number
			pickoff: 'pre' | 'post'
			bus: number
		} & BarOptions &
			HoldOptions
	}
	meter_clip: { type: 'boolean'; options: { meter: string } & HoldOptions }
	level_value: {
		type: 'value'
		options: { channel: string; what: 'level' | 'peak' | 'clip' } & HoldOptions
		result: SettingValue
	}
	gr_value: { type: 'value'; options: { block: string; what: 'gr' | 'peak' } & HoldOptions; result: SettingValue }
}

/** Where a meter bar goes: up the right side, or along the bottom; its size is a percentage of the button */
type BarOptions = { position: 'right' | 'bottom'; width: number }

const POSITION_OPTION = {
	type: 'dropdown' as const,
	id: 'position' as const,
	label: 'Bar position',
	choices: [
		{ id: 'right' as const, label: 'Up the right side' },
		{ id: 'bottom' as const, label: 'Along the bottom' },
	],
	default: 'right' as const,
}

const SIZE_OPTION = {
	type: 'number' as const,
	id: 'width' as const,
	label: 'Bar size (% of the button)',
	default: 8,
	min: 2,
	max: 100,
	step: 1,
}

/** The bar's size and place on the button, from its options */
export function placeBar(
	image: { width: number; height: number },
	options: { position?: unknown; width?: unknown },
): {
	width: number
	height: number
	horizontal: boolean
	position: { x: number; y: number; width: number; height: number }
} {
	const { width, height } = image
	const share = Number(options.width) / 100
	if (options.position === 'bottom') {
		const size = Math.max(1, Math.round(height * share))
		return { width, height: size, horizontal: true, position: { x: 0, y: height - size, width, height: size } }
	}
	const size = Math.max(1, Math.round(width * share))
	return { width: size, height, horizontal: false, position: { x: width - size, y: 0, width: size, height } }
}

/** A meter feedback's own peak hold, instead of the connection's */
type HoldOptions = { ownHold: boolean; hold: number }

const HOLD_OPTIONS = [
	{
		type: 'checkbox' as const,
		id: 'ownHold' as const,
		label: 'Own peak hold (instead of the connection’s)',
		default: false,
		disableAutoExpression: true, // the hold's visibility depends on it
	},
	{
		type: 'number' as const,
		id: 'hold' as const,
		label: 'Peak hold (seconds; 0: none)',
		default: 2,
		min: 0,
		max: MAX_HOLD_S,
		step: 0.5,
		isVisibleExpression: '$(options:ownHold)',
	},
]

/** The hold a meter feedback asks for: undefined means the connection's */
function holdMs(options: { ownHold?: unknown; hold?: unknown }): number | undefined {
	return options.ownHold === true ? Math.max(0, Number(options.hold) || 0) * 1000 : undefined
}

type PreampSetting = 'phantom' | 'pad' | 'lift' | 'phase' | 'lowCut' | 'cut' | 'lock'
const PREAMP_SETTINGS: DropdownChoice<PreampSetting>[] = [
	{ id: 'phantom', label: '48 V' },
	{ id: 'pad', label: 'Pad' },
	{ id: 'lift', label: 'Boost' },
	{ id: 'phase', label: 'Phase invert' },
	{ id: 'lowCut', label: 'Low cut' },
	{ id: 'cut', label: 'Cut' },
	{ id: 'lock', label: 'Locked' },
]

export const RED = 0xcc0000
export const YELLOW = 0xffcc00
export const ORANGE = 0xff8000
export const BLUE = 0x0050c8
export const GREEN = 0x009900
export const WHITE = 0xffffff
export const BLACK = 0x000000
export const GREY = 0x404040

/** Strips for a list: a linked pair shown as one strip is one entry */
export function stripChoices(model: AnubisModel | null): DropdownChoice<number>[] {
	if (!model) return []
	const strips = model.strips()
	return strips
		.filter((s) => s.partnerId === null || s.isPairLeader)
		.map((s) => ({ id: s.id, label: stripLabel(s, strips) }))
}

export function busChoices(model: AnubisModel | null): DropdownChoice<number>[] {
	return model ? model.busses().map((b) => ({ id: b.id, label: b.name })) : []
}

/** A gain-reduction meter's label in lists: "VOX", "VOX (de-esser)", "DYNAMICS (bus)" */
export function grLabel(block: DynamicsBlock): string {
	if (block.stage === 'deesser') return `${block.name} (de-esser)`
	return block.kind === 'bus' ? `${block.name} (bus)` : block.name
}

/** A level meter's label in lists: "VOX", "MIXER (bus)", "Combo 1/2 in" */
export function levelLabel(meter: LevelMeter): string {
	return meter.kind === 'bus' ? `${meter.name} (bus)` : meter.name
}

function levelChoices(self: ModuleInstance): DropdownChoice<string>[] {
	return self.levelMeters.map((m) => ({ id: m.key, label: levelLabel(m) }))
}

/** Each channel with a level of its own: "VOX", "MIXER L (bus)", "Combo 1 in" */
function channelChoices(self: ModuleInstance): DropdownChoice<string>[] {
	return self.levelMeters.flatMap((m) =>
		m.channels.map((c) => ({ id: c.key, label: m.kind === 'bus' ? `${c.name} (bus)` : c.name })),
	)
}

/** For feedbacks: SoundID on with any profile */
export const ANY_PROFILE = -2

export function soundIdChoices(model: AnubisModel | null): DropdownChoice<number>[] {
	return (model?.soundIdProfiles ?? []).map((p) => ({ id: p.id, label: p.name }))
}

/**
 * Stored snaps for a list, as "<category>:<slot>" ("eq:6"), labelled with
 * their type and name. Factory snaps are marked; a snap without a name shows
 * its slot id.
 */
export function snapChoices(model: AnubisModel | null): DropdownChoice<string>[] {
	return (model?.snaps() ?? []).map((s) => ({
		id: `${s.category}:${s.id}`,
		label: `${SNAP_CATEGORY_NAMES[s.category]}: ${s.name || `unnamed, slot ${s.id}`}${s.readOnly ? ' (factory)' : ''}`,
	}))
}

/** A snap list entry back to its type and slot; null when it isn't one */
export function parseSnapChoice(choice: string): { category: SnapCategory; id: number } | null {
	const match = /^([a-z]+):(\d+)$/.exec(choice)
	if (!match || !(SNAP_CATEGORIES as readonly string[]).includes(match[1])) return null
	return { category: match[1] as SnapCategory, id: Number(match[2]) }
}

/** Channels a snap can be recalled onto: a linked pair shown as one strip is one entry */
export function snapStripChoices(model: AnubisModel | null): DropdownChoice<number>[] {
	if (!model) return []
	const strips = model.strips()
	return model.snapStrips().map((s) => ({ id: s.id, label: stripLabel(s, strips) }))
}

export function preampChoices(model: AnubisModel | null): DropdownChoice<number>[] {
	return model ? model.preamps().map((p) => ({ id: p.inputId, label: p.name })) : []
}

export function UpdateFeedbacks(self: ModuleInstance): void {
	const model = (): AnubisModel | null => self.anubis?.model ?? null
	const strips = stripChoices(model())
	const busses = busChoices(model())
	const preamps = preampChoices(model())
	const soundIdBusses = busses.filter((b) => model()?.bus(b.id)?.hasSoundId)
	const profiles = soundIdChoices(model())

	// allowCustom: the lists are empty until the Anubis's state has been
	// read, and Companion checks saved buttons against them at start-up.
	// "Selected input" first: whichever input the ▲ / ▼ keys chose
	const withSelected = model() ? [{ id: SELECTED_INPUT, label: 'Selected input (▲ / ▼)' }, ...strips] : strips
	const stripOptions = [
		{
			type: 'dropdown',
			id: 'strip',
			label: 'Strip',
			choices: withSelected,
			default: strips[0]?.id ?? 0,
			allowCustom: true,
		},
		{ type: 'dropdown', id: 'bus', label: 'Bus', choices: busses, default: 0, allowCustom: true },
	] as const
	const busOption = [
		{ type: 'dropdown', id: 'bus', label: 'Bus', choices: busses, default: 0, allowCustom: true },
	] as const
	const preampOption = {
		type: 'dropdown',
		id: 'preamp',
		label: 'Preamp',
		choices: preamps,
		default: preamps[0]?.id ?? 0,
		allowCustom: true,
	} as const

	const stripOf = (strip: number) => {
		const m = model()
		return m ? m.strip(self.strip(m, strip)) : undefined
	}
	const send = (o: StripOptions) => stripOf(o.strip)?.sends.get(Number(o.bus))
	const bus = (o: BusOptions) => model()?.bus(Number(o.bus))
	const preamp = (id: number): Preamp | undefined => model()?.preamp(Number(id))

	// Every meter feedback says which meter it reads each time it runs, and
	// when it's removed: that is what has the Anubis asked for its meters
	const stopReading = (fb: { id: string }) => self.meterUse.release(fb.id)

	const definitions: CompanionFeedbackDefinitions<FeedbacksSchema> = {
		strip_mute: {
			type: 'boolean',
			name: 'Strip: muted',
			description: 'A strip is muted on a bus',
			defaultStyle: { bgcolor: RED, color: WHITE },
			options: [...stripOptions],
			callback: (fb) => send(fb.options)?.mute ?? false,
		},
		strip_solo: {
			type: 'boolean',
			name: 'Strip: solo',
			description: 'A strip is soloed on a bus',
			defaultStyle: { bgcolor: YELLOW, color: BLACK },
			options: [...stripOptions],
			callback: (fb) => send(fb.options)?.solo ?? false,
		},
		strip_level: {
			type: 'boolean',
			name: 'Strip: fader level',
			description:
				"A strip's fader on a bus is at or above, or below, a level (a linked pair shown as one strip: its shared fader)",
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [
				...stripOptions,
				{
					type: 'dropdown',
					id: 'compare',
					label: 'When the fader is',
					choices: [
						{ id: 'atOrAbove', label: 'At or above' },
						{ id: 'below', label: 'Below' },
					],
					default: 'atOrAbove',
				},
				{ type: 'number', id: 'db', label: 'Level (dB, -144.5 is -inf)', default: 0, min: -144.5, max: 6, step: 0.1 },
			],
			callback: (fb) => {
				const level = send(fb.options)?.faderGain
				if (level === undefined) return false
				// Tenths of a dB, as the Anubis keeps them
				const at = Math.round(Number(fb.options.db) * 10)
				return fb.options.compare === 'below' ? level < at : level >= at
			},
			learn: (fb) => {
				const level = send(fb.options)?.faderGain
				return level === undefined ? undefined : { db: level / 10 }
			},
		},
		bus_mute: {
			type: 'boolean',
			name: 'Bus: muted',
			defaultStyle: { bgcolor: RED, color: WHITE },
			options: [...busOption],
			callback: (fb) => bus(fb.options)?.mute ?? false,
		},
		bus_dim: {
			type: 'boolean',
			name: 'Bus: dimmed',
			defaultStyle: { bgcolor: ORANGE, color: BLACK },
			options: [...busOption],
			callback: (fb) => bus(fb.options)?.dim ?? false,
		},
		bus_mono: {
			type: 'boolean',
			name: 'Bus: mono',
			defaultStyle: { bgcolor: BLUE, color: WHITE },
			options: [...busOption],
			callback: (fb) => bus(fb.options)?.mono ?? false,
		},
		bus_solo: {
			type: 'boolean',
			name: 'Bus: a strip is soloed',
			defaultStyle: { bgcolor: YELLOW, color: BLACK },
			options: [...busOption],
			callback: (fb) => bus(fb.options)?.hasSolo ?? false,
		},
		preamp_setting: {
			type: 'boolean',
			name: 'Preamp: setting is on',
			description: '48 V, pad, boost, phase, low cut, cut or lock is on',
			defaultStyle: { bgcolor: RED, color: WHITE },
			options: [
				preampOption,
				{ type: 'dropdown', id: 'setting', label: 'Setting', choices: PREAMP_SETTINGS, default: 'phantom' },
			],
			callback: (fb) => preamp(fb.options.preamp)?.[fb.options.setting] ?? false,
		},
		preamp_mode: {
			type: 'boolean',
			name: 'Preamp: input type',
			description: 'The preamp is set to mic, line or instrument',
			defaultStyle: { bgcolor: BLUE, color: WHITE },
			options: [
				preampOption,
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Input type',
					choices: INPUT_MODES.map((label, id) => ({ id, label })),
					default: 0,
				},
			],
			callback: (fb) => preamp(fb.options.preamp)?.mode === Number(fb.options.mode),
		},
		talk_cue: {
			type: 'boolean',
			name: 'Talkback: talking to a cue bus',
			defaultStyle: { bgcolor: ORANGE, color: BLACK },
			options: [...busOption],
			callback: (fb) => bus(fb.options)?.talking ?? false,
		},
		talk_any: {
			type: 'boolean',
			name: 'Talkback: talking to any cue bus',
			defaultStyle: { bgcolor: ORANGE, color: BLACK },
			options: [],
			callback: () =>
				model()
					?.busses()
					.some((b) => b.talking) ?? false,
		},
		talk_input: {
			type: 'boolean',
			name: 'Talkback: source',
			description: "A strip is the talkback's input",
			defaultStyle: { bgcolor: BLUE, color: WHITE },
			options: [
				{
					type: 'dropdown',
					id: 'strip',
					label: 'Strip',
					choices: strips,
					default: strips[0]?.id ?? 0,
					allowCustom: true,
				},
			],
			callback: (fb) => model()?.talkInput === Number(fb.options.strip),
		},
		bus_soundid: {
			type: 'boolean',
			name: 'Bus: SoundID',
			description: 'SoundID Reference is on for a monitor or cue bus, with any profile or one',
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [
				{ ...busOption[0], choices: soundIdBusses },
				{
					type: 'dropdown',
					id: 'profile',
					label: 'Profile',
					choices: [{ id: ANY_PROFILE, label: 'Any profile' }, ...profiles],
					default: ANY_PROFILE,
					allowCustom: true,
				},
			],
			callback: (fb) => {
				const used = bus(fb.options)?.soundId ?? -1
				const profile = Number(fb.options.profile)
				return used !== -1 && (profile === ANY_PROFILE || used === profile)
			},
		},
		bus_eq: {
			type: 'boolean',
			name: 'Bus EQ: on, or a band in',
			description:
				"A bus's EQ is on, or one of its bands (1–12) is in (a band can be in while the EQ is off, when it doesn't act; a band the EQ doesn't have is never in)",
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [
				{ ...busOption[0], choices: busses.filter((b) => model()?.busEq(b.id)) },
				{
					type: 'dropdown',
					id: 'what',
					label: 'On',
					choices: [
						{ id: 'eq', label: 'EQ on' },
						...Array.from({ length: EQ_MAX_BANDS }, (_, i) => ({ id: `eq${i + 1}`, label: `Band ${i + 1} in` })),
					],
					default: 'eq',
				},
			],
			callback: (fb) => {
				const eq = model()?.busEq(Number(fb.options.bus))
				if (!eq) return false
				const what = String(fb.options.what)
				return what === 'eq' ? eq.on : (eq.bands[Number(what.slice(2)) - 1]?.on ?? false)
			},
		},
		bus_dynamics: {
			type: 'boolean',
			name: 'Bus dynamics: on, a band in, or auto makeup',
			description:
				"A bus's dynamics are on, its gate, expander, compressor or limiter is in (a band can be in while the dynamics are off, when it doesn't act), or auto makeup is on. Every bus but REVERB; the DYNAMICS bus is always on",
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [
				{ ...busOption[0], choices: busses.filter((b) => model()?.busDynamics(b.id)) },
				{
					type: 'dropdown',
					id: 'what',
					label: 'On',
					choices: [
						{ id: 'dynamics', label: 'Dynamics on' },
						...(Object.keys(DYN_BANDS) as DynBand[]).map((b) => ({ id: b, label: `${DYN_BAND_NAMES[b]} in` })),
						{ id: 'auto_makeup', label: 'Auto makeup on' },
					],
					default: 'dynamics',
				},
			],
			callback: (fb) => {
				const d = model()?.busDynamics(Number(fb.options.bus))
				if (!d) return false
				const what = String(fb.options.what)
				if (what === 'dynamics') return d.on
				if (what === 'auto_makeup') return d.autoMakeup
				return Object.hasOwn(DYN_BANDS, what) ? d[what as DynBand].on : false
			},
		},
		cue_to_monitors: {
			type: 'boolean',
			name: 'Cue bus: on the monitors (C > M)',
			defaultStyle: { bgcolor: YELLOW, color: BLACK },
			options: [...busOption],
			callback: (fb) => model()?.cueOnMonitors === Number(fb.options.bus),
		},
		monitors_to_cue: {
			type: 'boolean',
			name: 'Cue bus: monitor mix sent to it (M > C)',
			defaultStyle: { bgcolor: YELLOW, color: BLACK },
			options: [...busOption],
			callback: (fb) => bus(fb.options)?.monitorsToCue ?? false,
		},
		monitors_to_cue_any: {
			type: 'boolean',
			name: 'Cue bus: M > C on for any cue bus',
			defaultStyle: { bgcolor: YELLOW, color: BLACK },
			options: [],
			callback: () =>
				model()
					?.busses()
					.some((b) => b.type === 2 && b.monitorsToCue) ?? false,
		},
		strip_disconnected: {
			type: 'boolean',
			name: 'Strip: input disconnected',
			description:
				"A strip's input isn't connected (the Anubis then refuses its mute, solo and pan, and the web UI greys them out)",
			defaultStyle: { bgcolor: GREY, color: WHITE },
			options: [{ ...stripOptions[0] }],
			callback: (fb) => {
				const strip = stripOf(fb.options.strip)
				return strip !== undefined && !strip.connected
			},
		},
		channel_processing: {
			type: 'boolean',
			name: 'Channel: EQ or dynamics on, linked or in',
			description:
				"A channel's EQ or dynamics section is on or linked, an EQ band or a dynamics band (gate, expander, compressor, limiter) is in, auto makeup is on, or a key input is set (a band can be in while its section is off, when it doesn't act)",
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [
				{ ...stripOptions[0] },
				{ type: 'dropdown', id: 'what', label: 'On', choices: PROCESSING_PARTS, default: 'eq' },
			],
			callback: (fb) => {
				const m = model()
				const p = m?.processing(self.strip(m, fb.options.strip))
				return p ? processingPartOn(p, fb.options.what) : false
			},
		},
		channel_value: {
			type: 'value',
			name: 'Channel: value of an EQ or dynamics setting',
			description:
				"One setting of a channel's EQ or dynamics, to keep in a local variable of the button: a number for levels (dB), " +
				'frequencies (Hz), times (ms), ratios and Q; true or false for on, in and linked; text for a band type or the key input',
			options: [
				{ ...stripOptions[0] },
				{ type: 'dropdown', id: 'what', label: 'Setting', choices: CHANNEL_SETTINGS, default: 'comp_threshold' },
			],
			callback: (fb) => {
				const m = model()
				return m ? channelSetting(m, self.strip(m, fb.options.strip), fb.options.what) : null
			},
		},
		bus_value: {
			type: 'value',
			name: 'Bus: value of an EQ or dynamics setting',
			description:
				"One setting of a bus's EQ or dynamics, to keep in a local variable of the button, as for a channel. " +
				'Empty for a band the EQ doesn’t have',
			options: [
				{ ...busOption[0], choices: busses.filter((b) => model()?.busEq(b.id) ?? model()?.busDynamics(b.id)) },
				{ type: 'dropdown', id: 'what', label: 'Setting', choices: BUS_SETTINGS, default: 'comp_threshold' },
			],
			callback: (fb) => {
				const m = model()
				return m ? busSetting(m, Number(fb.options.bus), fb.options.what) : null
			},
		},
		identify: {
			type: 'boolean',
			name: 'Anubis: identify on',
			defaultStyle: { bgcolor: BLUE, color: WHITE },
			options: [],
			callback: () => model()?.identify ?? false,
		},
		gr_meter: {
			type: 'advanced',
			name: 'Meters: gain-reduction bar',
			description:
				"Draws a strip's or bus's dynamics (or a strip's de-esser) gain reduction as a bar down the right of the button " +
				'(or leftwards along the bottom), ' +
				'with a white peak-hold line (needs "Mixer meters" on in the connection)',
			affectedProperties: ['imageBuffer'],
			options: [
				{
					type: 'dropdown',
					id: 'block',
					label: 'Strip or bus',
					choices: self.grBlocks.map((b) => ({ id: b.key, label: grLabel(b) })),
					default: self.grBlocks[0]?.key ?? '',
					allowCustom: true,
				},
				{ type: 'number', id: 'range', label: 'Bar range (dB)', default: 20, min: 3, max: 60, step: 1 },
				POSITION_OPTION,
				SIZE_OPTION,
				...HOLD_OPTIONS,
			],
			unsubscribe: stopReading,
			callback: (fb) => {
				const key = String(fb.options.block)
				self.meterUse.use(fb.id, key)
				const gr = self.meterStore.current(key)
				const peak = self.meterStore.peak(key, Date.now(), holdMs(fb.options))
				if (gr === undefined || peak === undefined || !fb.image) return {}
				const at = placeBar(fb.image, fb.options)
				return {
					imageBuffer: drawGrBar(at.width, at.height, { gr, peak }, { range: Number(fb.options.range), ...at }),
					imageBufferEncoding: { pixelFormat: 'RGBA' },
					imageBufferPosition: at.position,
				}
			},
		},
		level_meter: {
			type: 'advanced',
			name: 'Meters: level bar',
			description:
				'Draws a strip’s, bus’s or analogue connector’s level (each side of a pair) as bars up the right of the button ' +
				'(or along the bottom): green, yellow above −18 dBFS, red above −6, a white peak-hold line, and red at the far ' +
				'end while a clip is held ' +
				'(needs "Mixer meters" on in the connection, and "Analogue I/O meters" for the connectors)',
			affectedProperties: ['imageBuffer'],
			options: [
				{
					type: 'dropdown',
					id: 'meter',
					label: 'Strip, bus or connector',
					choices: levelChoices(self),
					default: self.levelMeters[0]?.key ?? '',
					allowCustom: true,
				},
				{
					type: 'dropdown',
					id: 'pickoff',
					label: 'Strip level',
					choices: [
						{ id: 'pre', label: 'Pre-fader (measured: the strip’s input)' },
						{ id: 'post', label: 'Post-fader (input + its fader on a bus, as the Anubis’s web UI shows it)' },
					],
					default: 'pre',
					disableAutoExpression: true, // the bus's visibility depends on it
				},
				{
					type: 'dropdown',
					id: 'bus',
					label: 'Fader on bus',
					choices: busChoices(model()),
					default: 0,
					allowCustom: true,
					isVisibleExpression: "$(options:pickoff) == 'post'",
				},
				{ type: 'number', id: 'range', label: 'Bar range (dB below 0 dBFS)', default: 60, min: 12, max: 96, step: 1 },
				POSITION_OPTION,
				SIZE_OPTION,
				{
					type: 'checkbox',
					id: 'withGr',
					label: 'Gain reduction beside it (its dynamics and de-esser, when on)',
					default: true,
					disableAutoExpression: true, // its range's visibility depends on it
				},
				{
					type: 'number',
					id: 'grRange',
					label: 'Gain-reduction range (dB)',
					default: 20,
					min: 3,
					max: 60,
					step: 1,
					isVisibleExpression: '$(options:withGr)',
				},
				...HOLD_OPTIONS,
			],
			unsubscribe: stopReading,
			callback: (fb) => {
				self.meterUse.use(fb.id, String(fb.options.meter))
				const meter = self.levelMeters.find((m) => m.key === String(fb.options.meter))
				if (!meter || !fb.image) return {}
				const now = Date.now()
				const hold = holdMs(fb.options)
				// Post-fader (strips only): each side's level plus its own send gain on the bus
				const bus = Number(fb.options.bus)
				const post = fb.options.pickoff === 'post' && meter.kind === 'strip'
				const shown = (c: LevelMeter['channels'][number], db: number) => {
					if (!post || c.source.from !== 'strip') return db
					return postFaderDb(db, self.sendGains.get(c.source.id)?.get(bus))
				}
				const bars = meter.channels.map((c) => ({
					level: shown(c, self.meterStore.current(c.key) ?? FLOOR_DB),
					peak: shown(c, self.meterStore.peak(c.key, now, hold) ?? FLOOR_DB),
					clip: self.meterStore.clipped(c.key, now, hold),
				}))
				if (meter.channels.every((c) => self.meterStore.current(c.key) === undefined)) return {}
				// The strip's or bus's GR stages (gr_strip_<id>, deesser_strip_<id>, gr_bus_<id>), drawn beside the levels
				const blocks = fb.options.withGr === true ? self.grBlocks.filter((b) => b.key.endsWith(`_${meter.key}`)) : []
				const gr = blocks.map((b) => ({
					gr: self.meterStore.current(b.key) ?? 0,
					peak: self.meterStore.peak(b.key, now, hold) ?? 0,
				}))
				const at = placeBar(fb.image, fb.options)
				// The GR bars widen the image: a level channel's width each, and a gap
				const across = at.horizontal ? at.height : at.width
				const grWidth = gr.length * Math.max(1, Math.round(across / meter.channels.length))
				if (gr.length > 0) {
					const extra = grWidth + 1
					if (at.horizontal) {
						at.height += extra
						at.position = { ...at.position, y: at.position.y - extra, height: at.height }
					} else {
						at.width += extra
						at.position = { ...at.position, x: at.position.x - extra, width: at.width }
					}
				}
				const style = { range: Number(fb.options.range), grRange: Number(fb.options.grRange) || 20, grWidth, ...at }
				return {
					imageBuffer: drawLevelTile(at.width, at.height, bars, gr, style),
					imageBufferEncoding: { pixelFormat: 'RGBA' },
					imageBufferPosition: at.position,
				}
			},
		},
		meter_clip: {
			type: 'boolean',
			name: 'Meters: clipped',
			description:
				'A strip, bus or analogue connector clipped (either side of a pair) within the peak hold ' +
				'(needs "Mixer meters" on in the connection)',
			defaultStyle: { color: RED },
			options: [
				{
					type: 'dropdown',
					id: 'meter',
					label: 'Strip, bus or connector',
					choices: levelChoices(self),
					default: self.levelMeters[0]?.key ?? '',
					allowCustom: true,
				},
				...HOLD_OPTIONS,
			],
			unsubscribe: stopReading,
			callback: (fb) => {
				self.meterUse.use(fb.id, String(fb.options.meter))
				const meter = self.levelMeters.find((m) => m.key === String(fb.options.meter))
				const now = Date.now()
				return meter?.channels.some((c) => self.meterStore.clipped(c.key, now, holdMs(fb.options))) ?? false
			},
		},
		level_value: {
			type: 'value',
			name: 'Meters: level as a value',
			description:
				'The level, peak or clip of one strip, side of a bus or analogue channel, to keep in a local variable of the ' +
				'button: dBFS to a tenth ("-∞" for silence), or true or false for a clip. Empty while there are no meters ' +
				'(needs "Mixer meters" on in the connection, and "Analogue I/O meters" for the connectors)',
			options: [
				{
					type: 'dropdown',
					id: 'channel',
					label: 'Strip, bus side or analogue channel',
					choices: channelChoices(self),
					default: self.levelMeters[0]?.channels[0]?.key ?? '',
					allowCustom: true,
				},
				{
					type: 'dropdown',
					id: 'what',
					label: 'Value',
					choices: [
						{ id: 'level', label: 'Level now (dBFS)' },
						{ id: 'peak', label: 'Peak hold (dBFS)' },
						{ id: 'clip', label: 'Clipped within the peak hold' },
					],
					default: 'peak',
				},
				...HOLD_OPTIONS,
			],
			unsubscribe: stopReading,
			callback: (fb) => {
				const key = String(fb.options.channel)
				self.meterUse.use(fb.id, key)
				const now = Date.now()
				const level = self.meterStore.current(key)
				if (level === undefined) return null
				if (fb.options.what === 'clip') return self.meterStore.clipped(key, now, holdMs(fb.options))
				const db = fb.options.what === 'peak' ? self.meterStore.peak(key, now, holdMs(fb.options)) : level
				return levelValue(db) ?? null
			},
		},
		gr_value: {
			type: 'value',
			name: 'Meters: gain reduction as a value',
			description:
				"A strip's or bus's dynamics (or a strip's de-esser) gain reduction, or its peak, in dB to a tenth, to keep in a " +
				'local variable of the button. Empty while its dynamics are off or there are no meters ' +
				'(needs "Mixer meters" on in the connection)',
			options: [
				{
					type: 'dropdown',
					id: 'block',
					label: 'Strip or bus',
					choices: self.grBlocks.map((b) => ({ id: b.key, label: grLabel(b) })),
					default: self.grBlocks[0]?.key ?? '',
					allowCustom: true,
				},
				{
					type: 'dropdown',
					id: 'what',
					label: 'Value',
					choices: [
						{ id: 'gr', label: 'Gain reduction now (dB)' },
						{ id: 'peak', label: 'Peak hold (dB)' },
					],
					default: 'gr',
				},
				...HOLD_OPTIONS,
			],
			unsubscribe: stopReading,
			callback: (fb) => {
				const key = String(fb.options.block)
				self.meterUse.use(fb.id, key)
				const gr =
					fb.options.what === 'peak'
						? self.meterStore.peak(key, Date.now(), holdMs(fb.options))
						: self.meterStore.current(key)
				return gr ?? null
			},
		},
	}
	self.setFeedbackDefinitions(definitions)
}
