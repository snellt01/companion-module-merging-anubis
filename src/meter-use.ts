// Which meters the buttons use. The Anubis's meters are asked for only while
// a feedback reads them: each meter feedback says so every time it runs
// (Companion has no "added" call for feedbacks, only "removed"), and the
// subscription ends a little after the last one is gone. Companion runs the
// feedbacks of every button, on whatever page, so a button counts from when
// it's made to when it's removed, not only while it's on screen.

import { IO_METER_CHANNEL, METER_CHANNEL } from './meters.js'

/** How long a channel stays subscribed after its last user goes: editing a button removes and adds its feedbacks */
export const LINGER_MS = 5000

/** The CometD channel a meter comes on, from its key (`strip_<id>`, `level_io_<module>_<n>`, `gr_bus_<id>` …) */
export function meterChannel(key: string): string {
	return /^(level_)?io_/.test(key) ? IO_METER_CHANNEL : METER_CHANNEL
}

export class MeterUse {
	/** Feedback id → the channel it reads */
	private readonly users = new Map<string, string>()
	private readonly leaving = new Map<string, ReturnType<typeof setTimeout>>()
	private readonly active = new Set<string>()

	/** @param changed called when the channels in use change */
	constructor(
		private readonly changed: () => void,
		private readonly lingerMs = LINGER_MS,
	) {}

	/** A feedback reads this meter (called each time it runs; its options may have changed) */
	use(feedbackId: string, key: string): void {
		const channel = meterChannel(key)
		const before = this.users.get(feedbackId)
		if (before === channel) return
		this.users.set(feedbackId, channel)
		if (before !== undefined) this.left(before)
		const timer = this.leaving.get(channel)
		if (timer) clearTimeout(timer)
		this.leaving.delete(channel)
		if (this.active.has(channel)) return
		this.active.add(channel)
		this.changed()
	}

	/** A feedback was removed or disabled */
	release(feedbackId: string): void {
		const channel = this.users.get(feedbackId)
		if (channel === undefined) return
		this.users.delete(feedbackId)
		this.left(channel)
	}

	/** The channels in use */
	get channels(): string[] {
		return [...this.active]
	}

	/** The feedbacks that read a channel, or any */
	feedbacks(channel?: string): string[] {
		return [...this.users].filter(([, c]) => channel === undefined || c === channel).map(([id]) => id)
	}

	stop(): void {
		for (const timer of this.leaving.values()) clearTimeout(timer)
		this.leaving.clear()
	}

	private left(channel: string): void {
		if (this.leaving.has(channel) || this.feedbacks(channel).length > 0) return
		this.leaving.set(
			channel,
			setTimeout(() => {
				this.leaving.delete(channel)
				this.active.delete(channel)
				this.changed()
			}, this.lingerMs),
		)
	}
}
