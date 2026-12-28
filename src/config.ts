import { isIPv6 } from 'node:net'
import type { SomeCompanionConfigField } from '@companion-module/base'
import { MAX_HOLD_S } from './meters.js'

export type ModuleConfig = {
	host: string
	/** Subscribe to the mixer's meters: levels, clips, gain reduction (off by default: it adds load on the Anubis) */
	meters?: boolean
	/** Also subscribe to the router's meters, for the analogue inputs and outputs (off by default) */
	ioMeters?: boolean
	/** How long a peak (and a clip) holds, in seconds, unless a feedback sets its own */
	peakHold?: number
}

export const DEFAULT_PEAK_HOLD_S = 2

/** The Anubis's web server, from what was typed: a name, an IPv4 or an IPv6 address */
export function anubisUrl(host: string): string {
	return `http://${isIPv6(host) ? `[${host}]` : host}`
}

export function GetConfigFields(): SomeCompanionConfigField[] {
	return [
		{
			type: 'static-text',
			id: 'info',
			label: 'Merging Anubis',
			value: 'Connects to the Anubis web UI (port 80). The Anubis must be in the Music mission.',
			width: 12,
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'Anubis IP address or hostname',
			width: 8,
			minLength: 1,
		},
		{
			type: 'checkbox',
			id: 'meters',
			label: 'Mixer meters',
			description:
				'Receive the mixer’s meters (every 100 ms): the level and clip of each strip and bus, and the gain reduction ' +
				'of each dynamics and de-esser in use. The Anubis sends every meter to every client that asks, which costs ' +
				'it a few percent of CPU per client: leave this off unless you use the meters.',
			default: false,
			width: 12,
		},
		{
			type: 'checkbox',
			id: 'ioMeters',
			label: 'Analogue I/O meters',
			description:
				'Also receive the router’s meters, for the levels of the analogue inputs (preamps) and outputs. A second ' +
				'stream from the Anubis, with its own CPU cost.',
			default: false,
			width: 12,
			isVisibleExpression: '$(options:meters)',
		},
		{
			type: 'number',
			id: 'peakHold',
			label: 'Peak hold (seconds)',
			description: 'How long peaks and clips are held, unless a button sets its own. 0: no hold.',
			default: DEFAULT_PEAK_HOLD_S,
			min: 0,
			max: MAX_HOLD_S,
			step: 0.5,
			width: 6,
			isVisibleExpression: '$(options:meters)',
		},
	]
}
