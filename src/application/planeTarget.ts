import { axes, boxBounds, facePlane, fixedDimension, localAxis } from '../domain/project'
import type { Box, BoxFace, FaceReference, Project } from '../domain/project'
import { buildFaceConstraints, movementGroups, resizeFollowers } from './parallelFaces'

export interface PlaneTarget {
  face: FaceReference
  coordinate: number
  delta: number
}

export type PlaneEdit = 'moveToPlane' | 'resizeToPlane'

export interface PlaneCommand {
  type: PlaneEdit
  id: string
  direction: BoxFace
}

function localFace(box: Box, { axis, side }: BoxFace): BoxFace {
  const local = axes.find((candidate) => localAxis(box, candidate)[axis] !== 0)!
  return { axis: local, side: localAxis(box, local)[axis] === side ? 1 : -1 }
}

export function findPlaneTarget(project: Project, { type, id, direction }: PlaneCommand):
  { target: PlaneTarget; box: Box; face: BoxFace } | { error: string } {
  const box = project.objects.find((object) => object.id === id)
  if (!box) return { error: 'This object no longer exists.' }

  const { axis, side } = direction
  const face = localFace(box, direction)
  if (type === 'resizeToPlane') {
    const lock = fixedDimension(project, box.id, face.axis)
    if (lock) return { error: `Local ${'XYZ'[face.axis]} is fixed at ${lock.size} mm.` }
  }
  const graph = buildFaceConstraints(project)
  if ('error' in graph) return graph
  const movingIds = type === 'resizeToPlane'
    ? resizeFollowers(id, graph.relations, axis, face)
    : movementGroups([id], graph.byAxis)[axis]
  const leading = facePlane(box, face).coordinate
  let closest: PlaneTarget | undefined

  for (const source of project.objects) {
    if (movingIds.has(source.id)) continue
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

  return closest ? { target: closest, box, face } : { error: 'No plane ahead' }
}
