import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AnubisConnection } from '../anubis.js'
import { applyChange, withChange } from '../tree.js'
import { AnubisModel } from '../model.js'
import { busMaster, busRef, monitorsToCue, stripFader, stripMute } from '../writes.js'
import { FakeAnubis, fixtureState } from './fake-anubis.js'

const MIX = '$._oem_ui_process_engine.music.mixer'
const SEND = (strip: number, bus: number) => `${MIX}.strips[?(@.id==${strip})][0].sends[?(@.id==${bus})][0]`
const sleep = async (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
	const end = Date.now() + ms
	while (!check()) {
		if (Date.now() > end) throw new Error('timed out')
		await sleep(5)
	}
}

describe('writes on their way', () => {
	let fake: FakeAnubis
	let connection: AnubisConnection
	let events: string[]

	const connect = async (options: { confirmMs?: number } = {}): Promise<void> => {
		const url = await fake.start()
		connection = new AnubisConnection(
			{ url, retryMs: 50, ...options },
			{
				log: () => undefined,
				status: (s) => events.push(s),
				loaded: () => events.push('loaded'),
				changed: () => undefined,
			},
		)
		connection.start()
		await waitFor(() => events.includes('loaded') || fake.holdStateReads !== null)
	}
	/** As the module does: build from the state plus what's on its way */
	const step = async (by: number) => {
		const write = stripFader(connection.target!, 1210, 0, { by })
		return write ? connection.write(write) : true
	}
	const fader = () => connection.model!.strip(1210)!.sends.get(0)!.gain
	/** The Anubis reports changes `ms` late, all that are due at once */
	const reportLate = (ms: number) => {
		const push = fake.push.bind(fake)
		let due: [string, any][] = []
		fake.push = (path, value) => {
			if (due.length === 0) {
				setTimeout(() => {
					const now = due
					due = []
					for (const [p, v] of now) push(p, v)
				}, ms)
			}
			due.push([path, value])
		}
	}

	beforeEach(() => {
		fake = new FakeAnubis()
		fake.expectAny = true
		events = []
	})
	afterEach(async () => {
		await connection.stop()
		await fake.close()
		expect(fake.forbidden).toEqual([])
	})

	it.each([5, 25, 60])('counts every dial step, %i ms apart', async (gap) => {
		reportLate(50)
		await connect()
		const from = fader()
		const results: Promise<boolean | null>[] = []
		for (let i = 0; i < 20; i++) {
			results.push(step(-1))
			await sleep(gap)
		}
		expect(await Promise.all(results)).not.toContain(false)
		expect(fader()).toBe(from - 200)
	})

	it('counts steps back and forth', async () => {
		reportLate(50)
		await connect()
		const from = fader()
		for (const by of [-1, -1, -1, 1, 1, -1, 1]) {
			void step(by)
			await sleep(30)
		}
		await sleep(300)
		expect(fader()).toBe(from - 10)
	})

	it('undoes a toggle pressed twice before the first is reported', async () => {
		reportLate(80)
		await connect()
		for (const strip of [1210, 1200]) {
			// 1200 is a linked pair, written as link_mute
			const was = connection.model!.strip(strip)!.sends.get(0)!.mute
			const first = stripMute(connection.target!, strip, 0, 'toggle')!
			void connection.write(first)
			const second = stripMute(connection.target!, strip, 0, 'toggle')!
			expect(Object.values(first.value)).toEqual([!was])
			expect(Object.values(second.value)).toEqual([was])
			void connection.write(second)
			await sleep(200)
		}
	})

	it('knows where the Anubis reports a write that shows elsewhere', async () => {
		await connect()
		// Nothing comes back: the pretend Anubis doesn't report these where a real one does
		const ignore = (): void => undefined
		connection.write(monitorsToCue(connection.target!, 3, 'on')!).catch(ignore)
		expect(connection.target!.bus(3)!.monitorsToCue).toBe(true)
		connection.write(busRef(connection.target!, 0)).catch(ignore)
		expect(connection.target!.bus(0)!.masterGain).toBe(connection.target!.refLevel)
	})

	it('never lets an older write overtake a newer one', async () => {
		await connect()
		const to = async (db: number) => connection.write(stripFader(connection.target!, 1210, 0, { to: db })!)
		const first = to(-10)
		await sleep(20)
		const second = to(-20)
		// A busy moment: the timer that would have sent the second is late
		const end = Date.now() + 80
		while (Date.now() < end);
		const third = to(-30)
		expect(await Promise.all([first, second, third])).toEqual([true, null, true])
		expect(fake.published.map((c) => c.value)).toEqual([{ gain: -100 }, { gain: -300 }])
		expect(fader()).toBe(-300)
	})

	it('does not report a write as lost because a newer one overtook it', async () => {
		reportLate(120)
		await connect({ confirmMs: 400 })
		const results: Promise<boolean | null>[] = []
		for (const db of [-10, -11, -12, -13, -14, -15]) {
			results.push(connection.write(stripFader(connection.target!, 1210, 0, { to: db })!))
			await sleep(55)
		}
		expect(await Promise.all(results)).not.toContain(false)
		expect(fader()).toBe(-150)
	})

	it('stops soon after the dials do when the Anubis is slow to acknowledge', async () => {
		fake.ackMs = 80
		await connect()
		for (let i = 1; i <= 40; i++) {
			void connection.write(stripFader(connection.target!, 1210, 0, { to: -10 - i / 10 })!)
			void connection.write(busMaster(connection.target!, 3, { to: -10 - i / 10 })!)
			await sleep(25)
		}
		const stopped = Date.now()
		await waitFor(() => fader() === -140 && connection.model!.bus(3)!.masterGain === -140)
		// One each in hand and one each waiting, at most
		expect(Date.now() - stopped).toBeLessThan(500)
		expect(fake.maxPublishesAtOnce).toBe(1)
	})

	it('sends nothing outside the Music mission', async () => {
		applyChange(fake.state, '$.identity', { anubis_mission: 1 })
		await connect()
		const write = stripFader(connection.target!, 1210, 0, { to: -10 })!
		await expect(connection.write(write)).rejects.toThrow('Music mission')
		fake.push('$.identity', { anubis_mission: 3 })
		await waitFor(() => connection.model!.mission === 3)
		expect(await connection.write(write)).toBe(true)
		expect(fake.published).toHaveLength(1)
	})

	it('gives up what is on its way when the connection drops', async () => {
		reportLate(10000)
		await connect()
		// The first is sent and not reported back, the second not sent yet
		const results = Promise.allSettled([step(-1), step(-1)])
		await sleep(20)
		fake.dropClient()
		expect((await results).map((r) => r.status)).toEqual(['rejected', 'rejected'])
		expect(connection.target!.strip(1210)).toEqual(connection.model!.strip(1210))
	})

	it('says nothing more once stopped, even while reading the state', async () => {
		let release = (): void => undefined
		fake.holdStateReads = new Promise((resolve) => (release = resolve))
		await connect()
		await waitFor(() => fake.stateReads === 1)
		await connection.stop()
		const before = [...events]
		release()
		await sleep(100)
		expect(events).toEqual(before)
	})
})

describe('withChange', () => {
	it('changes a copy, and only along the path', () => {
		const tree = fixtureState()
		const changed = withChange(tree, SEND(1210, 0), { gain: -77 })
		expect(new AnubisModel(changed).strip(1210)!.sends.get(0)!.gain).toBe(-77)
		expect(tree).toEqual(fixtureState())
		expect(changed.identity).toBe(tree.identity)
	})

	it('ignores a path that is not there', () => {
		const tree = fixtureState()
		expect(withChange(tree, SEND(9999, 0), { gain: 0 })).toEqual(tree)
		expect(withChange(tree, '$.actions.recall_from_subset', { id: 1 })).toEqual(tree)
	})
})
