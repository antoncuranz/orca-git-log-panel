import type { LogFilter } from '../shared/protocol.ts'

export interface SavedLogView {
  hashes: string[]
  filter: LogFilter
  depth: number
}

function read<T>(key: string): T | undefined {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // The panel still works when browser storage is unavailable.
  }
}

export function readLogView(key: string): SavedLogView | undefined {
  return read<SavedLogView>(`git-log.selection.${key}`)
}

export function writeLogView(key: string, view: SavedLogView): void {
  write(`git-log.selection.${key}`, view)
}

export function commitFolders(key: string | null, hash: string): { folded: Set<string>; save(): void } {
  const storageKey = `git-log.file-tree.${key}`
  const readTrees = () => read<[string, string[]][]>(storageKey) ?? []
  const folded = new Set(readTrees().find(([commit]) => commit === hash)?.[1])
  return {
    folded,
    save() {
      const previous = readTrees().filter(([commit]) => commit !== hash)
      if (folded.size) previous.unshift([hash, [...folded]])
      write(storageKey, previous.slice(0, 40))
    }
  }
}
