import { axes, facePlane, fixedDimension, localAxis, withAxis } from '../domain/project'
import type { Axis, Box, BoxFace, ParallelFaces, Project } from '../domain/project'
import { contactTolerance } from './resizeCollisions'
import { fixedDifference, hasFeasibleDisplacements, projectDisplacements } from './resizeProjection'
import type { DifferenceBound } from './resizeProjection'

interface Link {
  to: string
  displacement: number
  constraint: ParallelFaces
}

interface AxisLinks {
  neighbors: Map<string, Link[]>
  references: Map<string, string>
}

function equalPositions(first: number, second: number) {
  return Number.isFinite(first) && Number.isFinite(second) && (first === second || Math.abs(first - second) <=
    Math.max(1e-8, Number.EPSILON * 8 * Math.max(Math.abs(first), Math.abs(second))))
}

function traverse({ neighbors }: AxisLinks, anchor: string, coordinate: number) {
  const positions = new Map([[anchor, coordinate]])
  const previous = new Map<string, { from: string; constraint: ParallelFaces }>()
  const pending = [anchor]
  for (const from of pending) {
    for (const link of neighbors.get(from) ?? []) {
      if (positions.has(link.to)) continue
      positions.set(link.to, positions.get(from)! + link.displacement)
      previous.set(link.to, { from, constraint: link.constraint })
      pending.push(link.to)
    }
  }
  return { positions, previous }
}

function describe(constraint: ParallelFaces, boxes: ReadonlyMap<string, Box>) {
  const face = ({ boxId, axis, side }: ParallelFaces['moving']) =>
    `${boxes.get(boxId)?.name ?? boxId} ${'XYZ'[axis]}${side === 1 ? '+' : '−'}`
  return `${face(constraint.moving)} → ${face(constraint.reference)}`
}

interface FaceRelation {
  constraint: ParallelFaces
  movingPlane: ReturnType<typeof facePlane>
  referencePlane: ReturnType<typeof facePlane>
  offset: number
}

function measureFaceRelations(project: Project):
  { relations: readonly FaceRelation[]; boxes: ReadonlyMap<string, Box> } | { error: string } {
  const boxes = new Map(project.objects.map((box) => [box.id, box]))
  const relations: FaceRelation[] = []

  for (const constraint of project.constraints ?? []) {
    if (constraint.kind !== 'parallelFaces') continue
    const { moving, reference, offset, side } = constraint
    const movingBox = boxes.get(moving.boxId)
    const referenceBox = boxes.get(reference.boxId)
    if (!movingBox || !referenceBox || movingBox === referenceBox) {
      return { error: 'Select faces from two different boxes.' } as const
    }
    if (movingBox.kind === 'spaceBox' && referenceBox.kind === 'box') {
      return { error: 'A Space box can use another Space box as its reference.' } as const
    }
    if (!Number.isFinite(offset) || offset < 0) {
      return { error: 'Enter a finite offset of 0 mm or greater.' } as const
    }
    const movingPlane = facePlane(movingBox, moving)
    const referencePlane = facePlane(referenceBox, reference)
    const { axis } = referencePlane
    if (movingPlane.axis !== axis) {
      return {
        error: `The faces in ${describe(constraint, boxes)} are perpendicular. Rotate one box 90° and select a face again.`,
      } as const
    }
    const signedOffset = referencePlane.direction * side * offset
    if (!Number.isFinite(signedOffset)) return { error: 'The offset exceeds the supported coordinate range.' }
    relations.push({ constraint, movingPlane, referencePlane, offset: signedOffset })
  }
  return { relations, boxes }
}

export function buildFaceConstraints(project: Project):
  { byAxis: readonly AxisLinks[]; relations: readonly FaceRelation[] } | { error: string } {
  const measured = measureFaceRelations(project)
  if ('error' in measured) return measured
  const { relations, boxes } = measured
  const byAxis = axes.map((): AxisLinks => ({ neighbors: new Map(), references: new Map() }))

  for (const { constraint, movingPlane, referencePlane, offset } of relations) {
    const { moving, reference } = constraint
    const { axis } = referencePlane
    const displacement = offset + referencePlane.fromCenter - movingPlane.fromCenter
    if (!Number.isFinite(displacement)) {
      return { error: 'The offset and dimensions exceed the supported coordinate range.' } as const
    }
    const links = byAxis[axis]
    if (links.neighbors.has(reference.boxId) && links.neighbors.has(moving.boxId)) {
      const { positions, previous } = traverse(links, reference.boxId, 0)
      const implied = positions.get(moving.boxId)
      if (implied !== undefined) {
        if (equalPositions(implied, displacement)) continue
        const path = []
        let current = moving.boxId
        while (current !== reference.boxId) {
          const step = previous.get(current)!
          path.push(describe(step.constraint, boxes))
          current = step.from
        }
        return {
          error: `Parallel Faces conflict between ${describe(constraint, boxes)} and the existing path (${path.join(', ')}).`,
        } as const
      }
    }

    links.neighbors.set(reference.boxId, [
      ...(links.neighbors.get(reference.boxId) ?? []),
      { to: moving.boxId, displacement, constraint },
    ])
    links.neighbors.set(moving.boxId, [
      ...(links.neighbors.get(moving.boxId) ?? []),
      { to: reference.boxId, displacement: -displacement, constraint },
    ])
    if (!links.references.has(moving.boxId)) links.references.set(moving.boxId, reference.boxId)
  }

  return { byAxis, relations } as const
}

export function checkParallelFacePlacement(project: Project): string | undefined {
  const measured = measureFaceRelations(project)
  if ('error' in measured) return measured.error
  for (const { constraint, movingPlane, referencePlane, offset } of measured.relations) {
    if (!equalPositions(movingPlane.coordinate, referencePlane.coordinate + offset)) {
      return `This rotation would break Parallel Faces between ${describe(constraint, measured.boxes)}.`
    }
  }
}

export function movementGroups(boxIds: readonly string[], byAxis: readonly AxisLinks[]) {
  return byAxis.map(({ neighbors }) => {
    const group = new Set(boxIds)
    for (const id of group) {
      for (const { to } of neighbors.get(id) ?? []) group.add(to)
    }
    return group
  })
}

export function spaceAnchoredAxes(
  ids: readonly string[], groups: readonly ReadonlySet<string>[], byAxis: readonly AxisLinks[], boxes: readonly Box[],
) {
  const spaceIds = new Set(boxes.filter(({ kind }) => kind === 'spaceBox').map(({ id }) => id))
  if (!spaceIds.size) return []
  const selectedSpaces = ids.filter((id) => spaceIds.has(id))
  return axes.filter((axis) => {
    const movableSpaces = new Set(selectedSpaces)
    for (const id of movableSpaces) {
      for (const { to } of byAxis[axis].neighbors.get(id) ?? []) {
        if (spaceIds.has(to)) movableSpaces.add(to)
      }
    }
    return [...groups[axis]].some((id) => spaceIds.has(id) && !movableSpaces.has(id))
  })
}

function downstreamBoxes(relations: readonly FaceRelation[], root: string, anchor?: string, face?: BoxFace) {
  const dependents = new Map<string, string[]>()
  for (const { constraint: { moving, reference } } of relations) {
    if (moving.boxId === anchor) continue
    if (face && reference.boxId === root && (reference.axis !== face.axis || reference.side !== face.side)) continue
    const children = dependents.get(reference.boxId)
    if (children) children.push(moving.boxId)
    else dependents.set(reference.boxId, [moving.boxId])
  }
  const boxes = new Set([root])
  for (const id of boxes) {
    for (const child of dependents.get(id) ?? []) boxes.add(child)
  }
  return boxes
}

export function resizeFollowers(boxId: string, relations: readonly FaceRelation[], axis: Axis, face: BoxFace) {
  return downstreamBoxes(relations.filter(({ referencePlane }) => referencePlane.axis === axis), boxId, undefined, face)
}

function solveFaceAxis(
  project: Project, axis: Axis, relations: readonly FaceRelation[], boxes: ReadonlyMap<string, Box>,
  adjustable: ReadonlySet<string>, conflict: string,
): { objects: readonly Box[] } | { error: string } {
  const variables = new Map([...adjustable].map((id, index) => {
    const box = boxes.get(id)!
    const local = axes.find((local) => localAxis(box, local)[axis] !== 0)!
    const lock = fixedDimension(project, id, local)
    return [id, { box, local, lock, low: index * 2 + 1, high: index * 2 + 2 }]
  }))
  const node = (id: string, direction: number) => {
    const box = variables.get(id)
    return box ? (direction === 1 ? box.high : box.low) : 0
  }
  // Variables are face displacements. Node 0 holds every non-adjustable face in place.
  const equalities = relations.flatMap(({ constraint, movingPlane, referencePlane, offset }) => fixedDifference(
    node(constraint.reference.boxId, referencePlane.direction), node(constraint.moving.boxId, movingPlane.direction),
    offset - (movingPlane.coordinate - referencePlane.coordinate),
  ))
  if (equalities.some(({ limit }) => !Number.isFinite(limit))) {
    return { error: 'The offset and dimensions exceed the supported coordinate range.' }
  }
  const locks: DifferenceBound[] = []
  const minimums: DifferenceBound[] = []
  const preferences: DifferenceBound[][] = []
  for (const { box, local, lock, low, high } of variables.values()) {
    const size = box.dimensions[local]
    if (lock) {
      locks.push(...fixedDifference(low, high, lock.size - size))
    } else {
      preferences.push(fixedDifference(low, high))
    }
    minimums.push({ from: high, to: low, limit: size - Math.min(size, contactTolerance) })
  }
  const ideal = Array<number>(variables.size * 2 + 1).fill(0)
  const required = [...equalities, ...locks]
  let solution = projectDisplacements(ideal, [...required, ...preferences.flat()], minimums)
  if (!solution) {
    if (!hasFeasibleDisplacements(ideal.length, [...required, ...minimums])) {
      if (locks.length && hasFeasibleDisplacements(ideal.length, [...equalities, ...minimums])) {
        return { error: 'A Fixed Dimension constraint prevents this change.' }
      }
      if (hasFeasibleDisplacements(ideal.length, required)) {
        return { error: 'The Parallel Faces constraints require a positive dimension.' }
      }
      return { error: conflict }
    }
    // Preserve sizes in dependency order, releasing a size only when the face equations require it.
    for (const preference of preferences) {
      if (hasFeasibleDisplacements(ideal.length, [...required, ...preference, ...minimums])) required.push(...preference)
    }
    solution = projectDisplacements(ideal, required, minimums)
    if (!solution) return { error: conflict }
  }
  const objects = project.objects.map((box) => {
    const variable = variables.get(box.id)
    if (!variable) return box
    const { local, lock, low, high } = variable
    const center = box.center[axis] + (solution[low] / 2 + solution[high] / 2)
    const size = lock?.size ?? box.dimensions[local] + (solution[high] - solution[low])
    return center === box.center[axis] && size === box.dimensions[local] ? box : {
      ...box, center: withAxis(box.center, axis, center), dimensions: withAxis(box.dimensions, local, size),
    }
  })
  if (objects.some(({ center, dimensions }) => !center.every(Number.isFinite) ||
    !dimensions.every((size) => Number.isFinite(size) && size > 0))) {
    return { error: 'The Parallel Faces constraints require finite positions and positive dimensions.' }
  }
  return { objects }
}

export function placeParallelFaces(project: Project, constraint: ParallelFaces) {
  const measured = measureFaceRelations(project)
  if ('error' in measured) return measured
  const { boxes, relations } = measured
  const { referencePlane: { axis } } = relations.find(({ constraint: link }) => link.id === constraint.id)!
  const onAxis = relations.filter(({ referencePlane }) => referencePlane.axis === axis)
  const adjustable = downstreamBoxes(onAxis, constraint.moving.boxId, constraint.reference.boxId)
  const affected = onAxis.filter(({ constraint: { moving, reference } }) => adjustable.has(moving.boxId) || adjustable.has(reference.boxId))
  const conflict = `Parallel Faces conflict with the existing path for ${describe(constraint, boxes)}. An existing Parallel Faces constraint holds one of these faces in place.`
  return solveFaceAxis(project, axis, affected, boxes, adjustable, conflict)
}

export function resizeLinkedFaces(project: Project, editedId: string) {
  const measured = measureFaceRelations(project)
  if ('error' in measured) return measured
  const { relations } = measured
  let { objects } = project
  for (const axis of axes) {
    const onAxis = relations.filter(({ referencePlane }) => referencePlane.axis === axis)
    const adjustable = downstreamBoxes(onAxis, editedId)
    const affected = onAxis.filter(({ constraint: { moving, reference } }) => adjustable.has(moving.boxId) || adjustable.has(reference.boxId))
    if (!affected.length) continue
    adjustable.delete(editedId)
    const boxes = new Map(objects.map((box) => [box.id, box]))
    const resolved = solveFaceAxis({ ...project, objects }, axis, affected, boxes, adjustable,
      'This edit would move a constrained face away from its reference. Edit the constraint or its reference box first.')
    if ('error' in resolved) return resolved
    objects = resolved.objects
  }
  return { objects }
}

function alignFaceComponent(objects: readonly Box[], axis: Axis, links: AxisLinks, anchor: Box) {
  const { positions } = traverse(links, anchor.id, anchor.center[axis])
  return objects.map((box) => {
    const coordinate = positions.get(box.id)
    return coordinate === undefined || equalPositions(coordinate, box.center[axis])
      ? box
      : { ...box, center: withAxis(box.center, axis, coordinate) }
  })
}

export function reconcileEditedBox(objects: readonly Box[], edited: Box, byAxis: readonly AxisLinks[]):
  { objects: readonly Box[] } | { error: string } {
  let aligned = objects
  for (const axis of axes) {
    const links = byAxis[axis]
    if (!links.neighbors.has(edited.id)) continue
    const reference = links.references.get(edited.id)
    const anchor = reference ? objects.find((box) => box.id === reference)! : edited
    const adjusted = alignFaceComponent(aligned, axis, links, anchor)
    if (adjusted.some((box, index) => box !== aligned[index] &&
      (box.id === edited.id || !links.references.has(box.id)))) {
      return { error: 'This edit would move a constrained face away from its reference. Edit the constraint or its reference box first.' } as const
    }
    aligned = adjusted
  }
  return { objects: aligned } as const
}
