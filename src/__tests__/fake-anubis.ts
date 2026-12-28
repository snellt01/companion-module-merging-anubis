// A pretend Anubis for the tests: serves a state tree over
// GET /API/get_device_status:$ and a CometD long-polling feed at /cometd.
// It records every Bayeux message it receives, and in `forbidden` any that
// is neither a /meta/* protocol message nor a publish the test said to
// expect (`expect`). An expected publish is acknowledged, applied to the
// state and sent back on /ravenna/settings (`echo` says how).

import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { BayeuxMessage } from '../bayeux.js'
import { applyChange, type Json, type JsonObject } from '../tree.js'

export type Change = { path: string; value: Json }

const FIXTURE = new URL('./fixtures/anubis-state.json', import.meta.url)

export function fixtureState(): JsonObject {
	return JSON.parse(readFileSync(FIXTURE, 'utf8')) as JsonObject
}

export class FakeAnubis {
	state: JsonObject = fixtureState()
	readonly received: BayeuxMessage[] = []
	readonly forbidden: BayeuxMessage[] = []
	/** Accepted publishes on /service/ravenna/settings, in order */
	readonly published: Change[] = []
	/** What the Anubis sends back for an accepted publish; by default the change itself */
	echo: (change: Change) => Change[] = (change) => [change]
	stateReads = 0
	/** Accept any publish on /service/ravenna/settings, not only those expected */
	expectAny = false
	/** How long a publish takes to be answered, in ms */
	ackMs = 5
	/** Lose this many of the next publishes: no answer, the connection closed, the feed left alone */
	losePublishes = 0
	/** With `losePublishes`: they still take effect, only the answer is lost */
	lostTakeEffect = false
	/** Long-poll timeout the fake advises, in ms */
	pollTimeout = 200
	/** When set, state reads wait for this promise */
	holdStateReads: Promise<void> | null = null
	/** Most publish requests (POSTs to /cometd itself) open at once */
	maxPublishesAtOnce = 0
	private publishesOpen = 0

	private server: Server
	private queue: BayeuxMessage[] = []
	private waiting: (() => void) | null = null
	private nextClient = 1
	private dropClients = false
	private expected: string[] = []
	/** Refuse this many of the next subscriptions to a meter channel */
	refuseMeters = 0

	constructor() {
		this.server = createServer((req, res) => {
			void this.handle(req, res)
		})
	}

	async start(): Promise<string> {
		await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
		return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
	}

	async close(): Promise<void> {
		this.waiting?.()
		this.server.closeAllConnections()
		await new Promise<void>((resolve) => this.server.close(() => resolve()))
	}

	/** Push a change on /ravenna/settings, as the Anubis does when something changes */
	push(path: string, value: Json): void {
		this.queue.push({ channel: '/ravenna/settings', data: { path, value } })
		this.waiting?.()
	}

	/** Push a message on another channel (such as the meters), as the Anubis does */
	pushOn(channel: string, path: string, value: Json): void {
		this.queue.push({ channel, data: { path, value } })
		this.waiting?.()
	}

	/** The channels clients subscribed to, in order */
	subscriptions(): string[] {
		return this.received.filter((m) => m.channel === '/meta/subscribe').map((m) => String(m.subscription))
	}

	/** The channels subscribed to now: the last client's, less those it unsubscribed from */
	subscribedNow(): string[] {
		const now = new Set<string>()
		for (const m of this.received) {
			if (m.channel === '/meta/handshake') now.clear()
			else if (m.channel === '/meta/subscribe') now.add(String(m.subscription))
			else if (m.channel === '/meta/unsubscribe') now.delete(String(m.subscription))
		}
		return [...now]
	}

	/** Allow this publish on /service/ravenna/settings (any number of times) */
	expect(path: string, value: Json): void {
		this.expected.push(JSON.stringify({ path, value }))
	}

	/** Make the next /meta/connect fail and ask for a new handshake */
	dropClient(): void {
		this.dropClients = true
		this.waiting?.()
	}

	channelsReceived(): string[] {
		return this.received.map((m) => m.channel)
	}

	private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const url = decodeURIComponent(req.url ?? '')
		if (req.method === 'GET' && url === '/API/get_device_status:$') {
			this.stateReads++
			if (this.holdStateReads) await this.holdStateReads
			return this.json(res, { code: 200, error: 'Success', data: { path: '$', value: this.state } })
		}
		if (req.method !== 'POST' || !url.startsWith('/cometd')) {
			res.writeHead(404).end()
			return
		}
		const isPublish = url === '/cometd'
		if (isPublish) this.maxPublishesAtOnce = Math.max(this.maxPublishesAtOnce, ++this.publishesOpen)
		try {
			await this.cometd(req, res)
		} finally {
			if (isPublish) this.publishesOpen--
		}
	}

	private async cometd(req: IncomingMessage, res: ServerResponse): Promise<void> {
		let body = ''
		for await (const chunk of req) body += String(chunk)
		// Answer a little later, so publishes sent together would overlap
		if (req.url === '/cometd') await new Promise((resolve) => setTimeout(resolve, this.ackMs))
		const messages = JSON.parse(body) as BayeuxMessage[]
		const lost = req.url === '/cometd' && this.losePublishes > 0
		if (lost) this.losePublishes--
		if (lost && !this.lostTakeEffect) {
			req.socket.destroy()
			return
		}
		const replies: BayeuxMessage[] = []
		for (const m of messages) {
			this.received.push(m)
			if (m.channel.startsWith('/meta/')) {
				replies.push(...(await this.meta(m)))
			} else if (this.isExpected(m)) {
				const change = m.data as Change
				this.published.push(change)
				replies.push({ channel: m.channel, id: m.id, successful: true })
				for (const c of this.echo(change)) {
					applyChange(this.state, c.path, c.value)
					this.push(c.path, c.value)
				}
			} else {
				this.forbidden.push(m)
				replies.push({ channel: m.channel, id: m.id, successful: false, error: 'not allowed in tests' })
			}
		}
		if (lost) req.socket.destroy()
		else this.json(res, replies)
	}

	private isExpected(m: BayeuxMessage): boolean {
		if (m.channel !== '/service/ravenna/settings' || typeof m.data !== 'object' || m.data === null) return false
		if (this.expectAny) return true
		const { path, value } = m.data as Change
		return this.expected.includes(JSON.stringify({ path, value }))
	}

	private async meta(m: BayeuxMessage): Promise<BayeuxMessage[]> {
		const reply = { channel: m.channel, id: m.id, clientId: m.clientId, successful: true }
		switch (m.channel) {
			case '/meta/handshake':
				this.dropClients = false
				return [
					{
						...reply,
						clientId: `fake-${this.nextClient++}`,
						version: '1.0',
						supportedConnectionTypes: ['long-polling'],
						advice: { reconnect: 'retry', interval: 0, timeout: this.pollTimeout },
					},
				]
			case '/meta/subscribe':
				if (this.refuseMeters > 0 && String(m.subscription).includes('meter')) {
					this.refuseMeters--
					return [{ ...reply, subscription: m.subscription, successful: false, error: '403::refused' }]
				}
				return [{ ...reply, subscription: m.subscription }]
			case '/meta/connect': {
				if (this.queue.length === 0 && !this.dropClients) {
					await new Promise<void>((resolve) => {
						const timer = setTimeout(resolve, this.pollTimeout)
						this.waiting = () => {
							clearTimeout(timer)
							resolve()
						}
					})
					this.waiting = null
				}
				if (this.dropClients) {
					return [{ ...reply, successful: false, error: '402::Unknown client', advice: { reconnect: 'handshake' } }]
				}
				const events = this.queue
				this.queue = []
				return [reply, ...events]
			}
			default:
				return [reply]
		}
	}

	private json(res: ServerResponse, body: unknown): void {
		res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
	}
}
