import { axes, boxBounds, fixedDimension, localAxis, selectionFrame } from '../domain/project'
import type { Axis, Box, BoxFace, FaceReference, Project } from '../domain/project'
import { buildFaceConstraints, movementGroups, resizeFollowers } from './parallelFaces'
import { resolveGroupSelection } from './projectGroups'

export interface PlaneTarget {
  axis: Axis
  coordinate: number
  delta: number
  face?: FaceReference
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
  function deltaAhead(coordinate: number) {
    const delta = coordinate - leading
    const distance = delta * side
    const tolerance = Math.max(1e-8, Number.EPSILON * 8 * Math.max(Math.abs(leading), Math.abs(coordinate)))
    return Number.isFinite(distance) && distance > tolerance ? delta : undefined
  }

  const originDelta = deltaAhead(0)
  let closest: PlaneTarget | undefined = originDelta === undefined ? undefined
    : { axis, coordinate: 0, delta: originDelta }

  for (const source of project.objects) {
    if (source.hidden || movingIds.has(source.id)) continue
    const bounds = boxBounds(source)
    for (const bound of ['min', 'max'] as const) {
      const coordinate = bounds[bound][axis]
      const delta = deltaAhead(coordinate)
      if (delta === undefined) continue
      if (closest && (Math.abs(delta) > Math.abs(closest.delta) ||
        (coordinate === closest.coordinate && closest.face && source.id >= closest.face.boxId))) continue

      const sourceFace = localFace(source, { axis, side: bound === 'min' ? -1 : 1 })
      closest = { axis, coordinate, delta, face: { ...sourceFace, boxId: source.id } }
    }
  }

  return closest ? { target: closest, frame, single, ids } : { error: 'No plane ahead' }
}
