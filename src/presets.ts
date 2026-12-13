// Ready-made buttons, built from the Anubis's own strips, buses and
// preamps (so they appear once its state has been read). Each one is a
// write action with the feedback that shows its state. Strip presets are
// for the MIXER bus; the actions take any bus once placed.

import type { CompanionPresetDefinitions, CompanionPresetSection } from '@companion-module/base'
import type { CompanionButtonStyleProps } from '@companion-module/base'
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
import { meterVariable } from './variables.js'
import type { LevelMeter } from './meters.js'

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

export function UpdatePresets(self: ModuleInstance): void {
	const model = self.anubis?.model ?? null
	const presets: CompanionPresetDefinitions<ModuleSchema> = {}
	const sections: CompanionPresetSection<ModuleSchema>[] = []
	if (!model) {
		self.setPresetDefinitions(sections, presets)
		return
	}
	const v = (name: string) => `$(${self.label}:${name})`

	// Strips: mute, solo, fader up and down, on MIXER
	const strips: string[] = []
	for (const { id, label } of stripChoices(model)) {
		const strip = model.strip(id)
		if (!strip) continue
		const target = { strip: id, bus: MIXER_BUS }
		// Greyed out while the input is disconnected, as the web UI does (the Anubis refuses mute and solo then)
		const disconnected = {
			feedbackId: 'strip_disconnected',
			options: { strip: id },
			style: { bgcolor: GREY, color: WHITE },
		} as const
		if (strip.hasMuteSolo) {
			presets[`strip_mute_${id}`] = {
				type: 'simple',
				name: `${label}: mute`,
				style: style(`${label}\nMUTE`),
				steps: [{ down: [{ actionId: 'strip_mute', options: { ...target, set: 'toggle' } }], up: [] }],
				feedbacks: [{ feedbackId: 'strip_mute', options: target, style: { bgcolor: RED, color: WHITE } }, disconnected],
			}
			presets[`strip_solo_${id}`] = {
				type: 'simple',
				name: `${label}: solo`,
				style: style(`${label}\nSOLO`),
				steps: [{ down: [{ actionId: 'strip_solo', options: { ...target, set: 'toggle' } }], up: [] }],
				feedbacks: [
					{ feedbackId: 'strip_solo', options: target, style: { bgcolor: YELLOW, color: BLACK } },
					disconnected,
				],
			}
			strips.push(`strip_mute_${id}`, `strip_solo_${id}`)
		}
		if (strip.hasFader) {
			for (const [dir, db] of [
				['up', 1],
				['down', -1],
			] as const) {
				presets[`strip_fader_${dir}_${id}`] = {
					type: 'simple',
					name: `${label}: fader ${dir} 1 dB`,
					style: style(`${label}\n${dir === 'up' ? '+' : '-'}1 dB\n${v(`strip_${id}_gain`)}`),
					steps: [{ down: [{ actionId: 'strip_fader_step', options: { ...target, db } }], up: [] }],
					feedbacks: [],
				}
				strips.push(`strip_fader_${dir}_${id}`)
			}
		}
	}
	sections.push({ id: 'strips', name: 'Strips (MIXER)', definitions: strips })

	// Selected input: ▲ / ▼ step through the connected inputs in the
	// Anubis's order; the name key and the mute, solo and fader keys follow
	if (model.shownInputs().length > 0) {
		const selected = { strip: SELECTED_INPUT, bus: MIXER_BUS }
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
			style: style(`${v('selected_input_name')}\n${v('selected_input_gain')}`),
			steps: [{ down: [], up: [] }],
			feedbacks: [
				{
					feedbackId: 'strip_disconnected',
					options: { strip: SELECTED_INPUT },
					style: { bgcolor: GREY, color: WHITE },
				},
			],
		})
		add('input_next', {
			type: 'simple',
			name: 'Selected input: next',
			style: style('▼'),
			steps: [{ down: [{ actionId: 'input_select', options: { step: 'next' } }], up: [] }],
			feedbacks: [],
		})
		const disconnected = {
			feedbackId: 'strip_disconnected',
			options: { strip: SELECTED_INPUT },
			style: { bgcolor: GREY, color: WHITE },
		} as const
		add('input_selected_mute', {
			type: 'simple',
			name: 'Selected input: mute (MIXER)',
			style: style(`${v('selected_input_name')}\nMUTE`),
			steps: [{ down: [{ actionId: 'strip_mute', options: { ...selected, set: 'toggle' } }], up: [] }],
			feedbacks: [{ feedbackId: 'strip_mute', options: selected, style: { bgcolor: RED, color: WHITE } }, disconnected],
		})
		add('input_selected_solo', {
			type: 'simple',
			name: 'Selected input: solo (MIXER)',
			style: style(`${v('selected_input_name')}\nSOLO`),
			steps: [{ down: [{ actionId: 'strip_solo', options: { ...selected, set: 'toggle' } }], up: [] }],
			feedbacks: [
				{ feedbackId: 'strip_solo', options: selected, style: { bgcolor: YELLOW, color: BLACK } },
				disconnected,
			],
		})
		for (const [dir, db] of [
			['up', 1],
			['down', -1],
		] as const)
			add(`input_selected_fader_${dir}`, {
				type: 'simple',
				name: `Selected input: fader ${dir} 1 dB (MIXER)`,
				style: style(`${v('selected_input_name')}\n${dir === 'up' ? '+' : '-'}1 dB\n${v('selected_input_gain')}`),
				steps: [{ down: [{ actionId: 'strip_fader_step', options: { ...selected, db } }], up: [] }],
				feedbacks: [],
			})
		sections.push({ id: 'selected_input', name: 'Selected input (step through)', definitions: select })
	}

	// Buses: mute everywhere; dim and mono where the bus has them
	const busses: string[] = []
	for (const { id, label } of busChoices(model)) {
		const bus = model.bus(id)
		if (!bus) continue
		const buttons = [['mute', 'MUTE', RED, WHITE]] as [string, string, number, number][]
		if (bus.monitors) buttons.push(['dim', 'DIM', ORANGE, BLACK], ['mono', 'MONO', BLUE, WHITE])
		for (const [button, text, bgcolor, color] of buttons) {
			const key = `bus_${button}_${id}`
			const actionId = `bus_${button}` as 'bus_mute' | 'bus_dim' | 'bus_mono'
			presets[key] = {
				type: 'simple',
				name: `${label}: ${button}`,
				style: style(`${label}\n${text}`),
				steps: [{ down: [{ actionId, options: { bus: id, set: 'toggle' } }], up: [] }],
				feedbacks: [{ feedbackId: actionId, options: { bus: id }, style: { bgcolor, color } }],
			}
			busses.push(key)
		}
	}
	sections.push({ id: 'busses', name: 'Buses', definitions: busses })

	// Preamps: the switches each preamp has, and gain up and down
	const preamps: string[] = []
	for (const p of model.preamps()) {
		const switches = [
			['48V', 'preamp_48v', 'phantom', '48V', RED],
			['phase', 'preamp_phase', 'phase', 'PHASE', BLUE],
			['lowCut', 'preamp_lowcut', 'lowCut', 'LOW CUT', BLUE],
			['cut', 'preamp_cut', 'cut', 'CUT', RED],
			['lock', 'preamp_lock', 'lock', 'LOCK', ORANGE],
		] as const
		for (const [capability, actionId, setting, text, bgcolor] of switches) {
			if (p.capabilities[capability] !== true) continue
			const key = `${actionId}_${p.inputId}`
			presets[key] = {
				type: 'simple',
				name: `${p.name} preamp: ${text.toLowerCase()}`,
				style: style(`${p.name}\n${text}`),
				steps: [{ down: [{ actionId, options: { preamp: p.inputId, set: 'toggle' } }], up: [] }],
				feedbacks: [
					{
						feedbackId: 'preamp_setting',
						options: { preamp: p.inputId, setting },
						style: { bgcolor, color: WHITE },
					},
				],
			}
			preamps.push(key)
		}
		for (const [dir, db] of [
			['up', 1],
			['down', -1],
		] as const) {
			const key = `preamp_gain_${dir}_${p.inputId}`
			presets[key] = {
				type: 'simple',
				name: `${p.name} preamp: gain ${dir} 1 dB`,
				style: style(`${p.name}\nGAIN ${dir === 'up' ? '+' : '-'}1\n${v(`preamp_${p.inputId}_gain`)}`),
				steps: [{ down: [{ actionId: 'preamp_gain_step', options: { preamp: p.inputId, db } }], up: [] }],
				feedbacks: [],
			}
			preamps.push(key)
		}
	}
	sections.push({ id: 'preamps', name: 'Preamps', definitions: preamps })

	// Talkback: a tap latches, a hold talks while held; to each cue bus with
	// a TALK button and to all of them; and the talkback's source
	const talk: string[] = []
	for (const { id, label } of busChoices(model)) {
		if (!model.bus(id)?.hasTalk) continue
		const options = { bus: id }
		presets[`talk_cue_${id}`] = {
			type: 'simple',
			name: `Talk to ${label} (tap to latch, hold to talk)`,
			style: style(`TALK\n${label}`),
			steps: [
				{
					down: [{ actionId: 'talk_cue_button', options: { ...options, event: 'press', hold: DEFAULT_HOLD_MS } }],
					up: [{ actionId: 'talk_cue_button', options: { ...options, event: 'release', hold: DEFAULT_HOLD_MS } }],
				},
			],
			feedbacks: [{ feedbackId: 'talk_cue', options, style: { bgcolor: ORANGE, color: BLACK } }],
		}
		talk.push(`talk_cue_${id}`)
	}
	// C > M: each cue bus with its own mix on the monitors, toggled
	for (const { id, label } of busChoices(model)) {
		if (!model.bus(id)?.hasCueToMonitors || model.cueReturnStrip(id) === undefined) continue
		const options = { bus: id }
		presets[`cue_to_monitors_${id}`] = {
			type: 'simple',
			name: `${label} on the monitors (C > M)`,
			style: style(`C > M\n${label}`),
			steps: [{ down: [{ actionId: 'cue_to_monitors', options: { ...options, set: 'toggle' } }], up: [] }],
			feedbacks: [{ feedbackId: 'cue_to_monitors', options, style: { bgcolor: YELLOW, color: BLACK } }],
		}
		talk.push(`cue_to_monitors_${id}`)
	}
	// M > C: the monitor mix to each cue bus with its own mix, toggled, and to all of them
	const monToCue: string[] = []
	for (const { id, label } of busChoices(model)) {
		if (!model.bus(id)?.hasCueToMonitors || model.cueReturnStrip(id) === undefined) continue
		const options = { bus: id }
		presets[`monitors_to_cue_${id}`] = {
			type: 'simple',
			name: `Monitor mix to ${label} (M > C)`,
			style: style(`M > C\n${label}`),
			steps: [{ down: [{ actionId: 'monitors_to_cue', options: { ...options, set: 'toggle' } }], up: [] }],
			feedbacks: [{ feedbackId: 'monitors_to_cue', options, style: { bgcolor: YELLOW, color: BLACK } }],
		}
		monToCue.push(`monitors_to_cue_${id}`)
	}
	if (monToCue.length > 0) {
		presets.monitors_to_cue_all = {
			type: 'simple',
			name: 'Monitor mix to every cue bus (M > C ALL), or clear',
			style: style('M > C\nALL'),
			steps: [{ down: [{ actionId: 'monitors_to_cue_all', options: { set: 'toggle' } }], up: [] }],
			feedbacks: [{ feedbackId: 'monitors_to_cue_any', options: {}, style: { bgcolor: YELLOW, color: BLACK } }],
		}
		monToCue.push('monitors_to_cue_all')
	}
	talk.push(...monToCue)
	if (talk.length > 0) {
		presets.talk_all = {
			type: 'simple',
			name: 'Talk to all cue buses (tap to latch, hold to talk)',
			style: style('TALK\nALL'),
			steps: [
				{
					down: [{ actionId: 'talk_all_button', options: { event: 'press', hold: DEFAULT_HOLD_MS } }],
					up: [{ actionId: 'talk_all_button', options: { event: 'release', hold: DEFAULT_HOLD_MS } }],
				},
			],
			feedbacks: [{ feedbackId: 'talk_any', options: {}, style: { bgcolor: ORANGE, color: BLACK } }],
		}
		talk.push('talk_all')
	}
	for (const { id, label } of stripChoices(model)) {
		const strip = model.strip(id)
		if (!strip?.canTalk || ![...strip.sends.values()].some((s) => s.visible && model.bus(s.bus)?.type === 1)) continue
		presets[`talk_input_${id}`] = {
			type: 'simple',
			name: `Talkback source: ${label}`,
			style: style(`TALK FROM\n${label}`),
			steps: [{ down: [{ actionId: 'talk_input', options: { strip: id } }], up: [] }],
			feedbacks: [{ feedbackId: 'talk_input', options: { strip: id }, style: { bgcolor: BLUE, color: WHITE } }],
		}
		talk.push(`talk_input_${id}`)
	}
	sections.push({ id: 'talkback', name: 'Talkback', definitions: talk })

	// SoundID: each profile on each monitor and cue bus, toggled
	const soundId: string[] = []
	for (const b of model.busses()) {
		if (!b.hasSoundId) continue
		for (const p of model.soundIdProfiles ?? []) {
			const key = `bus_soundid_${b.id}_${p.id}`
			presets[key] = {
				type: 'simple',
				name: `${b.name}: SoundID ${p.name}`,
				style: style(`${b.name}\nSOUNDID\n${p.name}`),
				steps: [{ down: [{ actionId: 'bus_soundid', options: { bus: b.id, profile: p.id, set: 'toggle' } }], up: [] }],
				feedbacks: [
					{ feedbackId: 'bus_soundid', options: { bus: b.id, profile: p.id }, style: { bgcolor: GREEN, color: WHITE } },
				],
			}
			soundId.push(key)
		}
	}
	if (soundId.length > 0) sections.push({ id: 'soundid', name: 'SoundID', definitions: soundId })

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
		const peaks = meter.channels.map((c) => v(meterVariable(c.key, 'peak')))
		presets[key] = {
			type: 'simple',
			name: `${levelLabel(meter)}: level`,
			style: meterText(`${meter.name}\n${peaks.join('\n')}`),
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
		const now = v(meterVariable(block.key))
		const peak = v(meterVariable(block.key, 'peak'))
		presets[`${block.key}_bar`] = {
			type: 'simple',
			name: `${name}: gain reduction`,
			style: meterText(`${block.name}\n${tag} ${now}\npk ${peak}`),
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
