import type { DropdownChoice } from '@companion-module/base'
import type ModuleInstance from './main.js'
import {
	busChoices,
	parseSnapChoice,
	preampChoices,
	snapChoices,
	snapStripChoices,
	soundIdChoices,
	stripChoices,
} from './feedbacks.js'
import {
	DYN_BAND_NAMES,
	DYN_RANGES,
	DYN_UI_BANDS,
	type DynBand,
	type DynParam,
	EQ_BANDS,
	EQ_MAX_BANDS,
	EQ_TYPES,
	type EqParam,
	INPUT_MODES,
} from './model.js'
import {
	busButton,
	busDynAutoMakeup,
	busDynBandOn,
	busDynMakeup,
	busDynOn,
	busDynParam,
	busMaster,
	busRef,
	busEqBandOn,
	busEqBandParam,
	busEqBands,
	busEqBandType,
	busEqOn,
	busSoundId,
	channelSection,
	cueToMonitors,
	dynamicsAutoMakeup,
	dynamicsBandOn,
	dynamicsMakeup,
	dynamicsParam,
	dynamicsSidechain,
	eqBandOn,
	eqBandParam,
	eqBandType,
	identify,
	monitorsToCue,
	monitorsToCueAll,
	type OnOff,
	type PadMode,
	preampGain,
	preampLowCut,
	preampMode,
	preampPad,
	type PreampSwitch,
	preampSwitch,
	recallSnap,
	sectionLink,
	stripFader,
	stripMute,
	stripPan,
	stripSolo,
	talkInput,
} from './writes.js'
import { DEFAULT_HOLD_MS, type TalkEvent } from './talkback.js'
import { SELECTED_INPUT, type SelectStep } from './selection.js'
import { busSetting, channelSetting, type SettingValue } from './processing.js'

type StripButtonOptions = { strip: number; bus: number; set: OnOff }
type StripLevelOptions = { strip: number; bus: number; db: number }
type StripPanOptions = { strip: number; bus: number; pan: number }
type BusButtonOptions = { bus: number; set: OnOff }
type BusLevelOptions = { bus: number; db: number }

export type ActionsSchema = {
	refresh: { options: Record<string, never> }
	strip_mute: { options: StripButtonOptions }
	strip_solo: { options: StripButtonOptions }
	strip_fader: { options: StripLevelOptions }
	strip_fader_step: { options: StripLevelOptions }
	strip_pan: { options: StripPanOptions }
	strip_pan_step: { options: StripPanOptions }
	bus_master: { options: BusLevelOptions }
	bus_master_step: { options: BusLevelOptions }
	bus_mute: { options: BusButtonOptions }
	bus_dim: { options: BusButtonOptions }
	bus_mono: { options: BusButtonOptions }
	bus_ref: { options: { bus: number } }
	bus_soundid: { options: { bus: number; profile: number; set: OnOff } }
	cue_to_monitors: { options: BusButtonOptions }
	monitors_to_cue: { options: BusButtonOptions }
	monitors_to_cue_all: { options: { set: OnOff } }
	identify: { options: { set: OnOff } }
	meter_reset_peaks: { options: Record<string, never> }
	input_select: { options: { step: SelectStep } }
	preamp_mode: { options: { preamp: number; mode: number } }
	preamp_gain: { options: { preamp: number; db: number } }
	preamp_gain_step: { options: { preamp: number; db: number } }
	preamp_48v: { options: PreampSwitchOptions }
	preamp_phase: { options: PreampSwitchOptions }
	preamp_cut: { options: PreampSwitchOptions }
	preamp_lock: { options: PreampSwitchOptions }
	preamp_lowcut: { options: PreampSwitchOptions }
	preamp_pad: { options: { preamp: number; pad: PadMode } }
	talk_cue: { options: BusButtonOptions }
	talk_all: { options: { set: OnOff } }
	talk_input: { options: { strip: number } }
	talk_cue_button: { options: { bus: number } & TalkButtonOptions }
	talk_all_button: { options: TalkButtonOptions }
	snap_recall: { options: { snap: string; strip: number } }
	eq_on: { options: ChannelSwitchOptions }
	eq_link: { options: ChannelSwitchOptions }
	eq_band_in: { options: EqBandOptions & { set: OnOff } }
	eq_band_type: { options: EqBandOptions & { type: number } }
	eq_band: { options: EqValueOptions }
	eq_band_step: { options: EqValueOptions }
	dyn_on: { options: ChannelSwitchOptions }
	dyn_link: { options: ChannelSwitchOptions }
	dyn_makeup: { options: { strip: number; db: number } }
	dyn_makeup_step: { options: { strip: number; db: number } }
	dyn_auto_makeup: { options: ChannelSwitchOptions }
	dyn_key: { options: { strip: number; key: number } }
	bus_eq_on: { options: BusButtonOptions }
	bus_eq_band_in: { options: BusEqBandOptions & { set: OnOff } }
	bus_eq_band_type: { options: BusEqBandOptions & { type: number } }
	bus_eq_band: { options: BusEqValueOptions }
	bus_eq_band_step: { options: BusEqValueOptions }
	bus_eq_bands: { options: { bus: number; change: 'add' | 'remove' } }
	bus_dyn_on: { options: BusButtonOptions }
	bus_dyn_makeup: { options: BusLevelOptions }
	bus_dyn_makeup_step: { options: BusLevelOptions }
	bus_dyn_auto_makeup: { options: BusButtonOptions }
} & { [K in `dyn_${UiBand}_in`]: { options: ChannelSwitchOptions } } & {
	[K in `dyn_${UiBand}` | `dyn_${UiBand}_step`]: { options: DynValueOptions }
} & { [K in `bus_dyn_${UiBand}_in`]: { options: BusButtonOptions } } & {
	[K in `bus_dyn_${UiBand}` | `bus_dyn_${UiBand}_step`]: { options: BusDynValueOptions }
}

/** The dynamics bands the web UI has buttons for (no expander) */
type UiBand = Exclude<DynBand, 'exp'>

type ChannelSwitchOptions = { strip: number; set: OnOff }
type EqBandOptions = { strip: number; band: number }
type EqValues = { param: EqParam; freq: number; gain: number; q: number }
type EqValueOptions = EqBandOptions & EqValues
type BusEqBandOptions = { bus: number; band: number }
type BusEqValueOptions = BusEqBandOptions & EqValues
type DynValues = {
	param: DynParam
	threshold: number
	ratio: number
	attack: number
	release: number
}
type DynValueOptions = { strip: number } & DynValues
type BusDynValueOptions = { bus: number } & DynValues

type TalkButtonOptions = { event: TalkEvent; hold: number }

type PreampSwitchOptions = { preamp: number; set: OnOff }

const PAD_MODES: DropdownChoice<PadMode>[] = [
	{ id: 'lift', label: 'Boost' },
	{ id: 'off', label: 'Off' },
	{ id: 'pad', label: 'Pad' },
]

const ON_OFF: DropdownChoice<OnOff>[] = [
	{ id: 'toggle', label: 'Toggle' },
	{ id: 'on', label: 'On' },
	{ id: 'off', label: 'Off' },
]

const TALK_EVENTS: DropdownChoice<TalkEvent>[] = [
	{ id: 'press', label: 'Pressed' },
	{ id: 'release', label: 'Released' },
]

const TALK_BUTTON = [
	{ type: 'dropdown', id: 'event', label: 'Key', choices: TALK_EVENTS, default: 'press' } as const,
	{
		type: 'number',
		clampValues: true,
		id: 'hold',
		label: 'Held at least this long, talk only while held (ms)',
		default: DEFAULT_HOLD_MS,
		min: 100,
		max: 5000,
	} as const,
]

const DYN_BAND_LIST = DYN_UI_BANDS as UiBand[]
const DYN_PARAM_LABELS: Record<DynParam, string> = {
	threshold: 'Threshold',
	ratio: 'Ratio',
	attack: 'Attack',
	release: 'Release',
}
const EQ_BAND_OPTION = {
	type: 'dropdown',
	id: 'band',
	label: 'Band',
	choices: Array.from({ length: EQ_BANDS }, (_, i) => ({ id: i + 1, label: `Band ${i + 1}` })),
	default: 1,
} as const
const BUS_EQ_BAND_OPTION = {
	...EQ_BAND_OPTION,
	choices: Array.from({ length: EQ_MAX_BANDS }, (_, i) => ({ id: i + 1, label: `Band ${i + 1}` })),
} as const
const EQ_TYPE_OPTION = {
	type: 'dropdown',
	id: 'type',
	label: 'Type',
	choices: EQ_TYPES.map((label, id) => ({ id, label })),
	default: 2,
} as const
const EQ_PARAM_OPTION = {
	type: 'dropdown',
	id: 'param',
	label: 'Setting',
	choices: [
		{ id: 'freq', label: 'Frequency' },
		{ id: 'gain', label: 'Gain' },
		{ id: 'q', label: 'Q' },
	] as DropdownChoice<EqParam>[],
	default: 'freq',
	disableAutoExpression: true, // the value fields' visibility depends on it
} as const
const shownFor = (param: string) => `$(options:param) == '${param}'`

const LEVEL = { label: 'Level (dB)', default: 0, min: -144.5, max: 6 }
const LEVEL_STEP = { label: 'Step (dB)', default: 1, min: -150, max: 150 }

export function UpdateActions(self: ModuleInstance): void {
	const model = self.anubis?.model ?? null
	/** The state now: `model` is from when these definitions were made */
	const current = () => self.anubis?.model ?? null
	const stripsWhere = (has: (id: number) => boolean | undefined) => stripChoices(model).filter((c) => has(c.id))
	// "Selected input" first, for keys that act on whichever input ▲ / ▼ chose
	const withSelected = (choices: DropdownChoice<number>[]) =>
		model ? [{ id: SELECTED_INPUT, label: 'Selected input (▲ / ▼)' }, ...choices] : choices
	// Talk and cue return strips have no mute or solo buttons
	const buttonStrips = stripsWhere((id) => model?.strip(id)?.hasMuteSolo)
	// Talk, monitor return and cue return strips have no fader
	const faderStrips = stripsWhere((id) => model?.strip(id)?.hasFader)
	// A linked pair shown as one strip has no pan
	const panStrips = stripsWhere((id) => model?.strip(id)?.collapsedLink === false)
	const busses = busChoices(model)
	const panBusses = busses.filter((b) => model?.bus(b.id)?.panEditable)
	const monitorBusses = busses.filter((b) => model?.bus(b.id)?.monitors)
	const talkBusses = busses.filter((b) => model?.bus(b.id)?.hasTalk)
	const soundIdBusses = busses.filter((b) => model?.bus(b.id)?.hasSoundId)
	const cueToMonitorBusses = busses.filter(
		(b) => model?.bus(b.id)?.hasCueToMonitors && model.cueReturnStrip(b.id) !== undefined,
	)
	const profiles = soundIdChoices(model)
	// Music input and talk mic strips shown on MIXER or MIXER-ALT
	const talkStrips = stripsWhere((id) => {
		const strip = model?.strip(id)
		return strip?.canTalk && [...strip.sends.values()].some((s) => s.visible && model?.bus(s.bus)?.type === 1)
	})
	const preampsWith = (capability: string) =>
		preampChoices(model).filter((c) => model?.preamp(c.id)?.capabilities[capability] === true)
	const preamps = preampChoices(model)
	const snaps = snapChoices(model)
	const snapStrips = snapStripChoices(model)
	// allowCustom on the id lists: they are empty until the Anubis's state
	// has been read, and Companion checks saved buttons against them at
	// start-up. Every write is checked against the live state anyway.
	const preampOption = (choices: DropdownChoice<number>[]) =>
		({
			type: 'dropdown',
			id: 'preamp',
			label: 'Preamp',
			choices,
			default: choices[0]?.id ?? 0,
			allowCustom: true,
		}) as const
	const preampSwitchAction = (which: PreampSwitch, name: string, label: string, choices: DropdownChoice<number>[]) => ({
		name,
		options: [preampOption(choices), onOffOption(label)],
		callback: async ({ options: o }: { options: PreampSwitchOptions }) => {
			await self.write((m) => preampSwitch(m, Number(o.preamp), which, o.set))
		},
	})

	const stripOption = (choices: DropdownChoice<number>[]) =>
		({
			type: 'dropdown',
			id: 'strip',
			label: 'Strip',
			choices,
			default: choices[0]?.id ?? 0,
			allowCustom: true,
		}) as const
	const busOption = (choices: DropdownChoice<number>[]) =>
		({ type: 'dropdown', id: 'bus', label: 'Bus', choices, default: choices[0]?.id ?? 0, allowCustom: true }) as const
	const onOffOption = (label: string) =>
		({ type: 'dropdown', id: 'set', label, choices: ON_OFF, default: 'toggle' }) as const
	const dbOption = (db: typeof LEVEL) => ({ type: 'number', clampValues: true, id: 'db', step: 0.1, ...db }) as const
	const panOption = (pan: { label: string; default: number; min: number; max: number }) =>
		({ type: 'number', clampValues: true, id: 'pan', step: 1, ...pan }) as const

	// A channel's EQ and dynamics, as its effect section in the web UI: music
	// and DAW inputs, a linked pair by its first strip
	const channel = () => stripOption(withSelected(snapStrips))
	const keyChoices = [{ id: -1, label: 'None' }, ...snapStrips]
	const dynValueOptions = (
		b: DynBand,
		step: boolean,
		target: ReturnType<typeof stripOption> | ReturnType<typeof busOption> = channel(),
	) => {
		const r = DYN_RANGES[b]
		const params = (Object.keys(DYN_PARAM_LABELS) as DynParam[]).filter((p) => r[p])
		const field = (param: DynParam, label: string, o: { default: number; min: number; max: number; step: number }) =>
			({ type: 'number', clampValues: true, id: param, label, isVisibleExpression: shownFor(param), ...o }) as const
		return [
			target,
			{
				type: 'dropdown',
				id: 'param',
				label: 'Setting',
				choices: params.map((p) => ({ id: p, label: DYN_PARAM_LABELS[p] })),
				default: 'threshold',
				disableAutoExpression: true, // the value fields' visibility depends on it
			} as const,
			step
				? field('threshold', 'Step (dB)', { default: 1, min: -144, max: 144, step: 0.1 })
				: field('threshold', 'Threshold (dB)', { default: -20, min: r.threshold!.min / 10, max: 0, step: 0.1 }),
			...(r.ratio
				? [
						step
							? field('ratio', 'Step (knob steps)', { default: 1, min: -100, max: 100, step: 1 })
							: field('ratio', 'Ratio (n of n:1)', {
									default: Math.max(1, r.ratio.min),
									min: Math.ceil(r.ratio.min * 10) / 10,
									max: r.ratio.max,
									step: 0.1,
								}),
					]
				: []),
			step
				? field('attack', 'Step (knob steps)', { default: 1, min: -100, max: 100, step: 1 })
				: field('attack', 'Attack (ms)', { default: 10, min: 0.1, max: 200, step: 0.1 }),
			step
				? field('release', 'Step (knob steps)', { default: 1, min: -100, max: 100, step: 1 })
				: field('release', 'Release (ms)', { default: 200, min: r.release!.min / 1000, max: 2000, step: 1 }),
		]
	}
	const eqValueOptions = (step: boolean) =>
		[
			channel(),
			EQ_BAND_OPTION,
			EQ_PARAM_OPTION,
			step
				? {
						type: 'number',
						clampValues: true,
						id: 'freq',
						label: 'Step (knob steps)',
						default: 1,
						min: -100,
						max: 100,
						step: 1,
						isVisibleExpression: shownFor('freq'),
					}
				: {
						type: 'number',
						clampValues: true,
						id: 'freq',
						label: 'Frequency (Hz)',
						default: 1000,
						min: 20,
						max: 20000,
						step: 1,
						isVisibleExpression: shownFor('freq'),
					},
			step
				? {
						type: 'number',
						clampValues: true,
						id: 'gain',
						label: 'Step (dB)',
						default: 0.5,
						min: -48,
						max: 48,
						step: 0.1,
						isVisibleExpression: shownFor('gain'),
					}
				: {
						type: 'number',
						clampValues: true,
						id: 'gain',
						label: 'Gain (dB)',
						default: 0,
						min: -24,
						max: 24,
						step: 0.1,
						isVisibleExpression: shownFor('gain'),
					},
			step
				? {
						type: 'number',
						clampValues: true,
						id: 'q',
						label: 'Step (knob steps)',
						default: 1,
						min: -100,
						max: 100,
						step: 1,
						isVisibleExpression: shownFor('q'),
					}
				: {
						type: 'number',
						clampValues: true,
						id: 'q',
						label: 'Q',
						default: 10,
						min: 1,
						max: 100,
						step: 1,
						isVisibleExpression: shownFor('q'),
					},
		] as const
	// "Learn" fills an action's value in from the Anubis: only that option, so
	// expressions in the others are kept. Undefined: nothing to learn.
	const learned = (id: string, value: SettingValue | undefined) =>
		typeof value === 'number' ? { [id]: value } : undefined
	const learnChannel = (strip: unknown, what: string, id: string) => {
		const m = current()
		return m ? learned(id, channelSetting(m, self.strip(m, strip), what)) : undefined
	}
	const learnBus = (bus: unknown, what: string, id: string) => {
		const m = current()
		return m ? learned(id, busSetting(m, Number(bus), what)) : undefined
	}
	const learnType = (type: SettingValue | undefined) => {
		const index = EQ_TYPES.findIndex((t) => t === type)
		return index === -1 ? undefined : { type: index }
	}
	const sendOf = (o: { strip: unknown; bus: unknown }) => {
		const m = current()
		return m?.strip(self.strip(m, o.strip))?.sends.get(Number(o.bus))
	}
	const tenths = (value: number | undefined) => (value === undefined ? undefined : value / 10)
	const dynValue = (o: DynValues) => Number(o[o.param])
	const eqValue = (o: EqValues) => Number(o[o.param])
	// A bus's EQ: every bus has one; MIXER, MIXER-ALT and the cue buses can have up to 12 bands
	const busEqActions = () => {
		const eqBusses = busses.filter((b) => model?.busEq(b.id))
		const moreBandBusses = eqBusses.filter((b) => model?.busEq(b.id)?.moreBands)
		const busEqValueOptions = (step: boolean) => [
			busOption(eqBusses),
			BUS_EQ_BAND_OPTION,
			...eqValueOptions(step).slice(2),
		]
		return {
			bus_eq_on: {
				name: 'Bus EQ: on/off',
				description:
					"Turns a bus's EQ on or off, as the section's on button does. Turning it on needs two free EQs on the mixer",
				options: [busOption(eqBusses), onOffOption('On')],
				callback: async ({ options: o }: { options: BusButtonOptions }) => {
					await self.write((m) => busEqOn(m, Number(o.bus), o.set))
				},
			},
			bus_eq_band_in: {
				name: 'Bus EQ: band in/out',
				description:
					"Puts one of a bus's EQ bands (1–12, as many as it has) in or out. Only while the EQ is on, as in the web UI",
				options: [busOption(eqBusses), BUS_EQ_BAND_OPTION, onOffOption('In')],
				callback: async ({ options: o }: { options: BusEqBandOptions & { set: OnOff } }) => {
					await self.write((m) => busEqBandOn(m, Number(o.bus), Number(o.band), o.set))
				},
			},
			bus_eq_band_type: {
				name: 'Bus EQ: band type',
				description: 'Sets a bus EQ band to low cut, low shelf, peak, high shelf or high cut. Only while the EQ is on',
				options: [busOption(eqBusses), BUS_EQ_BAND_OPTION, EQ_TYPE_OPTION],
				callback: async ({ options: o }: { options: BusEqBandOptions & { type: number } }) => {
					await self.write((m) => busEqBandType(m, Number(o.bus), Number(o.band), Number(o.type)))
				},
				learn: ({ options: o }: { options: BusEqBandOptions & { type: number } }) => {
					const m = current()
					return m ? learnType(busSetting(m, Number(o.bus), `eq${o.band}_type`)) : undefined
				},
			},
			bus_eq_band: {
				name: 'Bus EQ: band frequency, gain or Q',
				description:
					"Sets a bus EQ band's frequency (20–20000 Hz), gain (±24 dB; not on a cut) or Q (1–100; peak bands only), as its knobs send them. Only while the EQ is on",
				options: busEqValueOptions(false),
				callback: async ({ options: o }: { options: BusEqValueOptions }) => {
					await self.write((m) => busEqBandParam(m, Number(o.bus), Number(o.band), o.param, { to: eqValue(o) }))
				},
				learn: ({ options: o }: { options: BusEqValueOptions }) => learnBus(o.bus, `eq${o.band}_${o.param}`, o.param),
			},
			bus_eq_band_step: {
				name: 'Bus EQ: band frequency, gain or Q up or down',
				description:
					"Moves a bus EQ band's frequency or Q in steps along the web UI knob's log scale (100 for its whole travel), or its gain in dB; negative for down. Only while the EQ is on",
				options: busEqValueOptions(true),
				callback: async ({ options: o }: { options: BusEqValueOptions }) => {
					await self.write((m) => busEqBandParam(m, Number(o.bus), Number(o.band), o.param, { by: eqValue(o) }))
				},
			},
			bus_eq_bands: {
				name: 'Bus EQ: add or remove bands',
				description:
					"Adds four bands to a bus's EQ (up to 12: flat peaks, as ADD BANDS does) or removes its last four (down to 4). MIXER, MIXER-ALT and the cue buses only, while the EQ is on",
				options: [
					busOption(moreBandBusses),
					{
						type: 'dropdown',
						id: 'change',
						label: 'Change',
						choices: [
							{ id: 'add', label: 'Add four bands' },
							{ id: 'remove', label: 'Remove the last four bands' },
						],
						default: 'add',
					} as const,
				],
				callback: async ({ options: o }: { options: { bus: number; change: 'add' | 'remove' } }) => {
					await self.write((m) => busEqBands(m, Number(o.bus), o.change))
				},
			},
		}
	}
	// A bus's dynamics: the buses the web UI has BUS DYNAMICS for, and the DYNAMICS bus (always on)
	const busDynActions = () => {
		const dynBusses = busses.filter((b) => model?.busDynamics(b.id))
		const switchableBusses = dynBusses.filter((b) => !model?.busDynamics(b.id)?.alwaysOn)
		const bus = () => busOption(dynBusses)
		const bands = Object.fromEntries(
			DYN_BAND_LIST.flatMap((b) => {
				const name = `Bus Dynamics (${DYN_BAND_NAMES[b]})`
				const word = DYN_BAND_NAMES[b].toLowerCase()
				const settings = DYN_RANGES[b].ratio ? 'threshold, ratio, attack or release' : 'threshold, attack or release'
				return [
					[
						`bus_dyn_${b}_in`,
						{
							name: `${name}: in/out`,
							description: `Puts a bus's ${word} in or out (the band's bypass). Only while the bus's dynamics are on, as in the web UI`,
							options: [bus(), onOffOption('In')],
							callback: async ({ options: o }: { options: BusButtonOptions }) => {
								await self.write((m) => busDynBandOn(m, Number(o.bus), b, o.set))
							},
						},
					],
					[
						`bus_dyn_${b}`,
						{
							name: `${name}: ${settings}`,
							description: `Sets a bus's ${word} ${settings}, within the web UI's range. Only while the dynamics are on (ratio, attack and release: while the ${word} is in)`,
							options: dynValueOptions(b, false, bus()),
							callback: async ({ options: o }: { options: BusDynValueOptions }) => {
								await self.write((m) => busDynParam(m, Number(o.bus), b, o.param, { to: dynValue(o) }))
							},
							learn: ({ options: o }: { options: BusDynValueOptions }) => learnBus(o.bus, `${b}_${o.param}`, o.param),
						},
					],
					[
						`bus_dyn_${b}_step`,
						{
							name: `${name}: ${settings} up or down`,
							description: `Moves a bus's ${word} ${settings} (negative for down: threshold in dB; ratio, attack and release in steps along the web UI knob's log scale, 100 for its whole travel)`,
							options: dynValueOptions(b, true, bus()),
							callback: async ({ options: o }: { options: BusDynValueOptions }) => {
								await self.write((m) => busDynParam(m, Number(o.bus), b, o.param, { by: dynValue(o) }))
							},
						},
					],
				]
			}),
		)
		return {
			bus_dyn_on: {
				name: 'Bus Dynamics (Global): on/off',
				description:
					"Turns a bus's dynamics on or off, as the section's on button does. Turning them on needs two free dynamics on the mixer. Not the DYNAMICS bus: its dynamics are always on",
				options: [busOption(switchableBusses), onOffOption('On')],
				callback: async ({ options: o }: { options: BusButtonOptions }) => {
					await self.write((m) => busDynOn(m, Number(o.bus), o.set))
				},
			},
			bus_dyn_makeup: {
				name: 'Bus Dynamics (Global): makeup gain',
				description: "Sets a bus's makeup gain (−36 to +36 dB). Only while its dynamics are on, as in the web UI",
				options: [
					bus(),
					{
						type: 'number',
						clampValues: true,
						id: 'db',
						label: 'Makeup (dB)',
						default: 0,
						min: -36,
						max: 36,
						step: 0.1,
					} as const,
				],
				callback: async ({ options: o }: { options: BusLevelOptions }) => {
					await self.write((m) => busDynMakeup(m, Number(o.bus), { to: Number(o.db) }))
				},
				learn: ({ options: o }: { options: BusLevelOptions }) => learnBus(o.bus, 'makeup', 'db'),
			},
			bus_dyn_makeup_step: {
				name: 'Bus Dynamics (Global): makeup gain up or down',
				description: "Moves a bus's makeup gain by a number of dB (negative for down), within −36…+36 dB",
				options: [
					bus(),
					{
						type: 'number',
						clampValues: true,
						id: 'db',
						label: 'Step (dB)',
						default: 1,
						min: -72,
						max: 72,
						step: 0.1,
					} as const,
				],
				callback: async ({ options: o }: { options: BusLevelOptions }) => {
					await self.write((m) => busDynMakeup(m, Number(o.bus), { by: Number(o.db) }))
				},
			},
			bus_dyn_auto_makeup: {
				name: 'Bus Dynamics (Global): auto makeup on/off',
				description:
					'Turns automatic makeup on or off for a bus: the Anubis then sets the makeup gain itself. Only while the dynamics are on',
				options: [bus(), onOffOption('On')],
				callback: async ({ options: o }: { options: BusButtonOptions }) => {
					await self.write((m) => busDynAutoMakeup(m, Number(o.bus), o.set))
				},
			},
			...bands,
		}
	}
	const processingActions = () => {
		const bands = Object.fromEntries(
			DYN_BAND_LIST.flatMap((b) => {
				const name = `Dynamics (${DYN_BAND_NAMES[b]})`
				const settings = DYN_RANGES[b].ratio ? 'threshold, ratio, attack or release' : 'threshold, attack or release'
				return [
					[
						`dyn_${b}_in`,
						{
							name: `${name}: in/out`,
							description: `Puts a channel's ${DYN_BAND_NAMES[b].toLowerCase()} in or out (the band's bypass). It only acts while the channel's dynamics are on`,
							options: [channel(), onOffOption('In')],
							callback: async ({ options: o }: { options: ChannelSwitchOptions }) => {
								await self.write((m) => dynamicsBandOn(m, self.strip(m, o.strip), b, o.set))
							},
						},
					],
					[
						`dyn_${b}`,
						{
							name: `${name}: ${settings}`,
							description: `Sets a channel's ${DYN_BAND_NAMES[b].toLowerCase()} ${settings}, within the web UI's range`,
							options: dynValueOptions(b, false),
							callback: async ({ options: o }: { options: DynValueOptions }) => {
								await self.write((m) => dynamicsParam(m, self.strip(m, o.strip), b, o.param, { to: dynValue(o) }))
							},
							learn: ({ options: o }: { options: DynValueOptions }) =>
								learnChannel(o.strip, `${b}_${o.param}`, o.param),
						},
					],
					[
						`dyn_${b}_step`,
						{
							name: `${name}: ${settings} up or down`,
							description: `Moves a channel's ${DYN_BAND_NAMES[b].toLowerCase()} ${settings} (negative for down: threshold in dB; ratio, attack and release in steps along the web UI knob's log scale, 100 for its whole travel)`,
							options: dynValueOptions(b, true),
							callback: async ({ options: o }: { options: DynValueOptions }) => {
								await self.write((m) => dynamicsParam(m, self.strip(m, o.strip), b, o.param, { by: dynValue(o) }))
							},
						},
					],
				]
			}),
		)
		return {
			eq_on: {
				name: 'EQ: on/off',
				description:
					"Turns a channel's EQ on or off, as the section's on button does. A linked pair: both sides. Turning it on needs free EQ on the mixer",
				options: [channel(), onOffOption('On')],
				callback: async ({ options: o }: { options: ChannelSwitchOptions }) => {
					await self.write((m) => channelSection(m, self.strip(m, o.strip), 'eq', o.set))
				},
			},
			eq_link: {
				name: 'EQ: link (linked pair)',
				description: "Links a linked pair's EQ (one EQ for both sides), as the section's link button does",
				options: [channel(), onOffOption('Linked')],
				callback: async ({ options: o }: { options: ChannelSwitchOptions }) => {
					await self.write((m) => sectionLink(m, self.strip(m, o.strip), 'eq', o.set))
				},
			},
			eq_band_in: {
				name: 'EQ: band in/out',
				description: "Puts one of a channel's four EQ bands in or out (the band's bypass)",
				options: [channel(), EQ_BAND_OPTION, onOffOption('In')],
				callback: async ({ options: o }: { options: EqBandOptions & { set: OnOff } }) => {
					await self.write((m) => eqBandOn(m, self.strip(m, o.strip), Number(o.band), o.set))
				},
			},
			eq_band_type: {
				name: 'EQ: band type',
				description: 'Sets an EQ band to low cut, low shelf, peak, high shelf or high cut',
				options: [channel(), EQ_BAND_OPTION, EQ_TYPE_OPTION],
				callback: async ({ options: o }: { options: EqBandOptions & { type: number } }) => {
					await self.write((m) => eqBandType(m, self.strip(m, o.strip), Number(o.band), Number(o.type)))
				},
				learn: ({ options: o }: { options: EqBandOptions & { type: number } }) => {
					const m = current()
					return m ? learnType(channelSetting(m, self.strip(m, o.strip), `eq${o.band}_type`)) : undefined
				},
			},
			eq_band: {
				name: 'EQ: band frequency, gain or Q',
				description: "Sets an EQ band's frequency (20–20000 Hz), gain (±24 dB) or Q (1–100), as its knobs send them",
				options: eqValueOptions(false),
				callback: async ({ options: o }: { options: EqValueOptions }) => {
					await self.write((m) => eqBandParam(m, self.strip(m, o.strip), Number(o.band), o.param, { to: eqValue(o) }))
				},
				learn: ({ options: o }: { options: EqValueOptions }) =>
					learnChannel(o.strip, `eq${o.band}_${o.param}`, o.param),
			},
			eq_band_step: {
				name: 'EQ: band frequency, gain or Q up or down',
				description:
					"Moves an EQ band's frequency or Q in steps along the web UI knob's log scale (100 for its whole travel), or its gain in dB; negative for down",
				options: eqValueOptions(true),
				callback: async ({ options: o }: { options: EqValueOptions }) => {
					await self.write((m) => eqBandParam(m, self.strip(m, o.strip), Number(o.band), o.param, { by: eqValue(o) }))
				},
			},
			dyn_on: {
				name: 'Dynamics (Global): on/off',
				description:
					"Turns a channel's dynamics on or off, as the section's on button does. A linked pair: both sides. Turning them on needs free dynamics on the mixer",
				options: [channel(), onOffOption('On')],
				callback: async ({ options: o }: { options: ChannelSwitchOptions }) => {
					await self.write((m) => channelSection(m, self.strip(m, o.strip), 'dynamics', o.set))
				},
			},
			dyn_link: {
				name: 'Dynamics (Global): link (linked pair)',
				description: "Links a linked pair's dynamics (both sides react together), as the section's link button does",
				options: [channel(), onOffOption('Linked')],
				callback: async ({ options: o }: { options: ChannelSwitchOptions }) => {
					await self.write((m) => sectionLink(m, self.strip(m, o.strip), 'dynamics', o.set))
				},
			},
			dyn_makeup: {
				name: 'Dynamics (Global): makeup gain',
				description: "Sets a channel's makeup gain (−36 to +36 dB). Only while its dynamics are on, as in the web UI",
				options: [
					channel(),
					{
						type: 'number',
						clampValues: true,
						id: 'db',
						label: 'Makeup (dB)',
						default: 0,
						min: -36,
						max: 36,
						step: 0.1,
					} as const,
				],
				callback: async ({ options: o }: { options: { strip: number; db: number } }) => {
					await self.write((m) => dynamicsMakeup(m, self.strip(m, o.strip), { to: Number(o.db) }))
				},
				learn: ({ options: o }: { options: { strip: number; db: number } }) => learnChannel(o.strip, 'makeup', 'db'),
			},
			dyn_makeup_step: {
				name: 'Dynamics (Global): makeup gain up or down',
				description: "Moves a channel's makeup gain by a number of dB (negative for down), within −36…+36 dB",
				options: [
					channel(),
					{
						type: 'number',
						clampValues: true,
						id: 'db',
						label: 'Step (dB)',
						default: 1,
						min: -72,
						max: 72,
						step: 0.1,
					} as const,
				],
				callback: async ({ options: o }: { options: { strip: number; db: number } }) => {
					await self.write((m) => dynamicsMakeup(m, self.strip(m, o.strip), { by: Number(o.db) }))
				},
			},
			dyn_auto_makeup: {
				name: 'Dynamics (Global): auto makeup on/off',
				description:
					'Turns automatic makeup on or off: the Anubis then sets the makeup gain itself. Only while the dynamics are on',
				options: [channel(), onOffOption('On')],
				callback: async ({ options: o }: { options: ChannelSwitchOptions }) => {
					await self.write((m) => dynamicsAutoMakeup(m, self.strip(m, o.strip), o.set))
				},
			},
			dyn_key: {
				name: 'Dynamics (Global): key (sidechain) input',
				description:
					"Sets the input that drives a channel's dynamics, or none. As in the web UI, only inputs whose dynamics are on",
				options: [
					channel(),
					{
						type: 'dropdown',
						id: 'key',
						label: 'Key input',
						choices: keyChoices,
						default: -1,
						allowCustom: true,
					} as const,
				],
				callback: async ({ options: o }: { options: { strip: number; key: number } }) => {
					await self.write((m) => dynamicsSidechain(m, self.strip(m, o.strip), Number(o.key)))
				},
			},
			...bands,
		}
	}

	self.setActionDefinitions({
		refresh: {
			name: 'Read the Anubis state again',
			description: 'Reads the whole state from the Anubis. Sends nothing to the mixer.',
			options: [],
			callback: async () => {
				await self.anubis?.refresh()
			},
		},
		strip_mute: {
			name: 'Strip: mute',
			description: "Mutes or unmutes a strip on a bus, as the strip's mute button does",
			options: [stripOption(withSelected(buttonStrips)), busOption(busses), onOffOption('Mute')],
			callback: async ({ options: o }) => {
				await self.write((m) => stripMute(m, self.strip(m, o.strip), Number(o.bus), o.set))
			},
		},
		strip_solo: {
			name: 'Strip: solo',
			description: "Solos or unsolos a strip on a bus, as the strip's solo button does",
			options: [stripOption(withSelected(buttonStrips)), busOption(busses), onOffOption('Solo')],
			callback: async ({ options: o }) => {
				await self.write((m) => stripSolo(m, self.strip(m, o.strip), Number(o.bus), o.set))
			},
		},
		strip_fader: {
			name: 'Strip: fader level',
			description: "Sets a strip's fader on a bus, in dB (-144.5 is -inf, +6 the top), as the web UI's fader does",
			options: [stripOption(withSelected(faderStrips)), busOption(busses), dbOption(LEVEL)],
			callback: async ({ options: o }) => {
				await self.write((m) => stripFader(m, self.strip(m, o.strip), Number(o.bus), { to: Number(o.db) }))
			},
			learn: ({ options: o }) => learned('db', tenths(sendOf(o)?.faderGain)),
		},
		strip_fader_step: {
			name: 'Strip: fader up or down',
			description: "Moves a strip's fader on a bus by a number of dB (negative for down), within -inf to +6 dB",
			options: [stripOption(withSelected(faderStrips)), busOption(busses), dbOption(LEVEL_STEP)],
			callback: async ({ options: o }) => {
				await self.write((m) => stripFader(m, self.strip(m, o.strip), Number(o.bus), { by: Number(o.db) }))
			},
		},
		strip_pan: {
			name: 'Strip: pan',
			description:
				"Pans a strip, -100 (left) to 100 (right), as the web UI's pan control does. Only on buses whose pan isn't linked to the mix",
			options: [
				stripOption(withSelected(panStrips)),
				busOption(panBusses),
				panOption({ label: 'Pan (-100 left, 0 centre, 100 right)', default: 0, min: -100, max: 100 }),
			],
			callback: async ({ options: o }) => {
				await self.write((m) => stripPan(m, self.strip(m, o.strip), Number(o.bus), { to: Number(o.pan) }))
			},
			learn: ({ options: o }) => learned('pan', sendOf(o)?.pan),
		},
		strip_pan_step: {
			name: 'Strip: pan left or right',
			description: "Moves a strip's pan by a step (negative is to the left), within -100 to 100",
			options: [
				stripOption(withSelected(panStrips)),
				busOption(panBusses),
				panOption({ label: 'Step (negative is left)', default: 10, min: -200, max: 200 }),
			],
			callback: async ({ options: o }) => {
				await self.write((m) => stripPan(m, self.strip(m, o.strip), Number(o.bus), { by: Number(o.pan) }))
			},
		},
		bus_master: {
			name: 'Bus: master level',
			description: "Sets a bus's master fader, in dB (-144.5 is -inf, +6 the top)",
			options: [busOption(busses), dbOption(LEVEL)],
			callback: async ({ options: o }) => {
				await self.write((m) => busMaster(m, Number(o.bus), { to: Number(o.db) }))
			},
			learn: ({ options: o }) => learned('db', tenths(current()?.bus(Number(o.bus))?.masterGain)),
		},
		bus_master_step: {
			name: 'Bus: master up or down',
			description: "Moves a bus's master fader by a number of dB (negative for down), within -inf to +6 dB",
			options: [busOption(busses), dbOption(LEVEL_STEP)],
			callback: async ({ options: o }) => {
				await self.write((m) => busMaster(m, Number(o.bus), { by: Number(o.db) }))
			},
		},
		bus_mute: {
			name: 'Bus: mute',
			description: 'Mutes or unmutes a bus. The MIXER bus mute is the main mute in the web UI',
			options: [busOption(busses), onOffOption('Mute')],
			callback: async ({ options: o }) => {
				await self.write((m) => busButton(m, Number(o.bus), 'mute', o.set))
			},
		},
		bus_dim: {
			name: 'Bus: dim',
			description: 'Dims a monitor bus (MIXER, MIXER-ALT, or a cue bus following the mix)',
			options: [busOption(monitorBusses), onOffOption('Dim')],
			callback: async ({ options: o }) => {
				await self.write((m) => busButton(m, Number(o.bus), 'dim', o.set))
			},
		},
		bus_mono: {
			name: 'Bus: mono',
			description: "Switches a monitor bus to mono (the web UI's Mono button)",
			options: [busOption(monitorBusses), onOffOption('Mono')],
			callback: async ({ options: o }) => {
				await self.write((m) => busButton(m, Number(o.bus), 'mono', o.set))
			},
		},
		bus_ref: {
			name: 'Bus: reference level',
			description: "Puts a bus's master at its reference level, as double-clicking the master fader does",
			options: [busOption(busses)],
			callback: async ({ options: o }) => {
				await self.write((m) => busRef(m, Number(o.bus)))
			},
		},
		preamp_mode: {
			name: 'Preamp: input type',
			description: 'Sets a preamp to mic, line or instrument, where it has that input',
			options: [
				preampOption(preamps),
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Input type',
					choices: INPUT_MODES.map((label, id) => ({ id, label })),
					default: 0,
				},
			],
			callback: async ({ options: o }) => {
				await self.write((m) => preampMode(m, Number(o.preamp), Number(o.mode)))
			},
			learn: ({ options: o }) => learned('mode', current()?.preamp(Number(o.preamp))?.mode),
		},
		preamp_gain: {
			name: 'Preamp: gain',
			description:
				"Sets a preamp's gain for its current input type, in dB, rounded to 0.5 dB like the Anubis's gain entry and kept in the preamp's range",
			options: [
				preampOption(preamps),
				{ type: 'number', clampValues: true, id: 'db', label: 'Gain (dB)', default: 0, min: -100, max: 100, step: 0.5 },
			],
			callback: async ({ options: o }) => {
				await self.write((m) => preampGain(m, Number(o.preamp), { to: Number(o.db) }))
			},
			learn: ({ options: o }) => learned('db', tenths(current()?.preamp(Number(o.preamp))?.gain)),
		},
		preamp_gain_step: {
			name: 'Preamp: gain up or down',
			description: "Moves a preamp's gain by a number of dB (negative for down), within the preamp's range",
			options: [
				preampOption(preamps),
				{ type: 'number', clampValues: true, id: 'db', label: 'Step (dB)', default: 1, min: -100, max: 100, step: 0.1 },
			],
			callback: async ({ options: o }) => {
				await self.write((m) => preampGain(m, Number(o.preamp), { by: Number(o.db) }))
			},
		},
		preamp_48v: {
			...preampSwitchAction('phantom', 'Preamp: 48 V', '48 V', preampsWith('48V')),
			description: 'Phantom power, on preamps that have it, when set to Mic',
		},
		preamp_phase: preampSwitchAction('phase', 'Preamp: phase invert', 'Phase invert', preampsWith('phase')),
		preamp_cut: preampSwitchAction('cut', 'Preamp: cut', 'Cut', preampsWith('cut')),
		preamp_lock: {
			...preampSwitchAction('lock', 'Preamp: lock', 'Lock', preampsWith('lock')),
			description:
				"Locks a preamp's settings, as its lock button does; a locked preamp refuses every other preamp action",
		},
		preamp_lowcut: {
			name: 'Preamp: low cut',
			description: "Turns a preamp's low cut filter on or off, at the frequency the preamp offers",
			options: [preampOption(preampsWith('lowCut')), onOffOption('Low cut')],
			callback: async ({ options: o }) => {
				await self.write((m) => preampLowCut(m, Number(o.preamp), o.set))
			},
		},
		preamp_pad: {
			name: 'Preamp: pad / boost',
			description: "Sets a mic preamp's pad/boost selector, on preamps that have it",
			options: [
				preampOption(preampsWith('pad')),
				{ type: 'dropdown', id: 'pad', label: 'Setting', choices: PAD_MODES, default: 'off' },
			],
			callback: async ({ options: o }) => {
				await self.write((m) => preampPad(m, Number(o.preamp), o.pad))
			},
		},
		talk_cue: {
			name: 'Talkback: talk to a cue bus',
			description:
				'Talkback to a cue bus with its own mix, as its TALK button does. For a button that talks while held, use On when pressed and Off when released',
			options: [busOption(talkBusses), onOffOption('Talk')],
			callback: async ({ options: o }) => {
				await self.talk(Number(o.bus), () => o.set, o.set === 'off')
			},
		},
		talk_all: {
			name: 'Talkback: talk to all cue buses',
			description:
				'TALK ALL: every cue bus with its own mix. Toggle turns them all off if any cue bus is being talked to, else all on',
			options: [onOffOption('Talk')],
			callback: async ({ options: o }) => {
				await self.talk('all', () => o.set, o.set === 'off')
			},
		},
		bus_soundid: {
			name: 'Bus: SoundID',
			description:
				'SoundID Reference on a monitor or cue bus, as SOUNDID REFERENCE in its menu: on with a profile, off, or toggle (off if the bus already uses that profile). Turning it on needs 10 free EQs on the mixer',
			options: [
				busOption(soundIdBusses),
				{
					type: 'dropdown',
					id: 'profile',
					label: 'Profile',
					choices: profiles,
					default: profiles[0]?.id ?? 0,
					allowCustom: true,
				},
				onOffOption('SoundID'),
			],
			callback: async ({ options: o }) => {
				await self.write((m) => busSoundId(m, Number(o.bus), Number(o.profile), o.set))
			},
		},
		cue_to_monitors: {
			name: 'Cue bus: C > M (listen on the monitors)',
			description:
				"Puts a cue bus with its own mix on the monitors, as its C > M button does; one cue bus at a time. Toggle takes it off when it's already on",
			options: [busOption(cueToMonitorBusses), onOffOption('C > M')],
			callback: async ({ options: o }) => {
				await self.write((m) => cueToMonitors(m, Number(o.bus), o.set))
			},
		},
		monitors_to_cue: {
			name: 'Cue bus: M > C (send the monitor mix to it)',
			description:
				'Sends the monitor mix to a cue bus with its own mix, as the M > C button on its return strip does. Turning it on takes that cue bus off the monitors if C > M had put it there',
			options: [busOption(cueToMonitorBusses), onOffOption('M > C')],
			callback: async ({ options: o }) => {
				await self.write((m) => monitorsToCue(m, Number(o.bus), o.set))
			},
		},
		monitors_to_cue_all: {
			name: 'Cue bus: M > C ALL',
			description:
				'M > C on every cue bus with its own mix. Toggle turns them all off if any has M > C on (M > C CLEAR), else all on',
			options: [onOffOption('M > C')],
			callback: async ({ options: o }) => {
				await self.write((m) => monitorsToCueAll(m, o.set), { together: true })
			},
		},
		identify: {
			name: 'Anubis: identify',
			description: "Makes the Anubis show itself, as the web UI's Identify me switch does",
			options: [onOffOption('Identify')],
			callback: async ({ options: o }) => {
				await self.write((m) => identify(m, o.set))
			},
		},
		meter_reset_peaks: {
			name: 'Meters: reset peaks',
			description:
				'Starts every peak hold and clip indicator again, on every button of this connection. Nothing is sent to the Anubis',
			options: [],
			callback: () => {
				self.resetMeterPeaks()
			},
		},
		input_select: {
			name: 'Selected input: step',
			description:
				"Selects the next or previous connected input, in the Anubis's on-screen order, wrapping round (or the first or last). Strip actions and feedbacks set to Selected input then act on it. Nothing is sent to the Anubis",
			options: [
				{
					type: 'dropdown',
					id: 'step',
					label: 'Select',
					choices: [
						{ id: 'next', label: 'Next' },
						{ id: 'previous', label: 'Previous' },
						{ id: 'first', label: 'First' },
						{ id: 'last', label: 'Last' },
					],
					default: 'next',
				},
			],
			callback: ({ options: o }) => {
				self.selectInput(o.step)
			},
		},
		talk_cue_button: {
			name: 'Talkback: TALK key for a cue bus (tap or hold)',
			description:
				'Use when pressed and again when released. A tap turns talkback on, or off when it is on; held, it talks until the key is let go',
			options: [busOption(talkBusses), ...TALK_BUTTON],
			callback: async ({ options: o }) => {
				const busId = Number(o.bus)
				await self.talk(
					busId,
					(talking) => self.talkButtons.handle(`bus ${busId}`, o.event, talking, o.hold),
					o.event === 'release',
				)
			},
		},
		talk_all_button: {
			name: 'Talkback: TALK ALL key (tap or hold)',
			description:
				'Use when pressed and again when released. A tap turns talkback to every cue bus on, or all off when any is on; held, it talks until the key is let go',
			options: [...TALK_BUTTON],
			callback: async ({ options: o }) => {
				await self.talk(
					'all',
					(talking) => self.talkButtons.handle('all', o.event, talking, o.hold),
					o.event === 'release',
				)
			},
		},
		snap_recall: {
			name: 'Channel: recall a snap',
			description:
				"Recalls a stored EQ, dynamics or de-esser snap onto a channel, as choosing it in the channel's snap list does. A linked pair gets it on both sides. The snap also sets that section on or off as it was stored",
			options: [
				{
					type: 'dropdown',
					id: 'snap',
					label: 'Snap',
					choices: snaps,
					default: snaps[0]?.id ?? 'eq:0',
					allowCustom: true,
				},
				stripOption(withSelected(snapStrips)),
			],
			callback: async ({ options: o }) => {
				const snap = parseSnapChoice(String(o.snap))
				if (!snap) {
					self.log('warn', `${String(o.snap)} isn't a snap`)
					return
				}
				await self.write((m) => recallSnap(m, self.strip(m, o.strip), snap.category, snap.id))
			},
		},
		...processingActions(),
		...busEqActions(),
		...busDynActions(),
		talk_input: {
			name: 'Talkback: source',
			description: "Sets the talkback's input, as TALK INPUT in a strip's menu does (TALK is the built-in talk mic)",
			options: [stripOption(talkStrips)],
			callback: async ({ options: o }) => {
				await self.write((m) => talkInput(m, Number(o.strip)))
			},
		},
	})
}
