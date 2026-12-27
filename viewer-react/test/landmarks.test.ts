import { describe, expect, it, vi } from 'vitest'
import { loadLandmarks, parseLandmarks } from '../src/room-replay/landmarks.js'
import { parseReplay } from '../src/room-replay/shared.js'

const point = { label: 'Lamp foot', earlier: [1, 0, 3], later: [1, -0.3, 3.4] }
const data = { schema: 'companion.reviewed-landmarks/1', room: 'Studio', points: [point] }

describe('Local landmarks use a separate, estimate-only file format', () => {
  it('preserves signed elevation and reports distance without classifying movement', async () => {
    const file = new File([JSON.stringify(data)], 'studio.landmarks.json')
    const pair = await loadLandmarks(file)
    expect(pair.rows[0].distanceM).toBeCloseTo(0.5)
    expect(pair.rows[0].status).toBe('estimate')
    expect(pair.rows[0].later.position).toEqual([1, -0.3, 3.4])
    expect(() => parseReplay(data)).toThrow()
    expect(() => parseReplay(pair)).toThrow()
  })
  it.each([
    { schema: 'companion.room-replay/1' }, { origin: [0,0] }, { room: '  ' }, { points: [] },
    { points: [point, { ...point, label: ' Lamp Foot ' }] },
    { points: [{ ...point, earlier: [0, 0] }] }, { points: [{ ...point, later: [0, Infinity, 1] }] },
    { points: [{ ...point, later: ['1', 0, 2] }] }, { points: [{ ...point, status: 'moved' }] },
    { points: [{ ...point, label: '\u202ev' }] }, { points: Array(501).fill(point) }
  ])('rejects incompatible or ambiguous point files %#', (bad) => {
    expect(() => parseLandmarks({ ...data, ...bad })).toThrow(/landmarks/)
  })
  it('rejects oversized inputs before reading and handles invalid JSON', async () => {
    const text = vi.fn()
    await expect(loadLandmarks({ size: 524289, text } as unknown as File)).rejects.toThrow(/landmarks/)
    expect(text).not.toHaveBeenCalled()
    await expect(loadLandmarks(new File(['{'], 'bad.landmarks.json'))).rejects.toThrow(/landmarks/)
  })
})
