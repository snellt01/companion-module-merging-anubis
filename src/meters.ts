// Meters: levels, clips and gain reduction, from the Anubis's meter pushes.
//
// Only when the connection allows them (both options are off by default) and
// a button uses them (meter-use.ts):
//
// - "Mixer meters" subscribes to /ravenna/monitoring_meters, which the
//   Anubis pushes every 100 ms with every meter of the Music mission at
//   once: each input and bus, and the EQ, dynamics and de-esser stages.
// - "Analogue I/O meters" subscribes to /ravenna/meter, the router's
//   meters (also every 100 ms), of which the module shows the analogue
//   inputs and outputs.
//
// Each subscriber costs the Anubis some CPU (it sends every meter to every
// client), hence opt-in. Nothing is ever published for meters: peak holds
// and their reset are the module's own.
//
// Levels are linear, with 65536 at 0 dBFS. The Anubis sends no
// gain-reduction value. Its own UI shows the dynamics output level minus
// the input level, which includes makeup gain; the actual gain reduction is
//   GR = dB(dyn_in) − dB(dyn_out) + makeup
// in dB, positive when the signal is turned down. The de-esser has no
// makeup, so its reduction is dB(deesser_in) − dB(deesser_out).

import type { Json, JsonObject } from './tree.js'

export const METER_CHANNEL = '/ravenna/monitoring_meters'
export const IO_METER_CHANNEL = '/ravenna/meter'

const FULL_SCALE = 65536
/** Below this input level (about −70 dBFS) the integer steps make GR noise: read as 0 */
export const MIN_LEVEL = 20
/** Highest GR shown, for an output of 0 against a live input (a gate closing) */
export const MAX_GR = 60
/** A level of 0 (silence) reads as this, in dBFS; one step above 0 is −96.3 */
export const FLOOR_DB = -100
/** At or below this a strip's level counts as off for its post-fader value, as in the Anubis's web UI */
export const POST_FADER_OFF_DB = -72

/**
 * A strip's post-fader level as the Anubis's web UI works it out: its
 * (pre-everything) level plus its send gain on the bus, in tenths of a dB.
 * Nothing else (no EQ, dynamics, pan or mute), as the web UI. Off below
 * −72 dB, and when the strip has no send on that bus.
 */
export function postFaderDb(db: number, sendGainTenths: number | undefined): number {
	if (sendGainTenths === undefined || db <= POST_FADER_OFF_DB) return FLOOR_DB
	return Math.max(FLOOR_DB, db + sendGainTenths / 10)
}

/** What a level reads as for silence (a reading at the floor) */
export const SILENCE = '-∞'

/** A level as a value to show: dBFS, or "-∞" for silence */
export function levelValue(db: number | undefined): number | string | undefined {
	return db !== undefined && db <= FLOOR_DB ? SILENCE : db
}
/** Longest peak hold, in seconds */
export const MAX_HOLD_S = 60
/** The bit of `ov_clips` the web UI shows as a clip */
const CLIP_BIT = 2

// ---- What is metered ----

/** One dynamics or de-esser stage the module meters for gain reduction: an input (a linked pair as one) or a bus */
export interface DynamicsBlock {
	/** Option value: `gr_strip_<id>`, `gr_bus_<id>` or `deesser_strip_<id>` */
	key: string
	kind: 'strip' | 'bus'
	stage: 'dynamics' | 'deesser'
	/** Strip id or bus id */
	id: number
	name: string
	/** The ids its levels have in the stage's in / out lists: input ids, or bus id × 2 and × 2 + 1 */
	meterIds: number[]
	/** Makeup gain, tenths of a dB (0 for a de-esser) */
	makeup: number
}

/** Where one meter channel's level comes from */
export type ChannelSource =
	| { from: 'strip'; id: number }
	| { from: 'bus'; id: number; index: number }
	| { from: 'io'; module: number; direction: 'ins' | 'outs'; index: number }

export interface LevelChannel {
	/** Option value: `level_strip_<id>`, `level_bus_<id>_l`, `level_io_<module>_<n>` */
	key: string
	/** Label for its own level */
	name: string
	source: ChannelSource
}

/** A level meter as a button shows it: one channel, or two for a pair, a bus or a stereo connector */
export interface LevelMeter {
	/** Option value: `strip_<id>`, `bus_<id>` or `io_<module>` */
	key: string
	kind: 'strip' | 'bus' | 'io'
	name: string
	channels: LevelChannel[]
}

// ---- The pushes ----

interface Reading {
	level: number
	clip: boolean
}

/** One /ravenna/monitoring_meters push, by id */
export interface MusicMeters {
	strips: Map<number, Reading>
	busses: Map<number, Reading[]>
	dynIn: Map<number, number>
	dynOut: Map<number, number>
	deesserIn: Map<number, number>
	deesserOut: Map<number, number>
}

/** One /ravenna/meter push: each router module's input and output channels */
export type IoMeters = Map<number, { ins: Reading[]; outs: Reading[] }>

function isObject(v: Json | undefined): v is JsonObject {
	return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function readings(entry: JsonObject): Reading[] {
	const levels = Array.isArray(entry.levels) ? entry.levels : []
	const clips = Array.isArray(entry.ov_clips) ? entry.ov_clips : []
	return levels.map((l, i) => ({
		level: typeof l === 'number' ? l : 0,
		clip: typeof clips[i] === 'number' && (clips[i] & CLIP_BIT) !== 0,
	}))
}

function byId(list: Json | undefined): Map<number, Reading[]> {
	const result = new Map<number, Reading[]>()
	if (!Array.isArray(list)) return result
	for (const entry of list) {
		if (!isObject(entry) || typeof entry.id !== 'number') continue
		const r = readings(entry)
		if (r.length > 0) result.set(entry.id, r)
	}
	return result
}

function firstLevels(list: Json | undefined): Map<number, number> {
	return new Map([...byId(list)].map(([id, r]) => [id, r[0].level]))
}

/** A monitoring_meters push; null when it isn't one */
export function parseMusicMeters(value: Json): MusicMeters | null {
	if (!isObject(value) || !Array.isArray(value.dyn_in) || !Array.isArray(value.dyn_out)) return null
	return {
		strips: new Map([...byId(value.strips)].map(([id, r]) => [id, r[0]])),
		busses: byId(value.busses),
		dynIn: firstLevels(value.dyn_in),
		dynOut: firstLevels(value.dyn_out),
		deesserIn: firstLevels(value.deesser_in),
		deesserOut: firstLevels(value.deesser_out),
	}
}

/** A /ravenna/meter push (`{state: {_modules: [...]}}`); null when it isn't one */
export function parseIoMeters(value: Json): IoMeters | null {
	if (!isObject(value) || !isObject(value.state) || !Array.isArray(value.state._modules)) return null
	const result: IoMeters = new Map()
	for (const m of value.state._modules) {
		if (!isObject(m) || typeof m.id !== 'number' || !isObject(m.meters)) continue
		const side = (s: Json | undefined) => (isObject(s) ? readings(s) : [])
		result.set(m.id, { ins: side(m.meters.ins), outs: side(m.meters.outs) })
	}
	return result
}

// ---- Values ----

export function toDb(level: number): number {
	return level <= 0 ? FLOOR_DB : Math.max(FLOOR_DB, 20 * Math.log10(level / FULL_SCALE))
}

/** To one decimal, as shown */
export function round1(value: number): number {
	return Math.round(value * 10) / 10
}

/** Gain reduction in dB (0…MAX_GR) from one channel's levels. A quiet input reads 0. */
export function gainReduction(levelIn: number, levelOut: number, makeupTenths: number): number {
	if (levelIn < MIN_LEVEL) return 0
	if (levelOut <= 0) return MAX_GR
	const gr = toDb(levelIn) - toDb(levelOut) + makeupTenths / 10
	return Math.min(MAX_GR, Math.max(0, gr))
}

/** A block's gain reduction: the larger of its channels; null when none of them is in the push */
export function blockGainReduction(block: DynamicsBlock, meters: MusicMeters): number | null {
	const input = block.stage === 'deesser' ? meters.deesserIn : meters.dynIn
	const output = block.stage === 'deesser' ? meters.deesserOut : meters.dynOut
	let result: number | null = null
	for (const id of block.meterIds) {
		const levelIn = input.get(id)
		const levelOut = output.get(id)
		if (levelIn === undefined || levelOut === undefined) continue
		const gr = gainReduction(levelIn, levelOut, block.makeup)
		result = result === null ? gr : Math.max(result, gr)
	}
	return result
}

/** One channel's level in a push; null when it isn't there */
export function channelReading(source: ChannelSource, music: MusicMeters | null, io: IoMeters | null): Reading | null {
	if (source.from === 'strip') return music?.strips.get(source.id) ?? null
	if (source.from === 'bus') return music?.busses.get(source.id)?.[source.index] ?? null
	return io?.get(source.module)?.[source.direction][source.index] ?? null
}

// ---- Peak hold ----

/** Enough history for the longest hold at the Anubis's 10 pushes a second, with room to spare */
const HISTORY = MAX_HOLD_S * 12

class History {
	readonly times = new Float64Array(HISTORY)
	readonly values = new Float32Array(HISTORY)
	readonly clips = new Uint8Array(HISTORY)
	/** Next slot to write */
	head = 0
	count = 0

	add(now: number, value: number, clip: boolean): void {
		this.times[this.head] = now
		this.values[this.head] = value
		this.clips[this.head] = clip ? 1 : 0
		this.head = (this.head + 1) % HISTORY
		this.count = Math.min(HISTORY, this.count + 1)
	}

	latest(): number {
		return this.values[(this.head + HISTORY - 1) % HISTORY]
	}

	/** Newest first, back to (but not before) `since`; always the newest */
	*since(since: number): Generator<number> {
		for (let n = 0; n < this.count; n++) {
			const i = (this.head + HISTORY - 1 - n) % HISTORY
			if (n > 0 && this.times[i] < since) return
			yield i
		}
	}
}

/**
 * The module's meter readings, each with its recent history, so that any
 * peak-hold time up to MAX_HOLD_S can be read: the peak is the highest
 * reading within the hold time (the current one when the hold is 0), and a
 * clip shows for the hold time after it happened.
 */
export class MeterStore {
	private history = new Map<string, History>()
	/** Readings before this are ignored by peaks and clips (reset) */
	private resetAt = -Infinity

	/** @param holdMs the default hold time (the connection's) */
	constructor(public holdMs: number) {}

	record(key: string, value: number, now: number, clip = false): void {
		let h = this.history.get(key)
		if (!h) {
			h = new History()
			this.history.set(key, h)
		}
		h.add(now, value, clip)
	}

	current(key: string): number | undefined {
		const h = this.history.get(key)
		return h ? round1(h.latest()) : undefined
	}

	private window(holdMs: number | undefined, now: number): number {
		const hold = Math.min(MAX_HOLD_S * 1000, Math.max(0, holdMs ?? this.holdMs))
		return Math.max(now - hold, this.resetAt)
	}

	peak(key: string, now: number, holdMs?: number): number | undefined {
		const h = this.history.get(key)
		if (!h) return undefined
		let peak = -Infinity
		for (const i of h.since(this.window(holdMs, now))) peak = Math.max(peak, h.values[i])
		return round1(peak)
	}

	clipped(key: string, now: number, holdMs?: number): boolean {
		const h = this.history.get(key)
		if (!h) return false
		const since = this.window(holdMs, now)
		for (const i of h.since(since)) if (h.clips[i] && h.times[i] >= since) return true
		return false
	}

	/** Start every peak and clip again from the next reading */
	resetPeaks(now: number): void {
		this.resetAt = now
	}

	/** Forget meters that are gone */
	retain(keys: Set<string>): void {
		this.forget((key) => !keys.has(key))
	}

	/** Forget the readings of these meters; false when there were none */
	forget(which: (key: string) => boolean): boolean {
		const keys = [...this.history.keys()].filter(which)
		for (const key of keys) this.history.delete(key)
		return keys.length > 0
	}

	clear(): void {
		this.history.clear()
		this.resetAt = -Infinity
	}
}

// ---- Bars drawn by the module ----

type Rgb = [number, number, number]

const TRACK: Rgb = [0x30, 0x30, 0x30]
const PEAK: Rgb = [0xff, 0xff, 0xff]
const GREEN: Rgb = [0x00, 0xb0, 0x00]
const YELLOW: Rgb = [0xff, 0xcc, 0x00]
const RED: Rgb = [0xcc, 0x00, 0x00]
/** Level meter colours: green below −18 dBFS, yellow to −6, red above */
const LEVEL_YELLOW_DB = -18
const LEVEL_RED_DB = -6

function canvas(width: number, height: number): { w: number; h: number; buffer: Buffer } {
	const w = Math.max(1, Math.round(width))
	const h = Math.max(1, Math.round(height))
	return { w, h, buffer: Buffer.alloc(w * h * 4) }
}

function paint(buffer: Buffer, w: number, x0: number, x1: number, y: number, colour: Rgb): void {
	for (let x = x0; x < x1; x++) {
		const i = (y * w + x) * 4
		buffer[i] = colour[0]
		buffer[i + 1] = colour[1]
		buffer[i + 2] = colour[2]
		buffer[i + 3] = 0xff
	}
}

export interface BarStyle {
	/** dB the bar spans */
	range: number
	/** Along the bottom of the button instead of up its side */
	horizontal?: boolean
}

/**
 * A vertical image (`vw` wide, `vh` tall) turned a quarter to the left, so
 * its bottom becomes its left edge: `vh` wide, `vw` tall.
 */
function turnLeft(vertical: Buffer, vw: number, vh: number): Buffer {
	const result = Buffer.alloc(vertical.length)
	for (let y = 0; y < vw; y++) {
		for (let x = 0; x < vh; x++)
			vertical.copy(result, (y * vh + x) * 4, ((vh - 1 - x) * vw + y) * 4, ((vh - 1 - x) * vw + y) * 4 + 4)
	}
	return result
}

/** Draw upright (`draw` takes width and height), turned for a horizontal bar */
function oriented(width: number, height: number, horizontal: boolean, draw: (w: number, h: number) => Buffer): string {
	const w = Math.max(1, Math.round(width))
	const h = Math.max(1, Math.round(height))
	return (horizontal ? turnLeft(draw(h, w), h, w) : draw(w, h)).toString('base64')
}

export interface GrBar {
	gr: number
	peak: number
}

/**
 * A GR bar, `width` × `height` RGBA pixels, with a white peak line: upright
 * it grows down from the top, as a console's GR meter does; horizontal it
 * grows leftwards from the right. Returned as base64 for an advanced
 * feedback's imageBuffer.
 */
export function drawGrBar(width: number, height: number, reading: GrBar, style: BarStyle): string {
	return oriented(width, height, style.horizontal === true, (w, h) => grBar(w, h, reading, style.range))
}

function grBar(width: number, height: number, reading: GrBar, styleRange: number): Buffer {
	const { w, h, buffer } = canvas(width, height)
	const range = styleRange > 0 ? styleRange : 20
	const fill = Math.round((Math.min(reading.gr, range) / range) * h)
	const peakRow = reading.peak > 0 ? Math.min(h - 1, Math.round((Math.min(reading.peak, range) / range) * h) - 1) : -1
	for (let y = 0; y < h; y++) {
		const colour = y === peakRow ? PEAK : y < fill ? RED : TRACK
		paint(buffer, w, 0, w, y, colour)
	}
	return buffer
}

export interface LevelBar {
	/** dBFS */
	level: number
	/** dBFS */
	peak: number
	clip: boolean
}

/**
 * Level bars, one per channel, `width` × `height` RGBA pixels, over `range`
 * dB below 0 dBFS: green, yellow above −18, red above −6, a white peak
 * line, and the far end red while a clip is held. Upright they stand side
 * by side growing up from the bottom; horizontal they are stacked (first
 * channel on top) growing to the right. A one-pixel gap separates channels
 * when there's room. Returned as base64 for an advanced feedback's
 * imageBuffer.
 */
export function drawLevelBars(width: number, height: number, bars: LevelBar[], style: BarStyle): string {
	return oriented(width, height, style.horizontal === true, (w, h) => levelBars(w, h, bars, style.range))
}

/**
 * Level bars with gain-reduction bars beside them, in one image: upright,
 * `grWidth` pixels of GR bars (one per stage, red, growing down) on the
 * left, a one-pixel gap, then the level bars in the rest; horizontal (along
 * the bottom), the GR bars are the top rows and grow leftwards. With no GR
 * bars it's `drawLevelBars`.
 */
export function drawLevelTile(
	width: number,
	height: number,
	bars: LevelBar[],
	gr: GrBar[],
	style: BarStyle & { grRange: number; grWidth: number },
): string {
	if (gr.length === 0) return drawLevelBars(width, height, bars, style)
	return oriented(width, height, style.horizontal === true, (w, h) => {
		const { buffer } = canvas(w, h)
		const grw = Math.min(w - 2, Math.max(gr.length, Math.round(style.grWidth)))
		// GR stages side by side, then the gap, then the level bars
		for (let i = 0; i < gr.length; i++) {
			const x0 = Math.floor((i * grw) / gr.length)
			const x1 = Math.max(x0 + 1, Math.floor(((i + 1) * grw) / gr.length))
			blit(buffer, w, grBar(x1 - x0, h, gr[i], style.grRange), x1 - x0, h, x0)
		}
		const lw = w - grw - 1
		blit(buffer, w, levelBars(lw, h, bars, style.range), lw, h, grw + 1)
		return buffer
	})
}

/** Copy a `sw` × `h` image into `target` (`w` wide) at column `x` */
function blit(target: Buffer, w: number, source: Buffer, sw: number, h: number, x: number): void {
	for (let y = 0; y < h; y++) source.copy(target, (y * w + x) * 4, y * sw * 4, (y + 1) * sw * 4)
}

function levelBars(width: number, height: number, bars: LevelBar[], styleRange: number): Buffer {
	const { w, h, buffer } = canvas(width, height)
	const range = styleRange > 0 ? styleRange : 60
	const n = Math.max(1, bars.length)
	const gap = n > 1 && w >= n * 3 ? 1 : 0
	const clipRows = Math.max(1, Math.round(h / 24))
	/** Rows from the bottom a dBFS value reaches */
	const rows = (db: number) => Math.round((Math.min(range, Math.max(0, db + range)) / range) * h)
	for (let c = 0; c < n; c++) {
		const x0 = Math.floor((c * (w + gap)) / n)
		const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * (w + gap)) / n) - gap)
		const bar = bars[c] ?? { level: FLOOR_DB, peak: FLOOR_DB, clip: false }
		const fill = rows(bar.level)
		const peakRow = bar.peak > -range ? h - Math.max(1, rows(bar.peak)) : -1
		for (let y = 0; y < h; y++) {
			const fromBottom = h - y
			const db = (fromBottom / h) * range - range
			let colour = TRACK
			if (bar.clip && y < clipRows) colour = RED
			else if (y === peakRow) colour = PEAK
			else if (fromBottom <= fill) colour = db > LEVEL_RED_DB ? RED : db > LEVEL_YELLOW_DB ? YELLOW : GREEN
			paint(buffer, w, x0, Math.min(w, x1), y, colour)
		}
	}
	return buffer
}

/** "Combo 1/2" → ["Combo 1", "Combo 2"]; "Headphone 1" with two channels → L / R; else numbered */
export function channelNames(name: string, count: number, given: string[] = []): string[] {
	const pair = /^(.*?)(\d+)\/(\d+)(.*)$/.exec(name)
	return Array.from({ length: count }, (_, i) => {
		if (given[i]) return given[i]
		if (count === 1) return name
		if (pair && count === 2) return `${pair[1]}${i === 0 ? pair[2] : pair[3]}${pair[4]}`
		if (count === 2) return `${name} ${i === 0 ? 'L' : 'R'}`
		return `${name} ${i + 1}`
	})
}
