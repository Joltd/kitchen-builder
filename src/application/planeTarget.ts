import { axes, boxBounds, fixedDimension, localAxis, selectionFrame } from '../domain/project'
import type { Box, BoxFace, FaceReference, Project } from '../domain/project'
import { buildFaceConstraints, movementGroups, resizeFollowers } from './parallelFaces'
import { resolveGroupSelection } from './projectGroups'

export interface PlaneTarget {
  face: FaceReference
  coordinate: number
  delta: number
}

export type PlaneEdit = 'moveToPlane' | 'resizeToPlane'

export type PlaneCommand = {
  type: PlaneEdit
  direction: BoxFace
} & ({ id: string } | { ids: readonly string[] })

interface PlanePlan {
  target: PlaneTarget
  frame: NonNullable<ReturnType<typeof selectionFrame>>
  single: { box: Box; face: BoxFace } | undefined
  ids: readonly string[]
}

function localFace(box: Box, { axis, side }: BoxFace): BoxFace {
  const local = axes.find((candidate) => localAxis(box, candidate)[axis] !== 0)!
  return { axis: local, side: localAxis(box, local)[axis] === side ? 1 : -1 }
}

export function findPlaneTarget(project: Project, command: PlaneCommand): PlanePlan | { error: string } {
  const { type, direction } = command
  const ids = 'id' in command ? [command.id] : command.ids
  const box = ids.length === 1 ? project.objects.find(({ id }) => id === ids[0]) : undefined
  if ('id' in command && !box && !project.groups?.some(({ id }) => id === command.id)) {
    return { error: 'This object no longer exists.' }
  }
  const selected = box ? { boxes: [box] } : resolveGroupSelection(project, ids)
  if ('error' in selected) return selected
  const frame = selectionFrame(selected.boxes)!

  const { axis, side } = direction
  const single = box && { box, face: localFace(box, direction) }
  if (type === 'resizeToPlane' && single) {
    const { box, face } = single
    const lock = fixedDimension(project, box.id, face.axis)
    if (lock) return { error: `Local ${'XYZ'[face.axis]} is fixed at ${lock.size} mm.` }
  }
  const graph = buildFaceConstraints(project)
  if ('error' in graph) return graph
  const boxIds = selected.boxes.map(({ id }) => id)
  const movingIds = type === 'moveToPlane' ? movementGroups(boxIds, graph.byAxis)[axis]
    : single ? resizeFollowers(single.box.id, graph.relations, axis, single.face) : new Set(boxIds)
  const leading = (side === 1 ? frame.max : frame.min)[axis]
  let closest: PlaneTarget | undefined

  for (const source of project.objects) {
    if (source.hidden || movingIds.has(source.id)) continue
    const bounds = boxBounds(source)
    for (const bound of ['min', 'max'] as const) {
      const coordinate = bounds[bound][axis]
      const delta = coordinate - leading
      const distance = delta * side
      const tolerance = Math.max(1e-8, Number.EPSILON * 8 * Math.max(Math.abs(leading), Math.abs(coordinate)))
      if (!Number.isFinite(distance) || distance <= tolerance) continue
      if (closest && (distance > Math.abs(closest.delta) ||
        (coordinate === closest.coordinate && source.id >= closest.face.boxId))) continue

      const sourceFace = localFace(source, { axis, side: bound === 'min' ? -1 : 1 })
      closest = { face: { ...sourceFace, boxId: source.id }, coordinate, delta }
    }
  }

  return closest ? { target: closest, frame, single, ids } : { error: 'No plane ahead' }
}
