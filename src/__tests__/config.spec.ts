import { describe, expect, it } from 'vitest'
import { anubisUrl } from '../config.js'

describe('the Anubis address', () => {
	it('takes a name, an IPv4 or an IPv6 address', () => {
		expect(anubisUrl('anubis.example')).toBe('http://anubis.example')
		expect(anubisUrl('192.0.2.10')).toBe('http://192.0.2.10')
		expect(anubisUrl('2001:db8::10')).toBe('http://[2001:db8::10]')
	})
})
