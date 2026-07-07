// Snapshot-based undo/redo history. Snapshots are opaque JSON-serializable
// values; push() records the state *before* a mutation.
export function createHistory(limit = 100) {
  let past = []
  let future = []

  return {
    push(snapshot) {
      const last = past[past.length - 1]
      if (last && JSON.stringify(last) === JSON.stringify(snapshot)) return
      past.push(snapshot)
      if (past.length > limit) past.shift()
      future = []
    },
    undo(current) {
      if (past.length === 0) return null
      future.push(current)
      return past.pop()
    },
    redo(current) {
      if (future.length === 0) return null
      past.push(current)
      return future.pop()
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    clear() {
      past = []
      future = []
    },
  }
}
