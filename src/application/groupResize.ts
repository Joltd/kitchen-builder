import { axes, boxBounds, facePlane, fixedDimension, selectionFrame, withAxis } from '../domain/project'
import type { BoxFace, Project } from '../domain/project'
import { buildFaceConstraints } from './parallelFaces'
import { contactTolerance, firstResizeContact, interpolateResize, resizeSeparation } from './resizeCollisions'
import { commonScale, distances, fixedDifference, projectDisplacements } from './resizeProjection'
import type { DifferenceBound } from './resizeProjection'
import { firstSpaceExit, spaceLimitNotice } from './spacePlacement'

interface ResizeGroup {
  ids: readonly string[]
  face: BoxFace
  size: number
}

export function resizeGroup(project: Project, { ids, face: { axis, side }, size }: ResizeGroup) {
  const selectedIds = new Set(ids)
  const selected = project.objects.filter(({ id }) => selectedIds.has(id))
  if (!selected.length || selected.length !== selectedIds.size) {
    return { ok: false, error: 'Select existing boxes to resize.' } as const
  }
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: 'Enter a dimension greater than 0 mm.' } as const
  const graph = buildFaceConstraints(project)
  if ('error' in graph) return { ok: false, error: graph.error } as const

  const frame = selectionFrame(selected)!
  const original = frame.dimensions[axis]
  if (size === original) return { ok: true, project } as const
  const anchor = side === 1 ? frame.min[axis] : frame.max[axis]
  const bounds = project.objects.map(boxBounds)
  const equalities: DifferenceBound[] = []
  const inequalities: DifferenceBound[] = []
  const scaleBounds: DifferenceBound[] = []
  const contacts: { bound: DifferenceBound; ids: string[] }[] = []
  const coordinates = [0]
  const faces = selected.map((box, index) => {
    const local = axes.find((local) => facePlane(box, { axis: local, side: 1 }).axis === axis)!
    const lock = fixedDimension(project, box.id, local)
    const lower = index * 2 + 1
    const upper = lower + 1
    const { min, max } = boxBounds(box)
    coordinates.push(side * ((side === 1 ? min[axis] : max[axis]) - anchor))
    coordinates.push(side * ((side === 1 ? max[axis] : min[axis]) - anchor))
    const length = box.dimensions[local]
    if (lock) equalities.push(...fixedDifference(lower, upper, lock.size - length))
    else scaleBounds.push(...fixedDifference(lower, upper, 0, length))
    inequalities.push({ from: upper, to: lower, limit: length - Math.min(1, length) })
    inequalities.push({ from: lower, to: 0, limit: coordinates[lower] })
    return { box, lower, upper, local, lock }
  })
  const byId = new Map(faces.map((face) => [face.box.id, face]))
  for (const { constraint: { moving, reference }, movingPlane, referencePlane, offset } of graph.relations) {
    if (referencePlane.axis !== axis) continue
    const node = (ref: typeof moving, direction: number) => {
      const box = byId.get(ref.boxId)
      return box ? (direction === side ? box.upper : box.lower) : 0
    }
    const difference = offset - (movingPlane.coordinate - referencePlane.coordinate)
    equalities.push(...fixedDifference(node(reference, referencePlane.direction), node(moving, movingPlane.direction),
      side * difference))
  }

  for (const [first, box] of project.objects.entries()) {
    if (box.kind === 'spaceBox') continue
    for (let second = first + 1; second < bounds.length; second += 1) {
      const other = project.objects[second]
      if (other.kind === 'spaceBox') continue
      const firstFaces = byId.get(box.id)
      const secondFaces = byId.get(other.id)
      if (!firstFaces && !secondFaces) continue
      const separation = resizeSeparation(bounds[first], bounds[second], axis)
      if (!separation) continue
      const [left, right] = separation.firstBeforeSecond ? [first, second] : [second, first]
      const leftFaces = separation.firstBeforeSecond ? firstFaces : secondFaces
      const rightFaces = separation.firstBeforeSecond ? secondFaces : firstFaces
      const gap = bounds[right].min[axis] - bounds[left].max[axis]
      if (leftFaces && rightFaces && Math.abs(gap) <= contactTolerance) {
        // resizeSeparation requires an overlapping area on the transverse axes.
        // Keep the touching faces together for this resize only.
        const [from, to] = side === 1 ? [leftFaces.upper, rightFaces.lower] : [rightFaces.upper, leftFaces.lower]
        equalities.push(...fixedDifference(from, to))
        continue
      }
      const bound = {
        from: (side === 1 ? rightFaces?.lower : leftFaces?.lower) ?? 0,
        to: (side === 1 ? leftFaces?.upper : rightFaces?.upper) ?? 0,
        limit: separation.depth + gap,
      }
      inequalities.push(bound)
      contacts.push({ bound, ids: [...(firstFaces ? [other.id] : []), ...(secondFaces ? [box.id] : [])] })
    }
  }
  if (!coordinates.every(Number.isFinite) || !Number.isFinite(size / original)) {
    return { ok: false, error: 'The selection exceeds the supported coordinate range.' } as const
  }

  let best: { values: number[]; difference: number; score: number; common: boolean } | undefined
  // An original boundary face stays at the anchor throughout the affine sweep.
  for (const { lower } of faces.filter(({ lower }) => coordinates[lower] === 0)) {
    const anchored = [...equalities, ...fixedDifference(0, lower)]
    const minimums = distances(coordinates.length, [...anchored, ...inequalities], true)
    const maximums = distances(coordinates.length, [...anchored, ...inequalities])
    const smallest = Math.max(...faces.map(({ upper }) => coordinates[upper] - minimums[upper]))
    const largest = Math.max(...faces.map(({ upper }) => coordinates[upper] + maximums[upper]))
    const extent = Math.max(smallest, Math.min(largest, size))
    const difference = Math.abs(extent - size)
    if (best && difference > best.difference + contactTolerance) continue

    const withinExtent = [...inequalities, ...faces.map(({ upper }) => ({
      from: 0, to: upper, limit: extent - coordinates[upper],
    }))]
    const boundedMaximums = distances(coordinates.length, [...anchored, ...withinExtent])
    const preferred = extent / original - 1
    const ideal = coordinates.map((coordinate) => coordinate * preferred)
    for (const { upper } of faces) {
      const limit = extent - coordinates[upper]
      if (boundedMaximums[upper] < limit - contactTolerance || -minimums[upper] > limit + contactTolerance) continue
      const exact = [...anchored, ...fixedDifference(0, upper, limit)]
      const scaled = [...exact, ...scaleBounds]
      const scale = commonScale(coordinates.length, [...scaled, ...withinExtent], preferred)
      const values = scale === undefined ? projectDisplacements(ideal, exact, withinExtent)
        : projectDisplacements(ideal, scaled, withinExtent, scale)
      if (!values) continue
      const score = values.reduce((sum, value, index) => sum + (value - ideal[index]) ** 2, 0)
      const common = scale !== undefined
      if (!best || difference < best.difference - contactTolerance ||
        (common === best.common ? score < best.score : common)) {
        best = { values, difference, score, common }
      }
      if (best.score === 0 && best.difference === 0) break
    }
    if (best?.score === 0 && best.difference === 0) break
  }
  if (!best) return { ok: false, error: 'The group constraints prevent a resize.' } as const

  const { values, difference } = best
  const proposed = project.objects.map((box) => {
    const face = byId.get(box.id)
    if (!face) return box
    const lower = values[face.lower]
    const upper = values[face.upper]
    if (upper === 0 && lower === 0) return box
    return {
      ...box,
      center: withAxis(box.center, axis, box.center[axis] + side * (upper / 2 + lower / 2)),
      dimensions: withAxis(box.dimensions, face.local, face.lock?.size ?? box.dimensions[face.local] + (upper - lower)),
    }
  })
  if (proposed.some((box) => !box.center.every(Number.isFinite) ||
    !box.dimensions.every((length) => Number.isFinite(length) && length > 0))) {
    return { ok: false, error: 'The resize exceeds the supported coordinate range.' } as const
  }
  const hit = firstResizeContact(project.objects, proposed)
  const spaceTime = selected.some(({ kind }) => kind === 'spaceBox') ? 1 : firstSpaceExit(project.objects, proposed)
  const objects = interpolateResize(project.objects, proposed, Math.min(hit.time, spaceTime))
  if (spaceTime < hit.time) return { ok: true, project: { ...project, objects }, notice: spaceLimitNotice } as const
  const limited = difference > contactTolerance || hit.time < 1
  const blockerIds = new Set(hit.blockerIds)
  if (limited) {
    for (const { bound: { from, to, limit }, ids } of contacts) {
      if (Math.abs(values[to] - values[from] - limit) <= contactTolerance &&
        (values[to] !== values[from] || difference >= Math.abs(size - original) - contactTolerance)) {
        ids.forEach((id) => blockerIds.add(id))
      }
    }
  }
  return {
    ok: true,
    project: { ...project, objects },
    blockerIds: [...blockerIds],
    notice: limited ? (blockerIds.size ? 'Collision limits the group size.'
      : 'Constraints or minimum dimensions limit the group size.') : undefined,
  } as const
}
