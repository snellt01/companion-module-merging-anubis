// Keeps a copy of the Anubis's state: join the CometD feed, read the whole
// state with one GET, then apply every change the feed pushes. Starts again
// from the top whenever the connection fails. Writes (from writes.ts) go
// out through the outbox (outbox.ts), only while connected and in the Music
// mission, and are checked against what comes back.

import { BayeuxListener, type BayeuxMessage } from './bayeux.js'
import { IO_METER_CHANNEL, METER_CHANNEL } from './meters.js'
import { AnubisModel, MUSIC_MISSION } from './model.js'
import { Outbox } from './outbox.js'
import { applyChange, type Json, type JsonObject } from './tree.js'
import type { Write } from './writes.js'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface AnubisEvents {
	log(level: LogLevel, message: string): void
	status(status: 'connecting' | 'ok' | 'failed', message?: string): void
	/** The whole state was (re)read */
	loaded(model: AnubisModel): void
	/** One or more changes were applied */
	changed(model: AnubisModel): void
	/** A meter push, as the Anubis sent it on `channel` (only the channels asked for with `setMeters`) */
	meters?(channel: string, value: Json): void
}

export interface AnubisOptions {
	/** Base URL, e.g. http://192.0.2.10 */
	url: string
	retryMs?: number
	/** How long to wait for a write to come back (default 2 s) */
	confirmMs?: number
	/** How long before a meter subscription that failed is tried again (default 5 s) */
	meterRetryMs?: number
}

type Change = { path: string; value: Json }

// After a change that adds or leaves out strips, sends or other items kept
// by id, the whole state is read again this long after the last one.
const REREAD_DELAY_MS = 1000

const NOT_CONNECTED = 'Not connected to the Anubis; nothing sent'

function isChange(data: unknown): data is Change {
	return typeof data === 'object' && data !== null && typeof (data as Change).path === 'string'
}

export class AnubisConnection {
	private tree: JsonObject | null = null
	private running = false
	private listener: BayeuxListener | null = null
	// Changes that arrive while the state is being read; applied after it.
	private early: Change[] | null = null
	private flushPending = false
	private wake: (() => void) | null = null
	// Joined, state read and current: writes may go
	private ready = false
	private readonly outbox: Outbox
	private rereadTimer: ReturnType<typeof setTimeout> | null = null
	// Changes that arrive while the state is read again; applied on top of it.
	private rereading: Change[] | null = null
	// The meter channels asked for, and those subscribed to on this connection
	private metersWanted = new Set<string>()
	private readonly metersJoined = new Set<string>()
	private metersChanging = false
	// A failure was logged on this connection: once is enough
	private meterFailed = false
	private meterRetry: ReturnType<typeof setTimeout> | null = null

	constructor(
		private readonly options: AnubisOptions,
		private readonly events: AnubisEvents,
	) {
		this.outbox = new Outbox({
			publish: async (write) => {
				if (!this.listener) throw new Error(NOT_CONNECTED)
				this.events.log('debug', `${write.description}: ${write.path} ${JSON.stringify(write.value)}`)
				await this.listener.publish({ path: write.path, value: write.value })
			},
			state: () => this.tree,
			refuse: () => this.refuse(),
			confirmMs: options.confirmMs ?? 2000,
		})
	}

	/** The state as the Anubis last reported it: what buttons show */
	get model(): AnubisModel | null {
		return this.tree ? new AnubisModel(this.tree) : null
	}

	/** The state with the writes still on their way: what the next write counts from */
	get target(): AnubisModel | null {
		return this.tree ? new AnubisModel(this.outbox.target(this.tree)) : null
	}

	/** Why nothing may be written now, or null when it may */
	private refuse(): string | null {
		if (!this.ready) return NOT_CONNECTED
		if (this.model?.mission !== MUSIC_MISSION) return "The Anubis isn't in the Music mission; nothing sent"
		return null
	}

	start(): void {
		if (this.running) return
		this.running = true
		void this.run()
	}

	async stop(): Promise<void> {
		this.running = false
		this.disconnected()
		this.wake?.()
		await this.listener?.stop()
	}

	/**
	 * The meter channels to receive (none at first). Can change at any time:
	 * a channel is subscribed to, or its subscription ended, while the
	 * connection stays up, and what's asked for is asked for again after
	 * reconnecting.
	 */
	setMeters(channels: string[]): void {
		this.metersWanted = new Set(channels.filter((c) => c === METER_CHANNEL || c === IO_METER_CHANNEL))
		void this.changeMeters()
	}

	/** Subscribe and unsubscribe, one at a time, until what's joined is what's wanted */
	private async changeMeters(): Promise<void> {
		const listener = this.listener
		if (this.metersChanging || !this.ready || !listener) return
		this.metersChanging = true
		try {
			while (this.ready && this.listener === listener) {
				const join = [...this.metersWanted].find((c) => !this.metersJoined.has(c))
				const leave = [...this.metersJoined].find((c) => !this.metersWanted.has(c))
				const channel = join ?? leave
				if (channel === undefined) break
				await listener.setSubscribed(channel, channel === join)
				if (this.listener !== listener) break
				if (channel === join) this.metersJoined.add(channel)
				else this.metersJoined.delete(channel)
			}
		} catch (e) {
			if (this.ready && this.listener === listener) {
				this.events.log(
					this.meterFailed ? 'debug' : 'warn',
					`Couldn't start or stop the meters, trying again: ${e instanceof Error ? e.message : String(e)}`,
				)
				this.meterFailed = true
				if (this.meterRetry) clearTimeout(this.meterRetry)
				this.meterRetry = setTimeout(() => {
					this.meterRetry = null
					void this.changeMeters()
				}, this.options.meterRetryMs ?? 5000)
			}
		} finally {
			this.metersChanging = false
		}
		// Connected again meanwhile: that connection's own call found this one busy
		if (this.listener !== listener) void this.changeMeters()
	}

	/** No more writes, and none on its way will be reported back */
	private disconnected(): void {
		this.ready = false
		this.metersJoined.clear()
		this.meterFailed = false
		if (this.meterRetry) clearTimeout(this.meterRetry)
		this.meterRetry = null
		if (this.rereadTimer) clearTimeout(this.rereadTimer)
		this.rereadTimer = null
		this.outbox.clear('The connection to the Anubis dropped')
	}

	/** Read the whole state again (a GET; nothing is sent to the mixer). */
	async refresh(): Promise<void> {
		if (!this.ready) return
		if (this.rereading) {
			// One is being read now, perhaps from before the latest change
			this.scheduleReread()
			return
		}
		const listener = this.listener
		this.rereading = []
		try {
			const tree = await this.readState()
			// Stopped, or connected again (and so read again), meanwhile
			if (!this.ready || this.listener !== listener) return
			for (const change of this.rereading) this.apply(tree, change, false)
			this.tree = tree
			this.events.loaded(new AnubisModel(tree))
			this.outbox.stateChanged()
		} finally {
			this.rereading = null
		}
	}

	private scheduleReread(): void {
		if (!this.running) return
		if (this.rereadTimer) clearTimeout(this.rereadTimer)
		this.rereadTimer = setTimeout(() => {
			this.rereadTimer = null
			this.refresh().catch((e) => this.events.log('debug', `reading the state again failed: ${String(e)}`))
		}, REREAD_DELAY_MS)
	}

	/**
	 * Send one write (see Outbox.write): true once the Anubis's state shows
	 * it, false when it didn't in time, null when a newer write to the same
	 * control took its place. Throws when not connected, outside the Music
	 * mission, or when the Anubis doesn't acknowledge it.
	 */
	async write(write: Write): Promise<boolean | null> {
		return this.outbox.write(write)
	}

	private async readState(): Promise<JsonObject> {
		const response = await fetch(`${this.options.url}/API/get_device_status:$`, {
			signal: AbortSignal.timeout(10000),
		})
		if (!response.ok) throw new Error(`reading state: HTTP ${response.status}`)
		const body = (await response.json()) as { data?: { value?: Json } }
		const value = body.data?.value
		if (typeof value !== 'object' || value === null || Array.isArray(value)) {
			throw new Error('reading state: unexpected reply')
		}
		return value
	}

	private async run(): Promise<void> {
		while (this.running) {
			const listener = new BayeuxListener(`${this.options.url}/cometd`, (m) => this.onMessage(m))
			this.listener = listener
			this.events.status('connecting')
			try {
				this.early = []
				await listener.join(['/ravenna/settings', '/ravenna/errors'])
				const listening = listener.listen()
				listening.catch(() => undefined) // awaited below
				const tree = await this.readState()
				if (!this.running) return // stopped while reading: the finally below cleans up
				for (const change of this.early) this.apply(tree, change, false)
				this.early = null
				this.tree = tree
				this.ready = true
				this.events.status('ok')
				this.events.loaded(new AnubisModel(tree))
				void this.changeMeters()
				await listening
			} catch (e) {
				if (this.running) {
					this.events.status('failed', e instanceof Error ? e.message : String(e))
					this.events.log('debug', `connection failed: ${String(e)}`)
				}
			} finally {
				this.disconnected()
				this.early = null
				await listener.stop()
			}
			if (this.running) {
				await new Promise<void>((resolve) => {
					const timer = setTimeout(resolve, this.options.retryMs ?? 5000)
					this.wake = () => {
						clearTimeout(timer)
						resolve()
					}
				})
				this.wake = null
			}
		}
	}

	/** Apply a change; unless replaying, one that adds or leaves out items kept by id has the state read again */
	private apply(tree: JsonObject, change: Change, watchShape = true): void {
		if (change.path === '$') {
			if (typeof change.value === 'object' && change.value !== null && !Array.isArray(change.value)) {
				for (const key of Object.keys(tree)) delete tree[key]
				Object.assign(tree, change.value)
			}
		} else if (!applyChange(tree, change.path, change.value, watchShape ? () => this.scheduleReread() : undefined)) {
			this.events.log('debug', `ignored change to ${change.path}`)
		}
	}

	private onMessage(message: BayeuxMessage): void {
		if (message.channel === '/ravenna/errors') {
			this.events.log('warn', `Anubis reported an error: ${JSON.stringify(message.data)}`)
			return
		}
		if (message.channel === METER_CHANNEL || message.channel === IO_METER_CHANNEL) {
			const wanted = this.metersWanted.has(message.channel)
			if (wanted && this.ready && isChange(message.data)) this.events.meters?.(message.channel, message.data.value)
			return
		}
		if (message.channel !== '/ravenna/settings' || !isChange(message.data)) return
		if (this.early) {
			this.early.push(message.data)
			return
		}
		if (!this.tree) return
		this.rereading?.push(message.data)
		this.apply(this.tree, message.data)
		// One update for each batch the long-poll delivers.
		if (!this.flushPending) {
			this.flushPending = true
			setImmediate(() => {
				this.flushPending = false
				if (!this.tree || !this.running) return
				this.events.changed(new AnubisModel(this.tree))
				this.outbox.stateChanged()
			})
		}
	}
}
