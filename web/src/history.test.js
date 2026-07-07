import { describe, expect, test } from 'vitest'
import { createHistory } from './history'

const snap = (n) => ({ cuts: [n] })

describe('createHistory', () => {
  test('starts empty', () => {
    const h = createHistory()
    expect(h.canUndo()).toBe(false)
    expect(h.canRedo()).toBe(false)
    expect(h.undo(snap(0))).toBeNull()
    expect(h.redo(snap(0))).toBeNull()
  })

  test('undo returns pushed snapshot, redo returns the undone one', () => {
    const h = createHistory()
    h.push(snap(1)) // state was 1, then mutated to 2
    expect(h.canUndo()).toBe(true)

    const restored = h.undo(snap(2))
    expect(restored).toEqual(snap(1))
    expect(h.canUndo()).toBe(false)
    expect(h.canRedo()).toBe(true)

    const redone = h.redo(snap(1))
    expect(redone).toEqual(snap(2))
    expect(h.canRedo()).toBe(false)
    expect(h.canUndo()).toBe(true)
  })

  test('new push clears the redo future', () => {
    const h = createHistory()
    h.push(snap(1))
    h.undo(snap(2))
    h.push(snap(1)) // new edit after undo
    expect(h.canRedo()).toBe(false)
  })

  test('duplicate consecutive snapshots are ignored', () => {
    const h = createHistory()
    h.push(snap(1))
    h.push(snap(1))
    h.undo(snap(2))
    expect(h.canUndo()).toBe(false)
  })

  test('history is capped at the limit', () => {
    const h = createHistory(3)
    for (let i = 0; i < 10; i++) h.push(snap(i))
    let count = 0
    let cur = snap(99)
    let prev
    while ((prev = h.undo(cur)) !== null) {
      cur = prev
      count++
    }
    expect(count).toBe(3)
  })

  test('clear resets everything', () => {
    const h = createHistory()
    h.push(snap(1))
    h.undo(snap(2))
    h.clear()
    expect(h.canUndo()).toBe(false)
    expect(h.canRedo()).toBe(false)
  })
})
