// Writes on their way to the Anubis: at most one waiting per control, the
// latest value winning, sent one at a time, each control at most every
// 50 ms (as the web UI does). Until the Anubis reports a write back, the
// outbox knows what the state is about to be (`target`), so that a run of
// dial steps, or a second press of a toggle, counts from there rather than
// from a state that is still catching up.

import { AnubisModel } from './model.js'
import { type JsonObject, withChange } from './tree.js'
import type { Write } from './writes.js'

/** Like the web UI: one publish per control every 50 ms */
export const MIN_INTERVAL_MS = 50

export interface OutboxOptions {
	/** Publish one write; resolves when the Anubis acknowledges it */
	publish(write: Write): Promise<void>
	/** The Anubis's state as last reported */
	state(): JsonObject | null
	/** Why nothing may be sent now, or null when it may */
	refuse(): string | null
	/** How long to wait for a write to come back */
	confirmMs: number
}

interface Job {
	write: Write
	resolve(result: boolean | null): void
	reject(error: Error): void
	/** The Anubis acknowledged it; now waiting for the state to show it */
	acknowledged: boolean
	/** The state showed it before the acknowledgement came */
	seen: boolean
	timer: ReturnType<typeof setTimeout> | null
}

export class Outbox {
	/** Not sent yet: the latest write to each control, in the order the controls were first touched */
	private waiting = new Map<string, Job>()
	/** Sent and not reported back yet: the latest to each control */
	private sent = new Map<string, Job>()
	private lastSent = new Map<string, number>()
	private sending = false
	private timer: ReturnType<typeof setTimeout> | null = null

	constructor(private readonly options: OutboxOptions) {}

	/**
	 * Queue a write. Resolves true once the Anubis's state shows it, false
	 * when it didn't in time, and null when a newer write to the same control
	 * took its place (before or after it was sent). Rejects when nothing may
	 * be sent, the connection drops, or the Anubis doesn't acknowledge it.
	 */
	async write(write: Write): Promise<boolean | null> {
		const refused = this.options.refuse()
		if (refused !== null) throw new Error(refused)
		return new Promise((resolve, reject) => {
			this.waiting.get(write.control)?.resolve(null)
			// A control already waiting keeps its place, so none is starved
			this.waiting.set(write.control, {
				write,
				resolve,
				reject,
				acknowledged: false,
				seen: false,
				timer: null,
			})
			void this.pump()
		})
	}

	/** The state as it will be once every write on its way has landed */
	target(state: JsonObject): JsonObject {
		for (const jobs of [this.sent, this.waiting]) {
			for (const { write } of jobs.values()) {
				for (const { path, value } of write.shows ?? [write]) state = withChange(state, path, value)
			}
		}
		return state
	}

	/** The state changed: settle the writes it shows */
	stateChanged(): void {
		for (const job of [...this.sent.values()]) {
			if (!this.shown(job)) continue
			if (job.acknowledged) this.settle(job, true)
			else job.seen = true
		}
	}

	/** Drop every write on its way (the connection is gone) */
	clear(reason: string): void {
		if (this.timer) clearTimeout(this.timer)
		this.timer = null
		const jobs = [...this.sent.values(), ...this.waiting.values()]
		this.sent.clear()
		this.waiting.clear()
		for (const job of jobs) {
			if (job.timer) clearTimeout(job.timer)
			job.reject(new Error(reason))
		}
	}

	private shown(job: Job): boolean {
		const state = this.options.state()
		return state !== null && job.write.confirmed(new AnubisModel(state))
	}

	private settle(job: Job, result: boolean | null): void {
		if (job.timer) clearTimeout(job.timer)
		if (this.sent.get(job.write.control) === job) this.sent.delete(job.write.control)
		job.resolve(result)
	}

	private async pump(): Promise<void> {
		if (this.sending) return
		this.sending = true
		try {
			for (let job = this.next(); job; job = this.next()) await this.send(job)
		} finally {
			this.sending = false
		}
	}

	/** The next write whose control may be sent now; when there's none yet, comes back for it */
	private next(): Job | null {
		if (this.timer) clearTimeout(this.timer)
		this.timer = null
		const now = Date.now()
		let soonest = Infinity
		for (const [control, job] of this.waiting) {
			const wait = (this.lastSent.get(control) ?? 0) + MIN_INTERVAL_MS - now
			if (wait <= 0) {
				this.waiting.delete(control)
				return job
			}
			soonest = Math.min(soonest, wait)
		}
		if (soonest !== Infinity) this.timer = setTimeout(() => void this.pump(), soonest)
		return null
	}

	private async send(job: Job): Promise<void> {
		const { write } = job
		const refused = this.options.refuse()
		if (refused !== null) {
			job.reject(new Error(refused))
			return
		}
		// One still waiting to be reported back is overtaken: that isn't a failure
		const overtaken = this.sent.get(write.control)
		if (overtaken) this.settle(overtaken, null)
		this.sent.set(write.control, job)
		this.lastSent.set(write.control, Date.now())
		try {
			await this.options.publish(write)
		} catch (e) {
			if (this.sent.get(write.control) === job) this.sent.delete(write.control)
			job.reject(e instanceof Error ? e : new Error(String(e)))
			return
		}
		if (this.sent.get(write.control) !== job) return // cleared meanwhile
		job.acknowledged = true
		// After overtaking another, a state that already matches may only be
		// the one from before both: wait to see it change
		if ((!overtaken || job.seen) && this.shown(job)) {
			this.settle(job, true)
			return
		}
		job.timer = setTimeout(() => this.settle(job, this.shown(job)), this.options.confirmMs)
	}
}
