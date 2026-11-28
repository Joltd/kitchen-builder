import type { Box, Project, ProjectVector } from '../domain/project'

interface ProjectRevision {
  project: Project
  selectedIds: readonly string[]
  selectedTagId?: string | null
}

interface HistoryEntry {
  before: ProjectRevision
  after: ProjectRevision
}

export interface ProjectHistory {
  past: readonly HistoryEntry[]
  future: readonly HistoryEntry[]
}

const identity = [1, 2, 3] as const

function sameVector(first: ProjectVector, second: ProjectVector) {
  return first === second || first.every((value, axis) => value === second[axis])
}

function sameBox(first: Box, second: Box) {
  const firstTags = first.tagIds ?? []
  const secondTags = second.tagIds ?? []
  return first === second || (first.id === second.id && first.name === second.name &&
    first.kind === second.kind && first.parentId === second.parentId &&
    Boolean(first.hidden) === Boolean(second.hidden) &&
    firstTags.length === secondTags.length && firstTags.every((id, index) => id === secondTags[index]) &&
    sameVector(first.center, second.center) && sameVector(first.dimensions, second.dimensions) &&
    sameVector(first.orientation ?? identity, second.orientation ?? identity))
}

function snapshot({ project, selectedIds, selectedTagId }: ProjectRevision): ProjectRevision {
  return { project, selectedIds, ...(selectedTagId !== undefined && { selectedTagId }) }
}

export function recordProjectEdit(history: ProjectHistory, before: ProjectRevision, after: ProjectRevision): ProjectHistory {
  const first = before.project
  const second = after.project
  if (first === second) return history
  // Commands retain the group, constraint and tag lists unless they change. Geometry can
  // regain the same values through a drag that has produced new box instances.
  const unchanged = first.name === second.name && first.groups === second.groups && first.constraints === second.constraints &&
    first.tags === second.tags &&
    first.objects.length === second.objects.length && first.objects.every((box, index) => sameBox(box, second.objects[index]))
  if (unchanged) return history
  return {
    past: [...history.past, {
      before: snapshot(before),
      after: snapshot(after),
    }],
    future: [],
  }
}

export function stepProjectHistory(history: ProjectHistory, action: 'undo' | 'redo') {
  const from = action === 'undo' ? 'past' : 'future'
  const to = action === 'undo' ? 'future' : 'past'
  const entry = history[from].at(-1)
  if (!entry) return null
  const remaining = history[from].slice(0, -1)
  const stepped = [...history[to], entry]
  return action === 'undo'
    ? { revision: entry.before, history: { past: remaining, future: stepped } }
    : { revision: entry.after, history: { past: stepped, future: remaining } }
}
