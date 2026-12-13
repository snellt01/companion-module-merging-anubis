import { afterEach, describe, expect, it } from 'vitest'
import { AnubisConnection } from '../anubis.js'
import { parseSnapChoice, snapChoices, snapStripChoices } from '../feedbacks.js'
import { AnubisModel } from '../model.js'
import { applyChange } from '../tree.js'
import { isAllowedWrite, RECALL_SNAP_PATH, recallSnap, WriteRefused } from '../writes.js'
import { FakeAnubis, fixtureState } from './fake-anubis.js'

const MIX = '$._oem_ui_process_engine.music.mixer'
const BLOCK = (input: number, block: string) => `${MIX}.inputs[?(@.id==${input})][0].${block}`

const model = () => new AnubisModel(fixtureState())
const withDeesser = () => {
	const tree = fixtureState()
	applyChange(tree, MIX, { deesser_authorized: true })
	return new AnubisModel(tree)
}

describe('snap lists', () => {
	it('lists stored EQ and dynamics snaps, factory ones marked, and no de-esser without its licence', () => {
		expect(snapChoices(model())).toEqual([
			{ id: 'eq:0', label: 'EQ: EQ RESET (factory)' },
			{ id: 'eq:6', label: 'EQ: Vocal' },
			{ id: 'dynamics:0', label: 'Dynamics: DYNAMICS RESET (factory)' },
			{ id: 'dynamics:3', label: 'Dynamics: Gentle' },
		])
	})

	it('adds the de-esser snaps when the mixer has the licence', () => {
		expect(snapChoices(withDeesser()).map((c) => c.id)).toContain('deesser:1')
	})

	it('offers music and DAW input channels, a linked pair once, no cue returns', () => {
		expect(snapStripChoices(model())).toEqual([
			{ id: 1000, label: 'MIC 1' },
			{ id: 1001, label: 'MIC 2' },
			{ id: 1002, label: 'LINE 1 + LINE 2' },
			{ id: 1200, label: 'Stream-L + Stream-R' },
			{ id: 1210, label: 'Stream 3' },
		])
	})

	it('reads a list entry back', () => {
		expect(parseSnapChoice('dynamics:3')).toEqual({ category: 'dynamics', id: 3 })
		expect(parseSnapChoice('reverb:1')).toBeNull()
		expect(parseSnapChoice('eq:x')).toBeNull()
		expect(parseSnapChoice('eq:1:2')).toBeNull()
	})
})

describe('recallSnap', () => {
	it("sends recall_from_subset naming the channel's input block, as the web UI does", () => {
		const write = recallSnap(model(), 1000, 'eq', 6)
		expect(write).toMatchObject({
			path: RECALL_SNAP_PATH,
			value: { category: 'eq', id: 6, path: BLOCK(1000, 'eq') },
			control: 'strip 1000 eq snap',
			description: 'Recall EQ snap Vocal onto MIC 1',
		})
		expect(isAllowedWrite(write)).toBe(true)
	})

	it('writes a linked pair once, to its first strip', () => {
		const write = recallSnap(model(), 1002, 'dynamics', 0)
		expect(write.value).toEqual({ category: 'dynamics', id: 0, path: BLOCK(1002, 'dynamics') })
		expect(write.description).toBe('Recall Dynamics snap DYNAMICS RESET onto LINE 1 (linked pair)')
		expect(() => recallSnap(model(), 1003, 'dynamics', 0)).toThrow(/hidden half/)
	})

	it('refuses empty slots, missing strips and strips without snaps', () => {
		expect(() => recallSnap(model(), 1000, 'eq', 1)).toThrow(WriteRefused)
		expect(() => recallSnap(model(), 1000, 'eq', 99)).toThrow(WriteRefused)
		expect(() => recallSnap(model(), 4242, 'eq', 6)).toThrow(/no strip/)
		expect(() => recallSnap(model(), 4, 'eq', 6)).toThrow(/no snaps/)
		expect(() => recallSnap(model(), -1, 'eq', 6)).toThrow(WriteRefused)
	})

	it('refuses de-esser snaps without the licence, and allows them with it', () => {
		expect(() => recallSnap(model(), 1000, 'deesser', 1)).toThrow(/licence/)
		expect(recallSnap(withDeesser(), 1000, 'deesser', 1).value).toEqual({
			category: 'deesser',
			id: 1,
			path: BLOCK(1000, 'deesser'),
		})
	})

	it('refuses other snap types', () => {
		expect(() => recallSnap(model(), 1000, 'reverb' as never, 0)).toThrow(WriteRefused)
	})
})

describe('isAllowedWrite for snap recalls', () => {
	const recall = (value: Record<string, unknown>) => isAllowedWrite({ path: RECALL_SNAP_PATH, value: value as never })

	it('allows only {category, id, path} onto a channel block of the same category', () => {
		expect(recall({ category: 'eq', id: 6, path: BLOCK(1000, 'eq') })).toBe(true)
		expect(recall({ category: 'deesser', id: 17, path: BLOCK(1000, 'deesser') })).toBe(true)
		expect(recall({ category: 'eq', id: 6, path: BLOCK(1000, 'dynamics') })).toBe(false)
		expect(recall({ category: 'reverb', id: 1, path: `${MIX}.busses[?(@.id==7)][0].reverb` })).toBe(false)
		expect(recall({ category: 'eq', id: 6, path: `${MIX}.busses[?(@.id==7)][0].eq` })).toBe(false)
		expect(recall({ category: 'eq', id: 18, path: BLOCK(1000, 'eq') })).toBe(false)
		expect(recall({ category: 'eq', id: '6', path: BLOCK(1000, 'eq') })).toBe(false)
		expect(recall({ category: 'eq', id: 6, path: `${BLOCK(1000, 'eq')}.x` })).toBe(false)
		expect(recall({ category: 'eq', id: 6, path: BLOCK(1000, 'eq'), name: 'x' })).toBe(false)
		expect(recall({ category: 'eq', id: 6 })).toBe(false)
	})

	it('allows no other action', () => {
		const value = { category: 'eq', id: 6, path: BLOCK(1000, 'eq') }
		for (const action of ['store_to_subset', 'delete_subset', 'update_subset', 'load_from_preset']) {
			expect(isAllowedWrite({ path: `$.actions.${action}`, value })).toBe(false)
		}
		expect(isAllowedWrite({ path: '$.actions', value: { recall_from_subset: value } })).toBe(false)
	})
})

describe('recalling a snap through the pretend Anubis', () => {
	let fake: FakeAnubis | null = null
	let connection: AnubisConnection | null = null

	afterEach(async () => {
		await connection?.stop()
		await fake?.close()
	})

	it('publishes the recall once and nothing else', async () => {
		fake = new FakeAnubis()
		const url = await fake.start()
		let latest: AnubisModel | null = null
		connection = new AnubisConnection(
			{ url, retryMs: 50 },
			{ log: () => undefined, status: () => undefined, loaded: (m) => (latest = m), changed: (m) => (latest = m) },
		)
		const value = { category: 'eq', id: 6, path: BLOCK(1210, 'eq') }
		fake.expect(RECALL_SNAP_PATH, value)
		connection.start()
		const end = Date.now() + 3000
		while (!latest && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
		expect(await connection.write(recallSnap(latest!, 1210, 'eq', 6))).toBe(true)
		expect(fake.published).toEqual([{ path: RECALL_SNAP_PATH, value }])
		expect(fake.forbidden).toEqual([])
	})
})
