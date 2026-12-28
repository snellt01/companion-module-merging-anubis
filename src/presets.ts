// Ready-made buttons for the Anubis's own strips, buses and preamps (so they
// appear once its state has been read). Each one is a write action with the
// feedback that shows its state. A kind of button that every strip, bus or
// preamp has is one preset, listed once for each as a template group: which
// one it is for is a local variable of the button (`strip`, `bus` or
// `preamp`), so it can be pointed at another after it's placed. Strip
// presets are for the MIXER bus; the actions take any bus once placed.

import type {
	CompanionButtonStyleProps,
	CompanionPresetDefinitions,
	CompanionPresetGroup,
	CompanionPresetLocalVariable,
	CompanionPresetSection,
} from '@companion-module/base'
import {
	BLACK,
	BLUE,
	busChoices,
	GREEN,
	GREY,
	grLabel,
	levelLabel,
	ORANGE,
	RED,
	stripChoices,
	WHITE,
	YELLOW,
} from './feedbacks.js'
import type ModuleInstance from './main.js'
import type { ModuleSchema } from './main.js'
import { DEFAULT_HOLD_MS } from './talkback.js'
import { SELECTED_INPUT } from './selection.js'
import type { LevelMeter } from './meters.js'
import type { Bus } from './model.js'

const MIXER_BUS = 0
/** dB at the bottom of the gain-reduction presets' bar */
const GR_RANGE = 20
/** dB below 0 dBFS at the bottom of the level presets' bar */
const LEVEL_RANGE = 60
/** The meter presets' bar: up the right side, narrow enough to leave the text the rest of the button */
const METER_BAR = { position: 'right' as const, width: 8 }
/** Small enough for a long name and two values above the bar */
const METER_TEXT_SIZE = '7'

const style = (text: string): CompanionButtonStyleProps => ({ text, size: 'auto', color: WHITE, bgcolor: BLACK })

const UP_DOWN = [
	['up', 1],
	['down', -1],
] as const

const LOCAL_HINT = 'Which one a placed button is for is its local variable: change that to point it at another'

/** What a template's buttons differ by, a local variable of each button */
type Target = 'strip' | 'bus' | 'preamp'
type Item = { id: number; label: string }

const local = (variable: Target) => `$(local:${variable})`
/** An option that follows the button's local variable */
const chosen = (variable: Target) => ({ isExpression: true as const, value: local(variable) })
const choose = (variable: Target, items: readonly Item[]): CompanionPresetLocalVariable[] => [
	{ variableType: 'simple', variableName: variable, startupValue: items[0]?.id ?? 0 },
]
const capitalised = (text: string) => text[0] + text.slice(1).toLowerCase()

export function UpdatePresets(self: ModuleInstance): void {
	const model = self.anubis?.model ?? null
	const presets: CompanionPresetDefinitions<ModuleSchema> = {}
	const sections: CompanionPresetSection<ModuleSchema>[] = []
	if (!model) {
		self.setPresetDefinitions(sections, presets)
		return
	}
	const v = (name: string) => `$(${self.label}:${name})`

	/** Buttons made from one preset, one for each of `items` (none: no group) */
	const template = (presetId: string, name: string, variable: Target, items: Item[]): CompanionPresetGroup[] =>
		items.length === 0
			? []
			: [
					{
						id: presetId,
						type: 'template',
						name,
						presetId,
						templateVariableName: variable,
						templateValues: items.map(({ id, label }) => ({ name: `${label}: ${name.toLowerCase()}`, value: id })),
					},
				]
	const section = (id: string, name: string, groups: CompanionPresetGroup[][], description?: string): void => {
		const definitions = groups.flat()
		if (definitions.length > 0) sections.push({ id, name, description, definitions })
	}

	// Strips on MIXER: mute, solo, fader up and down, and a dial
	const stripItems = stripChoices(model)
	const muteStrips = stripItems.filter(({ id }) => model.strip(id)?.hasMuteSolo)
	const faderStrips = stripItems.filter(({ id }) => model.strip(id)?.hasFader)
	const strip = { strip: chosen('strip') }
	const stripBus = { ...strip, bus: MIXER_BUS }
	const stripName = v(`strip_${local('strip')}_label`)
	const stripLevel = v(`strip_${local('strip')}_gain_text`)
	// Greyed out while the input is disconnected, as the web UI does (the Anubis refuses mute and solo then)
	const disconnected = (target: typeof strip | { strip: number }) =>
		({ feedbackId: 'strip_disconnected', options: target, style: { bgcolor: GREY, color: WHITE } }) as const
	const muted = (target: typeof stripBus | { strip: number; bus: number }) =>
		({ feedbackId: 'strip_mute', options: target, style: { bgcolor: RED, color: WHITE } }) as const
	const soloed = (target: typeof stripBus | { strip: number; bus: number }) =>
		({ feedbackId: 'strip_solo', options: target, style: { bgcolor: YELLOW, color: BLACK } }) as const
	presets.strip_mute = {
		type: 'simple',
		name: 'Strip: mute (MIXER)',
		style: style(`${stripName}\nMUTE`),
		steps: [{ down: [{ actionId: 'strip_mute', options: { ...stripBus, set: 'toggle' } }], up: [] }],
		feedbacks: [muted(stripBus), disconnected(strip)],
		localVariables: choose('strip', muteStrips),
	}
	presets.strip_solo = {
		type: 'simple',
		name: 'Strip: solo (MIXER)',
		style: style(`${stripName}\nSOLO`),
		steps: [{ down: [{ actionId: 'strip_solo', options: { ...stripBus, set: 'toggle' } }], up: [] }],
		feedbacks: [soloed(stripBus), disconnected(strip)],
		localVariables: choose('strip', muteStrips),
	}
	for (const [dir, db] of UP_DOWN) {
		presets[`strip_fader_${dir}`] = {
			type: 'simple',
			name: `Strip: fader ${dir} 1 dB (MIXER)`,
			style: style(`${stripName}\n${db > 0 ? '+' : '-'}1 dB\n${stripLevel}`),
			steps: [{ down: [{ actionId: 'strip_fader_step', options: { ...stripBus, db } }], up: [] }],
			feedbacks: [],
			localVariables: choose('strip', faderStrips),
		}
	}
	presets.strip_dial = {
		type: 'simple',
		name: 'Strip: dial (MIXER)',
		notes: 'Turn for the fader, 1 dB a step; push to mute.',
		style: style(`${stripName}\n${stripLevel}`),
		steps: [
			{
				down: [{ actionId: 'strip_mute', options: { ...stripBus, set: 'toggle' } }],
				up: [],
				rotate_left: [{ actionId: 'strip_fader_step', options: { ...stripBus, db: -1 } }],
				rotate_right: [{ actionId: 'strip_fader_step', options: { ...stripBus, db: 1 } }],
			},
		],
		feedbacks: [muted(stripBus), disconnected(strip)],
		localVariables: choose('strip', faderStrips),
	}
	section(
		'strips',
		'Strips (MIXER)',
		[
			template('strip_mute', 'Mute', 'strip', muteStrips),
			template('strip_solo', 'Solo', 'strip', muteStrips),
			template('strip_fader_up', 'Fader up 1 dB', 'strip', faderStrips),
			template('strip_fader_down', 'Fader down 1 dB', 'strip', faderStrips),
			template('strip_dial', 'Dial: fader, push to mute', 'strip', faderStrips),
		],
		LOCAL_HINT,
	)

	// Selected input: ▲ / ▼ step through the connected inputs in the
	// Anubis's order; the name key and the mute, solo and fader keys follow
	if (model.shownInputs().length > 0) {
		const selected = { strip: SELECTED_INPUT, bus: MIXER_BUS }
		const selectedStrip = { strip: SELECTED_INPUT }
		const name = v('selected_input_name')
		const level = v('selected_input_gain_text')
		const select: string[] = []
		const add = (key: string, preset: (typeof presets)[string]) => {
			presets[key] = preset
			select.push(key)
		}
		add('input_previous', {
			type: 'simple',
			name: 'Selected input: previous',
			style: style('▲'),
			steps: [{ down: [{ actionId: 'input_select', options: { step: 'previous' } }], up: [] }],
			feedbacks: [],
		})
		add('input_selected', {
			type: 'simple',
			name: 'Selected input: name and level (MIXER)',
			style: style(`${name}\n${level}`),
			steps: [{ down: [], up: [] }],
			feedbacks: [disconnected(selectedStrip)],
		})
		add('input_next', {
			type: 'simple',
			name: 'Selected input: next',
			style: style('▼'),
			steps: [{ down: [{ actionId: 'input_select', options: { step: 'next' } }], up: [] }],
			feedbacks: [],
		})
		add('input_selected_mute', {
			type: 'simple',
			name: 'Selected input: mute (MIXER)',
			style: style(`${name}\nMUTE`),
			steps: [{ down: [{ actionId: 'strip_mute', options: { ...selected, set: 'toggle' } }], up: [] }],
			feedbacks: [muted(selected), disconnected(selectedStrip)],
		})
		add('input_selected_solo', {
			type: 'simple',
			name: 'Selected input: solo (MIXER)',
			style: style(`${name}\nSOLO`),
			steps: [{ down: [{ actionId: 'strip_solo', options: { ...selected, set: 'toggle' } }], up: [] }],
			feedbacks: [soloed(selected), disconnected(selectedStrip)],
		})
		for (const [dir, db] of UP_DOWN)
			add(`input_selected_fader_${dir}`, {
				type: 'simple',
				name: `Selected input: fader ${dir} 1 dB (MIXER)`,
				style: style(`${name}\n${db > 0 ? '+' : '-'}1 dB\n${level}`),
				steps: [{ down: [{ actionId: 'strip_fader_step', options: { ...selected, db } }], up: [] }],
				feedbacks: [],
			})
		add('input_select_dial', {
			type: 'simple',
			name: 'Selected input: dial to choose it (push: the first)',
			style: style(`INPUT\n${name}`),
			steps: [
				{
					down: [{ actionId: 'input_select', options: { step: 'first' } }],
					up: [],
					rotate_left: [{ actionId: 'input_select', options: { step: 'previous' } }],
					rotate_right: [{ actionId: 'input_select', options: { step: 'next' } }],
				},
			],
			feedbacks: [disconnected(selectedStrip)],
		})
		add('input_selected_dial', {
			type: 'simple',
			name: 'Selected input: fader dial (MIXER; push to mute)',
			style: style(`${name}\n${level}`),
			steps: [
				{
					down: [{ actionId: 'strip_mute', options: { ...selected, set: 'toggle' } }],
					up: [],
					rotate_left: [{ actionId: 'strip_fader_step', options: { ...selected, db: -1 } }],
					rotate_right: [{ actionId: 'strip_fader_step', options: { ...selected, db: 1 } }],
				},
			],
			feedbacks: [muted(selected), disconnected(selectedStrip)],
		})
		sections.push({ id: 'selected_input', name: 'Selected input (step through)', definitions: select })
	}

	// Buses: mute and a master dial everywhere; dim and mono where the bus has them
	const busItems = busChoices(model)
	const busWhere = (has: (bus: Bus) => boolean) =>
		busItems.filter(({ id }) => {
			const bus = model.bus(id)
			return bus !== undefined && has(bus)
		})
	const bus = { bus: chosen('bus') }
	const busName = v(`bus_${local('bus')}_name`)
	const monitorBusses = busWhere((b) => b.monitors)
	for (const [button, text, bgcolor, color, items] of [
		['mute', 'MUTE', RED, WHITE, busItems],
		['dim', 'DIM', ORANGE, BLACK, monitorBusses],
		['mono', 'MONO', BLUE, WHITE, monitorBusses],
	] as const) {
		presets[`bus_${button}`] = {
			type: 'simple',
			name: `Bus: ${button}`,
			style: style(`${busName}\n${text}`),
			steps: [{ down: [{ actionId: `bus_${button}`, options: { ...bus, set: 'toggle' } }], up: [] }],
			feedbacks: [{ feedbackId: `bus_${button}`, options: bus, style: { bgcolor, color } }],
			localVariables: choose('bus', items),
		}
	}
	presets.bus_dial = {
		type: 'simple',
		name: 'Bus: master dial',
		notes: 'Turn for the master level, 1 dB a step; push to mute.',
		style: style(`${busName}\n${v(`bus_${local('bus')}_gain_text`)}`),
		steps: [
			{
				down: [{ actionId: 'bus_mute', options: { ...bus, set: 'toggle' } }],
				up: [],
				rotate_left: [{ actionId: 'bus_master_step', options: { ...bus, db: -1 } }],
				rotate_right: [{ actionId: 'bus_master_step', options: { ...bus, db: 1 } }],
			},
		],
		feedbacks: [{ feedbackId: 'bus_mute', options: bus, style: { bgcolor: RED, color: WHITE } }],
		localVariables: choose('bus', busItems),
	}
	section(
		'busses',
		'Buses',
		[
			template('bus_mute', 'Mute', 'bus', busItems),
			template('bus_dim', 'Dim', 'bus', monitorBusses),
			template('bus_mono', 'Mono', 'bus', monitorBusses),
			template('bus_dial', 'Dial: master, push to mute', 'bus', busItems),
		],
		LOCAL_HINT,
	)

	// Preamps: the switches each preamp has, gain up and down, and a dial
	const preampItems = model.preamps().map((p) => ({ id: p.inputId, label: p.name }))
	const preamp = { preamp: chosen('preamp') }
	const preampName = v(`strip_${local('preamp')}_name`)
	const preampGain = v(`preamp_${local('preamp')}_gain`)
	const preampGroups: CompanionPresetGroup[][] = []
	for (const [capability, actionId, setting, text, bgcolor] of [
		['48V', 'preamp_48v', 'phantom', '48V', RED],
		['phase', 'preamp_phase', 'phase', 'PHASE', BLUE],
		['lowCut', 'preamp_lowcut', 'lowCut', 'LOW CUT', BLUE],
		['cut', 'preamp_cut', 'cut', 'CUT', RED],
		['lock', 'preamp_lock', 'lock', 'LOCK', ORANGE],
	] as const) {
		const items = preampItems.filter(({ id }) => model.preamp(id)?.capabilities[capability] === true)
		if (items.length === 0) continue
		presets[actionId] = {
			type: 'simple',
			name: `Preamp: ${text.toLowerCase()}`,
			style: style(`${preampName}\n${text}`),
			steps: [{ down: [{ actionId, options: { ...preamp, set: 'toggle' } }], up: [] }],
			feedbacks: [{ feedbackId: 'preamp_setting', options: { ...preamp, setting }, style: { bgcolor, color: WHITE } }],
			localVariables: choose('preamp', items),
		}
		preampGroups.push(template(actionId, text === '48V' ? '48 V' : capitalised(text), 'preamp', items))
	}
	if (preampItems.length > 0) {
		for (const [dir, db] of UP_DOWN) {
			presets[`preamp_gain_${dir}`] = {
				type: 'simple',
				name: `Preamp: gain ${dir} 1 dB`,
				style: style(`${preampName}\nGAIN ${db > 0 ? '+' : '-'}1\n${preampGain}`),
				steps: [{ down: [{ actionId: 'preamp_gain_step', options: { ...preamp, db } }], up: [] }],
				feedbacks: [],
				localVariables: choose('preamp', preampItems),
			}
			preampGroups.push(template(`preamp_gain_${dir}`, `Gain ${dir} 1 dB`, 'preamp', preampItems))
		}
		presets.preamp_dial = {
			type: 'simple',
			name: 'Preamp: gain dial',
			notes: 'Turn for the gain, 1 dB a step. A push does nothing.',
			style: style(`${preampName}\nGAIN\n${preampGain}`),
			steps: [
				{
					down: [],
					up: [],
					rotate_left: [{ actionId: 'preamp_gain_step', options: { ...preamp, db: -1 } }],
					rotate_right: [{ actionId: 'preamp_gain_step', options: { ...preamp, db: 1 } }],
				},
			],
			feedbacks: [],
			localVariables: choose('preamp', preampItems),
		}
		preampGroups.push(template('preamp_dial', 'Dial: gain', 'preamp', preampItems))
	}
	section('preamps', 'Preamps', preampGroups, LOCAL_HINT)

	// Talkback: a tap latches, a hold talks while held; to each cue bus with
	// a TALK button and to all of them; C > M and M > C; and the source
	const talkBusses = busWhere((b) => b.hasTalk)
	const cueBusses = busWhere((b) => b.hasCueToMonitors && model.cueReturnStrip(b.id) !== undefined)
	const talkStrips = stripItems.filter(({ id }) => {
		const s = model.strip(id)
		return s?.canTalk && [...s.sends.values()].some((send) => send.visible && model.bus(send.bus)?.type === 1)
	})
	const talkEvents = {
		press: { event: 'press', hold: DEFAULT_HOLD_MS },
		release: { event: 'release', hold: DEFAULT_HOLD_MS },
	} as const
	const allCues: string[] = []
	if (talkBusses.length > 0) {
		presets.talk_cue = {
			type: 'simple',
			name: 'Talk to a cue bus',
			notes: 'Tap to latch, hold to talk while held.',
			style: style(`TALK\n${busName}`),
			steps: [
				{
					down: [{ actionId: 'talk_cue_button', options: { ...bus, ...talkEvents.press } }],
					up: [{ actionId: 'talk_cue_button', options: { ...bus, ...talkEvents.release } }],
				},
			],
			feedbacks: [{ feedbackId: 'talk_cue', options: bus, style: { bgcolor: ORANGE, color: BLACK } }],
			localVariables: choose('bus', talkBusses),
		}
		presets.talk_all = {
			type: 'simple',
			name: 'Talk to all cue buses (tap to latch, hold to talk)',
			style: style('TALK\nALL'),
			steps: [
				{
					down: [{ actionId: 'talk_all_button', options: talkEvents.press }],
					up: [{ actionId: 'talk_all_button', options: talkEvents.release }],
				},
			],
			feedbacks: [{ feedbackId: 'talk_any', options: {}, style: { bgcolor: ORANGE, color: BLACK } }],
		}
		allCues.push('talk_all')
	}
	if (cueBusses.length > 0) {
		for (const [actionId, name, text] of [
			['cue_to_monitors', 'Cue bus on the monitors (C > M)', 'C > M'],
			['monitors_to_cue', 'Monitor mix to a cue bus (M > C)', 'M > C'],
		] as const) {
			presets[actionId] = {
				type: 'simple',
				name,
				style: style(`${text}\n${busName}`),
				steps: [{ down: [{ actionId, options: { ...bus, set: 'toggle' } }], up: [] }],
				feedbacks: [{ feedbackId: actionId, options: bus, style: { bgcolor: YELLOW, color: BLACK } }],
				localVariables: choose('bus', cueBusses),
			}
		}
		presets.monitors_to_cue_all = {
			type: 'simple',
			name: 'Monitor mix to every cue bus (M > C ALL), or clear',
			style: style('M > C\nALL'),
			steps: [{ down: [{ actionId: 'monitors_to_cue_all', options: { set: 'toggle' } }], up: [] }],
			feedbacks: [{ feedbackId: 'monitors_to_cue_any', options: {}, style: { bgcolor: YELLOW, color: BLACK } }],
		}
		allCues.push('monitors_to_cue_all')
	}
	if (talkStrips.length > 0) {
		presets.talk_input = {
			type: 'simple',
			name: 'Talkback source',
			style: style(`TALK FROM\n${stripName}`),
			steps: [{ down: [{ actionId: 'talk_input', options: strip }], up: [] }],
			feedbacks: [{ feedbackId: 'talk_input', options: strip, style: { bgcolor: BLUE, color: WHITE } }],
			localVariables: choose('strip', talkStrips),
		}
	}
	section(
		'talkback',
		'Talkback',
		[
			template('talk_cue', 'Talk (tap to latch, hold to talk)', 'bus', talkBusses),
			template('cue_to_monitors', 'C > M: on the monitors', 'bus', cueBusses),
			template('monitors_to_cue', 'M > C: monitor mix to it', 'bus', cueBusses),
			allCues.length > 0 ? [{ id: 'all_cues', type: 'simple', name: 'All cue buses', presets: allCues }] : [],
			template('talk_input', 'Talkback source', 'strip', talkStrips),
		],
		LOCAL_HINT,
	)

	// SoundID: each profile, toggled, on each monitor and cue bus
	const soundIdBusses = busWhere((b) => b.hasSoundId)
	section(
		'soundid',
		'SoundID',
		(soundIdBusses.length > 0 ? (model.soundIdProfiles ?? []) : []).map((profile) => {
			const key = `bus_soundid_${profile.id}`
			const target = { ...bus, profile: profile.id }
			presets[key] = {
				type: 'simple',
				name: `SoundID: ${profile.name}`,
				style: style(`${busName}\nSOUNDID\n${profile.name}`),
				steps: [{ down: [{ actionId: 'bus_soundid', options: { ...target, set: 'toggle' } }], up: [] }],
				feedbacks: [{ feedbackId: 'bus_soundid', options: target, style: { bgcolor: GREEN, color: WHITE } }],
				localVariables: choose('bus', soundIdBusses),
			}
			return template(key, `SoundID ${profile.name}`, 'bus', soundIdBusses)
		}),
		LOCAL_HINT,
	)

	// Level meters (only with the connection's meters on): a narrow bar the
	// module draws up the right side, with the name and peaks as text (a
	// simple button's text spans the whole width, so the bar is kept thin);
	// a press resets the peaks
	const reset = { down: [{ actionId: 'meter_reset_peaks' as const, options: {} }], up: [] }
	const meterText = (text: string): CompanionButtonStyleProps => ({
		...style(text),
		size: METER_TEXT_SIZE,
		alignment: 'center:top',
	})
	const levelSections: Record<LevelMeter['kind'], string[]> = { strip: [], bus: [], io: [] }
	for (const meter of self.levelMeters) {
		const key = `level_${meter.key}`
		// Each channel's peak, in a local variable of the button
		const peaks = meter.channels.map((c, i) => ({
			variableName: meter.channels.length === 1 ? 'peak' : `peak_${i + 1}`,
			channel: c.key,
		}))
		presets[key] = {
			type: 'simple',
			name: `${levelLabel(meter)}: level`,
			style: meterText([meter.name, ...peaks.map((p) => `$(local:${p.variableName})`)].join('\n')),
			localVariables: peaks.map(({ variableName, channel }) => ({
				variableType: 'feedback',
				variableName,
				feedbackId: 'level_value',
				options: { channel, what: 'peak', ownHold: false, hold: 2 },
			})),
			steps: [reset],
			feedbacks: [
				{
					feedbackId: 'level_meter',
					options: {
						meter: meter.key,
						range: LEVEL_RANGE,
						...METER_BAR,
						withGr: true,
						grRange: GR_RANGE,
						pickoff: 'pre',
						bus: MIXER_BUS,
						ownHold: false,
						hold: 2,
					},
				},
				// The readings turn red while a clip is held (a simple
				// button's text has one colour, so the name does too)
				{ feedbackId: 'meter_clip', options: { meter: meter.key, ownHold: false, hold: 2 }, style: { color: RED } },
			],
		}
		levelSections[meter.kind].push(key)
	}
	if (self.levelMeters.length > 0) {
		presets.meter_reset_peaks = {
			type: 'simple',
			name: 'Reset meter peaks',
			style: style('RESET\nPEAKS'),
			steps: [reset],
			feedbacks: [],
		}
		levelSections.strip.unshift('meter_reset_peaks')
	}
	for (const [kind, name] of [
		['strip', 'Meters: strips'],
		['bus', 'Meters: buses'],
		['io', 'Meters: analogue I/O'],
	] as const) {
		if (levelSections[kind].length > 0) sections.push({ id: `meters_${kind}`, name, definitions: levelSections[kind] })
	}

	// Gain reduction (only with the connection's meters on): a red bar the
	// module draws, growing down from the top
	const gr: string[] = []
	for (const block of self.grBlocks) {
		const name = grLabel(block)
		// "GR" for dynamics, "DS" for a de-esser
		const tag = block.stage === 'deesser' ? 'DS' : 'GR'
		presets[`${block.key}_bar`] = {
			type: 'simple',
			name: `${name}: gain reduction`,
			style: meterText(`${block.name}\n${tag} $(local:gr)\npk $(local:gr_peak)`),
			localVariables: (['gr', 'peak'] as const).map((what) => ({
				variableType: 'feedback',
				variableName: what === 'gr' ? 'gr' : 'gr_peak',
				feedbackId: 'gr_value',
				options: { block: block.key, what, ownHold: false, hold: 2 },
			})),
			steps: [reset],
			feedbacks: [
				{
					feedbackId: 'gr_meter',
					options: { block: block.key, range: GR_RANGE, ...METER_BAR, ownHold: false, hold: 2 },
				},
			],
		}
		gr.push(`${block.key}_bar`)
	}
	if (gr.length > 0) sections.push({ id: 'gain_reduction', name: 'Gain reduction', definitions: gr })

	presets.identify = {
		type: 'simple',
		name: 'Identify the Anubis',
		style: style('IDENTIFY'),
		steps: [{ down: [{ actionId: 'identify', options: { set: 'toggle' } }], up: [] }],
		feedbacks: [{ feedbackId: 'identify', options: {}, style: { bgcolor: BLUE, color: WHITE } }],
	}
	sections.push({ id: 'device', name: 'Anubis', definitions: ['identify'] })

	self.setPresetDefinitions(sections, presets)
}
