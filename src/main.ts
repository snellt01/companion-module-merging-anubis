import { InstanceBase, InstanceStatus, type SomeCompanionConfigField } from '@companion-module/base'
import { anubisUrl, DEFAULT_PEAK_HOLD_S, GetConfigFields, type ModuleConfig } from './config.js'
import { meterVariable, UpdateVariableDefinitions, variableValues, type VariablesSchema } from './variables.js'
import { UpgradeScripts } from './upgrades.js'
import { UpdateActions, type ActionsSchema } from './actions.js'
import {
	busChoices,
	preampChoices,
	snapChoices,
	snapStripChoices,
	soundIdChoices,
	stripChoices,
	UpdateFeedbacks,
	type FeedbacksSchema,
} from './feedbacks.js'
import { UpdatePresets } from './presets.js'
import { AnubisConnection } from './anubis.js'
import { TalkButtons, TalkOffs } from './talkback.js'
import { type AnubisModel, MUSIC_MISSION, TESTED_FIRMWARE } from './model.js'
import { type OnOff, talkToAll, talkToCue, type Write } from './writes.js'
import { resolveStrip, type SelectStep, stepInput } from './selection.js'
import {
	blockGainReduction,
	channelReading,
	type DynamicsBlock,
	type IoMeters,
	IO_METER_CHANNEL,
	type LevelMeter,
	MeterStore,
	type MusicMeters,
	parseIoMeters,
	parseMusicMeters,
	round1,
	toDb,
	levelValue,
} from './meters.js'
import type { Json } from './tree.js'

/** Meters with no push for this long are blanked (the Anubis pushes 10 a second) */
const METERS_STALE_MS = 2000
/** A talk-off that failed while connected is sent again after this long, at most this many times in a row */
const TALK_OFF_RETRY_MS = 2000
const TALK_OFF_RETRIES = 5

export type ModuleSchema = {
	config: ModuleConfig
	secrets: undefined
	actions: ActionsSchema
	feedbacks: FeedbacksSchema
	variables: VariablesSchema
}

export { UpgradeScripts }

export default class ModuleInstance extends InstanceBase<ModuleSchema> {
	config!: ModuleConfig // Setup in init()
	anubis: AnubisConnection | null = null
	readonly talkButtons = new TalkButtons()
	private readonly talkOffs = new TalkOffs()
	private talkOffTimer: ReturnType<typeof setTimeout> | null = null
	private talkOffRetries = 0
	/** The status Companion shows (it draws a warning in the corner of this connection's buttons unless it's ok) */
	private shownStatus: InstanceStatus | null = null
	/** The Anubis the connection was last made to */
	private connectedHost = ''
	// What the variable and feedback definitions were last built from
	private definitionsKey = ''
	private lastValues = new Map<string, string>()
	private firmwareWarned = ''
	/** The input the ▲ / ▼ keys have selected (module only; null: the first connected) */
	selected: number | null = null
	/** Dynamics and de-esser stages metered for gain reduction (empty while the meters are off) */
	grBlocks: DynamicsBlock[] = []
	/** Level meters (empty while the meters are off) */
	levelMeters: LevelMeter[] = []
	/** Every meter's readings, for its value, peak and clip */
	readonly meterStore = new MeterStore(DEFAULT_PEAK_HOLD_S * 1000)
	/** Each strip's send gain (tenths of a dB) by bus, for post-fader meters; only buses it's shown on */
	sendGains = new Map<number, Map<number, number>>()
	/** Meter variables as last sent */
	private meterLast = new Map<string, number | string | boolean>()
	/** When the last meter push came, and the timer that clears meters gone quiet */
	private lastMeterPush = 0
	private meterWatch: ReturnType<typeof setInterval> | null = null

	constructor(internal: unknown) {
		super(internal)
	}

	async init(config: ModuleConfig): Promise<void> {
		this.config = config

		this.updateActions() // export actions
		this.updateFeedbacks() // export feedbacks
		this.updatePresets() // export Presets
		this.updateVariableDefinitions() // export variable definitions
		this.connect()
	}
	// When module gets deleted
	async destroy(): Promise<void> {
		this.stopMeterWatch()
		await this.anubis?.stop()
		this.anubis = null
		if (this.talkOffTimer) clearTimeout(this.talkOffTimer)
		this.talkOffTimer = null
	}

	async configUpdated(config: ModuleConfig): Promise<void> {
		this.config = config
		await this.anubis?.stop()
		this.connect()
	}

	// Return config fields for web config
	getConfigFields(): SomeCompanionConfigField[] {
		return GetConfigFields()
	}

	updateActions(): void {
		UpdateActions(this)
	}

	updateFeedbacks(): void {
		UpdateFeedbacks(this)
	}

	updatePresets(): void {
		UpdatePresets(this)
	}

	updateVariableDefinitions(): void {
		UpdateVariableDefinitions(this)
	}

	/**
	 * Build a write (or a short sequence, as the web UI sends for pad/boost
	 * and low cut) from the current state, counting the writes still on their
	 * way, and send it, in order. Anything
	 * refused, unacknowledged or not reported back is logged as a warning,
	 * and stops the rest of a sequence. With `together`, the writes (to
	 * different controls) go out back to back without waiting for each to
	 * come back, as the web UI sends TALK ALL.
	 */
	async write(build: (model: AnubisModel) => Write | Write[] | null, { together = false } = {}): Promise<void> {
		const anubis = this.anubis
		const model = anubis?.target
		if (!anubis || !model) {
			this.log('warn', 'Not connected to the Anubis; nothing sent')
			return
		}
		let built: Write | Write[] | null
		try {
			built = build(model)
		} catch (e) {
			this.log('warn', e instanceof Error ? e.message : String(e))
			return
		}
		if (!built) return // already in that state
		const send = async (write: Write): Promise<boolean> => {
			const { talk } = write
			if (talk?.on) this.talkOffs.turningOn(talk.bus)
			try {
				const result = await anubis.write(write)
				if (talk && !talk.on && result) this.talkOffs.turnedOff(talk.bus)
				if (result !== false) return true
				if (talk && !talk.on) this.talkOffFailed(talk.bus)
				this.log('warn', `${write.description}: the Anubis didn't report the change back`)
			} catch (e) {
				if (talk && !talk.on) this.talkOffFailed(talk.bus)
				this.log('warn', `${write.description}: ${e instanceof Error ? e.message : String(e)}`)
			}
			return false
		}
		const writes = Array.isArray(built) ? built : [built]
		if (together) {
			await Promise.all(writes.map(send))
			return
		}
		for (const write of writes) if (!(await send(write))) return
	}

	/**
	 * Talkback to a cue bus, or to all of them. `decide` says what to do,
	 * given whether it's on. A talk-off that can't be sent because the
	 * connection is down is sent when it's back (see TalkOffs).
	 */
	async talk(bus: number | 'all', decide: (talking: boolean) => OnOff | null, stopping: boolean): Promise<void> {
		if (!this.anubis?.model && stopping && decide(true) === 'off') this.talkOffs.couldNotTurnOff(bus)
		await this.write(
			(m) => {
				const set = decide(bus === 'all' ? m.busses().some((b) => b.type === 2 && b.talking) : !!m.bus(bus)?.talking)
				if (!set) return null
				return bus === 'all' ? talkToAll(m, set) : talkToCue(m, bus, set)
			},
			{ together: true },
		)
	}

	/** A talk-off didn't get through: try again soon, in case the connection itself is still up */
	private talkOffFailed(bus: number): void {
		this.talkOffs.couldNotTurnOff(bus)
		if (this.talkOffTimer || this.talkOffRetries >= TALK_OFF_RETRIES) return
		this.talkOffTimer = setTimeout(() => {
			this.talkOffTimer = null
			this.talkOffRetries++
			const model = this.anubis?.model
			if (model) this.finishTalkOffs(model)
		}, TALK_OFF_RETRY_MS)
	}

	/**
	 * Forget the talk-offs the Anubis shows as done (one can take effect
	 * although its answer was lost), so a later reconnection doesn't turn off
	 * talkback someone else started since
	 */
	private settleTalkOffs(model: AnubisModel): void {
		for (const bus of this.talkOffs.pending) if (!model.bus(bus)?.talking) this.talkOffs.turnedOff(bus)
		if (this.talkOffs.pending.length === 0) this.talkOffRetries = 0
	}

	/** Turn off talkback this module started and couldn't stop: once connected again, or trying again */
	private finishTalkOffs(model: AnubisModel): void {
		this.settleTalkOffs(model)
		if (this.shownStatus !== InstanceStatus.Ok) return // done once it is
		for (const bus of this.talkOffs.pending) {
			this.log('info', `Turning off talkback to ${model.bus(bus)?.name}: turning it off before didn't get through`)
			void this.write((m) => talkToCue(m, bus, 'off'))
		}
	}

	/** Step the selected input; nothing is sent to the Anubis */
	selectInput(step: SelectStep): void {
		const model = this.anubis?.model
		if (!model) return
		const next = stepInput(model, this.selected, step)
		if (next === null || next === this.selected) return
		this.selected = next
		this.changed(model)
	}

	/** A strip option's value, with "Selected input" resolved */
	strip(model: AnubisModel, strip: unknown): number {
		return resolveStrip(model, this.selected, Number(strip))
	}

	private setStatus(status: InstanceStatus, message?: string): void {
		if (status === this.shownStatus && status !== InstanceStatus.ConnectionFailure) return
		this.shownStatus = status
		this.updateStatus(status, message)
	}

	/** Ok in the Music mission, else a warning (nothing is written then) */
	private showMission(model: AnubisModel): void {
		if (model.mission === MUSIC_MISSION) this.setStatus(InstanceStatus.Ok)
		else this.setStatus(InstanceStatus.UnknownWarning, "The Anubis isn't in the Music mission: nothing is sent to it")
	}

	private connect(): void {
		// Normally stopped already; not when two changes of the settings overlap
		void this.anubis?.stop()
		this.anubis = null
		this.meterStore.holdMs = Math.max(0, Number(this.config.peakHold ?? DEFAULT_PEAK_HOLD_S)) * 1000
		this.meterStore.clear()
		this.meterLast.clear()
		this.stopMeterWatch()
		if (this.metersOn) {
			this.lastMeterPush = Date.now()
			this.meterWatch = setInterval(() => {
				if (Date.now() - this.lastMeterPush > METERS_STALE_MS) this.clearMeters()
			}, 1000)
		}
		const host = this.config.host?.trim()
		if (host !== this.connectedHost) this.talkOffs.clear()
		this.connectedHost = host ?? ''
		this.shownStatus = null
		if (!host) {
			this.setStatus(InstanceStatus.BadConfig, 'Set the Anubis IP address')
			return
		}
		const anubis = new AnubisConnection(
			{ url: anubisUrl(host), meters: this.metersOn, ioMeters: this.ioMetersOn },
			{
				log: (level, message) => this.log(level, message),
				status: (status, message) => {
					// Ok is shown by loaded(), which follows. While trying again
					// after a failure, the failure stays up until it works.
					if (status === 'failed') this.setStatus(InstanceStatus.ConnectionFailure, message)
					else if (status === 'connecting' && this.shownStatus !== InstanceStatus.ConnectionFailure)
						this.setStatus(InstanceStatus.Connecting)
					if (status !== 'ok') this.clearMeters()
				},
				loaded: (model) => this.loaded(model),
				changed: (model) => {
					const before = this.shownStatus
					this.showMission(model)
					if (this.shownStatus === before) this.settleTalkOffs(model)
					else this.finishTalkOffs(model)
					this.changed(model)
				},
				meters: (channel, value) => this.meters(channel, value),
			},
		)
		this.anubis = anubis
		anubis.start()
	}

	private loaded(model: AnubisModel): void {
		if (!TESTED_FIRMWARE.includes(model.firmware) && model.firmware !== this.firmwareWarned) {
			this.firmwareWarned = model.firmware
			this.log(
				'warn',
				`Anubis firmware ${model.firmware} hasn't been tested with this module (tested: ${TESTED_FIRMWARE.join(', ')})`,
			)
		}
		this.showMission(model)
		this.changed(model)
		this.talkOffRetries = 0
		this.finishTalkOffs(model)
	}

	get metersOn(): boolean {
		return this.config.meters === true
	}

	get ioMetersOn(): boolean {
		return this.metersOn && this.config.ioMeters === true
	}

	/** A meter push: record each reading, send the variables that changed, redraw the meter buttons */
	private meters(channel: string, value: Json): void {
		const now = Date.now()
		this.lastMeterPush = now
		let music: MusicMeters | null = null
		let io: IoMeters | null = null
		if (channel === IO_METER_CHANNEL) io = parseIoMeters(value)
		else music = parseMusicMeters(value)
		if (!music && !io) return
		const recorded: string[] = []
		if (music) {
			for (const block of this.grBlocks) {
				const gr = blockGainReduction(block, music)
				if (gr === null) continue
				this.meterStore.record(block.key, round1(gr), now)
				recorded.push(block.key)
			}
		}
		const levelKeys: string[] = []
		for (const meter of this.levelMeters) {
			for (const c of meter.channels) {
				const reading = channelReading(c.source, music, io)
				if (!reading) continue
				this.meterStore.record(c.key, round1(toDb(reading.level)), now, reading.clip)
				recorded.push(c.key)
				levelKeys.push(c.key)
			}
		}
		if (recorded.length === 0) return
		const changedValues: VariablesSchema = {}
		const send = (id: string, v: number | string | boolean | undefined) => {
			if (v === undefined || this.meterLast.get(id) === v) return
			this.meterLast.set(id, v)
			changedValues[id] = v
		}
		const levels = new Set(levelKeys)
		for (const key of recorded) {
			// Levels show silence as "-∞"; gain reduction stays a number
			const shown = levels.has(key) ? levelValue : (v: number | undefined) => v
			send(meterVariable(key), shown(this.meterStore.current(key)))
			send(meterVariable(key, 'peak'), shown(this.meterStore.peak(key, now)))
		}
		for (const key of levelKeys) send(meterVariable(key, 'clip'), this.meterStore.clipped(key, now))
		if (Object.keys(changedValues).length > 0) this.setVariableValues(changedValues)
		if (music) this.checkFeedbacks('gr_meter', 'level_meter', 'meter_clip')
		else this.checkFeedbacks('level_meter', 'meter_clip')
	}

	/**
	 * Blank every meter variable and bar: the connection is down or the
	 * pushes stopped, and a frozen level would look live
	 */
	private clearMeters(): void {
		if (this.meterLast.size === 0) return
		const blank: VariablesSchema = {}
		for (const id of this.meterLast.keys()) blank[id] = undefined
		this.meterLast.clear()
		this.meterStore.clear()
		this.setVariableValues(blank)
		this.checkFeedbacks('gr_meter', 'level_meter', 'meter_clip')
	}

	private stopMeterWatch(): void {
		if (this.meterWatch) clearInterval(this.meterWatch)
		this.meterWatch = null
	}

	/** Start every peak and clip hold again (the module's own; nothing is sent to the Anubis) */
	resetMeterPeaks(): void {
		this.meterStore.resetPeaks(Date.now())
		this.checkFeedbacks('gr_meter', 'level_meter', 'meter_clip')
	}

	private changed(model: AnubisModel): void {
		this.sendGains = new Map(
			this.metersOn
				? model
						.strips()
						.map((s) => [
							s.id,
							new Map([...s.sends.values()].filter((send) => send.visible).map((send) => [send.bus, send.gain])),
						])
				: [],
		)
		this.grBlocks = this.metersOn ? model.dynamicsBlocks() : []
		this.levelMeters = this.metersOn ? model.levelMeters(this.ioMetersOn) : []
		this.meterStore.retain(
			new Set([...this.grBlocks.map((b) => b.key), ...this.levelMeters.flatMap((m) => m.channels.map((c) => c.key))]),
		)
		const key = JSON.stringify([
			stripChoices(model),
			busChoices(model),
			preampChoices(model),
			// What the action lists filter on
			model.strips().map((s) => [
				s.id,
				s.type,
				s.collapsedLink,
				// The buses it's shown on (its per-bus variables)
				[...s.sends.values()].filter((send) => send.visible).map((send) => send.bus),
			]),
			model.busses().map((b) => [b.id, b.monitors, b.panEditable, b.hasTalk, b.hasCueToMonitors, b.hasSoundId]),
			soundIdChoices(model),
			model.shownInputs().map((i) => [i.id, i.name]),
			snapChoices(model),
			snapStripChoices(model),
			this.grBlocks.map((b) => [b.key, b.name, b.meterIds]),
			this.levelMeters.map((m) => [m.key, m.name, m.channels.map((c) => [c.key, c.name])]),
		])
		if (key !== this.definitionsKey) {
			this.definitionsKey = key
			this.updateActions()
			this.updateFeedbacks()
			this.updatePresets()
			this.updateVariableDefinitions()
			// New definitions clear Companion's values: send them all again
			this.lastValues.clear()
			this.meterLast.clear()
		}
		const changedValues: VariablesSchema = {}
		for (const [id, value] of Object.entries(variableValues(model, this.selected))) {
			const text = JSON.stringify(value)
			if (this.lastValues.get(id) !== text) {
				this.lastValues.set(id, text)
				changedValues[id] = value
			}
		}
		if (Object.keys(changedValues).length > 0) this.setVariableValues(changedValues)
		this.checkAllFeedbacks()
	}
}
