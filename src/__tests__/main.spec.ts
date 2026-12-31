import { InstanceStatus } from '@companion-module/base'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import ModuleInstance from '../main.js'
import { applyChange } from '../tree.js'
import { METER_CHANNEL } from '../meters.js'
import { FakeAnubis } from './fake-anubis.js'

// The module itself, as Companion runs it, against the pretend Anubis

const CUE2 = '$._oem_ui_process_engine.music.mixer.busses[?(@.id==3)][0]'
const sleep = async (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(check: () => boolean, ms = 8000): Promise<void> {
	const end = Date.now() + ms
	while (!check()) {
		if (Date.now() > end) throw new Error('timed out')
		await sleep(10)
	}
}

/** Companion's side of the module, keeping what the module tells it */
function host() {
	const seen = {
		status: [] as string[],
		log: [] as string[],
		actions: {} as Record<string, any>,
		feedbacks: {} as Record<string, any>,
		variables: {} as Record<string, unknown>,
		checked: [] as string[],
	}
	const calls: Record<string, unknown> = {
		_isInstanceContext: true,
		id: 'test',
		label: 'anubis',
		upgradeScripts: [],
	}
	const context = new Proxy(calls, { get: (t, k) => (k in t ? t[k as string] : () => undefined) })
	const instance = new ModuleInstance(context)
	const stand = (name: string, value: unknown) => Object.defineProperty(instance, name, { value })
	stand('updateStatus', (s: string) => seen.status.push(s))
	stand('log', (level: string, message: string) => seen.log.push(`${level}: ${message}`))
	stand('setActionDefinitions', (a: Record<string, any>) => (seen.actions = a))
	stand('setFeedbackDefinitions', (f: Record<string, any>) => (seen.feedbacks = f))
	for (const name of ['setPresetDefinitions', 'setVariableDefinitions', 'checkFeedbacks', 'checkAllFeedbacks'])
		stand(name, () => undefined)
	stand('setVariableValues', (v: Record<string, unknown>) => Object.assign(seen.variables, v))
	stand('checkFeedbacksById', (...ids: string[]) => seen.checked.push(...ids))
	return { instance, seen }
}

describe('the module', () => {
	let fake: FakeAnubis
	let address: string
	let instance: ModuleInstance
	let seen: ReturnType<typeof host>['seen']

	beforeEach(async () => {
		fake = new FakeAnubis()
		fake.expectAny = true
		address = (await fake.start()).replace('http://', '')
		;({ instance, seen } = host())
	})
	afterEach(async () => {
		await instance.destroy()
		await fake.close()
		expect(fake.forbidden).toEqual([])
	})

	const talkKey = async (event: 'press' | 'release', bus = 3) =>
		seen.actions.talk_cue_button.callback({ options: { bus, event, hold: 100 } })
	const talking = () => instance.anubis?.model?.bus(3)?.talking
	const talkWrites = () => fake.published.filter((c) => c.path === CUE2).map((c) => c.value)

	it('warns outside the Music mission, sends nothing there, and clears the warning when it is back', async () => {
		applyChange(fake.state, '$.identity', { anubis_mission: 1 })
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.UnknownWarning)
		await seen.actions.strip_mute.callback({ options: { strip: 1210, bus: 0, set: 'toggle' } })
		await seen.actions.identify.callback({ options: { set: 'on' } })
		expect(fake.published).toEqual([])
		expect(seen.log.filter((l) => l.includes('Music mission'))).toHaveLength(2)
		fake.push('$.identity', { anubis_mission: 3 })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await seen.actions.strip_mute.callback({ options: { strip: 1210, bus: 0, set: 'toggle' } })
		expect(fake.published).toHaveLength(1)
	})

	it('keeps showing the failure, and the last known state, until it is connected again', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		fake.push(CUE2, { mute: true })
		await waitFor(() => instance.anubis?.model?.bus(3)?.mute === true)
		fake.dropClient()
		await waitFor(() => seen.status.at(-1) === InstanceStatus.ConnectionFailure)
		instance.selectInput('next')
		expect(seen.feedbacks.bus_mute.callback({ options: { bus: 3 } })).toBe(true)
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		// No "connecting" between the failure and the connection
		expect(seen.status).toEqual(['connecting', 'ok', 'connection_failure', 'ok'])
	}, 15000)

	it('closes a talk key released while disconnected, once connected again', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await talkKey('press')
		expect(talking()).toBe(true)
		await sleep(120)
		fake.dropClient()
		await waitFor(() => seen.status.at(-1) === InstanceStatus.ConnectionFailure)
		await talkKey('release')
		expect(talkWrites()).toEqual([{ talking_to_cue: true }])
		await waitFor(() => talking() === false)
		expect(talkWrites()).toEqual([{ talking_to_cue: true }, { talking_to_cue: false }])
	}, 15000)

	it('closes it too when the settings were changed while the key was held', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await talkKey('press')
		await sleep(120)
		let release = (): void => undefined
		fake.holdStateReads = new Promise((resolve) => (release = resolve))
		await instance.configUpdated({ host: address, peakHold: 5 })
		await talkKey('release')
		release()
		await waitFor(() => talking() === false)
	})

	it('sends nothing on reconnecting for talkback it did not start', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		applyChange(fake.state, CUE2, { talking_to_cue: true })
		fake.push(CUE2, { talking_to_cue: true })
		await waitFor(() => talking() === true)
		fake.dropClient()
		await waitFor(() => seen.status.at(-1) === InstanceStatus.ConnectionFailure)
		await seen.actions.talk_cue.callback({ options: { bus: 3, set: 'off' } })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await sleep(200)
		expect(fake.published).toEqual([])
		expect(talking()).toBe(true)
	}, 15000)

	it('learns values from the Anubis, and only the value', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		const learn = (action: string, options: object) => seen.actions[action].learn({ options })
		expect(learn('strip_fader', { strip: 1200, bus: 0, db: 0 })).toEqual({ db: -16.5 })
		expect(learn('strip_pan', { strip: 1200, bus: 0, pan: 0 })).toEqual({ pan: -100 })
		expect(learn('preamp_gain', { preamp: 1000, db: 0 })).toEqual({ db: 56 })
		expect(learn('preamp_mode', { preamp: 1000, mode: 2 })).toEqual({ mode: 0 })
		expect(learn('dyn_comp', { strip: 1200, param: 'threshold', threshold: 0 })).toEqual({ threshold: -14 })
		expect(learn('eq_band', { strip: 1200, band: 2, param: 'freq', freq: 0 })).toEqual({ freq: 120 })
		expect(learn('eq_band_type', { strip: 1200, band: 2, type: 0 })).toEqual({ type: 1 })
		expect(learn('bus_eq_band', { bus: 5, band: 8, param: 'gain', gain: 0 })).toEqual({ gain: -2.5 })
		expect(learn('strip_fader', { strip: 9999, bus: 0, db: 0 })).toBeUndefined()
		expect(seen.feedbacks.strip_level.learn({ options: { strip: 1200, bus: 0 } })).toEqual({ db: -16.5 })
		const value = (strip: number, what: string) => seen.feedbacks.channel_value.callback({ options: { strip, what } })
		expect(value(1200, 'comp_threshold')).toBe(-14)
		expect(seen.feedbacks.bus_value.callback({ options: { bus: 5, what: 'eq_bands' } })).toBe(8)
		expect(fake.published).toEqual([])
	})

	it('sends a talk-off again when it was lost but the connection was not', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await talkKey('press')
		await sleep(120)
		fake.losePublishes = 2
		await talkKey('release')
		expect(talking()).toBe(true)
		await waitFor(() => talking() === false)
		expect(talkWrites()).toEqual([{ talking_to_cue: true }, { talking_to_cue: false }])
		await sleep(2500)
		expect(talkWrites()).toHaveLength(2)
		expect(seen.status).toEqual(['connecting', 'ok'])
	}, 15000)

	it('gives up on a talk-off that keeps getting lost, until it is connected again', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await talkKey('press')
		await sleep(120)
		fake.losePublishes = 1000
		await talkKey('release')
		await sleep(13000)
		expect(1000 - fake.losePublishes).toBe(6)
		fake.losePublishes = 0
		await sleep(2500)
		expect(talking()).toBe(true)
		fake.dropClient()
		await waitFor(() => talking() === false)
	}, 30000)

	it('forgets a talk-off that got through after all, and leaves later talkback alone', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await talkKey('press')
		await sleep(120)
		fake.losePublishes = 1
		fake.lostTakeEffect = true
		await talkKey('release')
		await waitFor(() => talking() === false)
		await sleep(2500)
		const sent = talkWrites().length
		// Someone else talks to the same bus, and the connection drops
		applyChange(fake.state, CUE2, { talking_to_cue: true })
		fake.push(CUE2, { talking_to_cue: true })
		await waitFor(() => talking() === true)
		fake.dropClient()
		await waitFor(() => seen.status.at(-1) === InstanceStatus.ConnectionFailure)
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await sleep(300)
		expect(talking()).toBe(true)
		expect(talkWrites()).toHaveLength(sent)
	}, 20000)

	const push = (db: number) =>
		fake.pushOn(METER_CHANNEL, '$._oem_ui_process_engine.music_meters', {
			strips: [{ id: 1000, levels: [Math.round(65536 * 10 ** (db / 20))] }],
			busses: [],
			dyn_in: [],
			dyn_out: [],
		})
	const peak = (id: string) =>
		seen.feedbacks.level_value.callback({
			id,
			options: { channel: 'level_strip_1000', what: 'peak', ownHold: false, hold: 2 },
		})
	const metered = () => fake.subscribedNow().includes(METER_CHANNEL)

	it('asks for meters only while a button reads them, and sends them only to that button', async () => {
		await instance.init({ host: address, meters: true })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await sleep(200)
		expect(metered()).toBe(false)
		expect(peak('button')).toBeNull()
		await waitFor(metered)
		push(-10)
		await waitFor(() => peak('button') === -10)
		expect(new Set(seen.checked)).toEqual(new Set(['button']))
		expect(Object.keys(seen.variables).some((k) => /^(level|gr)_/.test(k))).toBe(false)
		// Pushes that stop leave no level that looks live
		seen.checked.length = 0
		await waitFor(() => seen.checked.length > 0)
		expect(peak('button')).toBeNull()
		seen.feedbacks.level_value.unsubscribe({ id: 'button' })
		await waitFor(() => !metered())
		expect(seen.status).toEqual(['connecting', 'ok'])
		expect(fake.published).toEqual([])
	}, 15000)

	it('asks for no meters while the connection has them off, and for those in use once they are on', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		peak('button')
		await sleep(200)
		expect(metered()).toBe(false)
		await instance.configUpdated({ host: address, meters: true })
		await waitFor(metered)
	}, 15000)

	it('stops an action waiting before Companion gives up on it, while its write carries on', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		fake.ackMs = 4850
		const start = Date.now()
		await seen.actions.strip_mute.callback({ options: { strip: 1210, bus: 0, set: 'toggle' } })
		const waited = Date.now() - start
		expect(waited).toBeGreaterThan(4300)
		expect(waited).toBeLessThan(4800)
		expect(fake.published).toEqual([])
		await waitFor(() => fake.published.length === 1)
		await sleep(100)
		expect(seen.log.filter((l) => l.startsWith('warn') && l.includes('acknowledge'))).toEqual([])
	}, 15000)

	it('leaves one connection when two settings changes overlap', async () => {
		await instance.init({ host: address })
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await Promise.all([
			instance.configUpdated({ host: address, peakHold: 1 }),
			instance.configUpdated({ host: address, peakHold: 3 }),
		])
		await waitFor(() => seen.status.at(-1) === InstanceStatus.Ok)
		await sleep(400)
		fake.received.length = 0
		await sleep(600)
		const polling = new Set(fake.received.filter((m) => m.channel === '/meta/connect').map((m) => m.clientId))
		expect(polling.size).toBe(1)
	})
})
