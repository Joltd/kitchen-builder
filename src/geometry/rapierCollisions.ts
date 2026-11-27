import RAPIER from '@dimforge/rapier3d-compat'
import type { CollisionQueries } from '../application/moveCollisions'
import { axes, localAxis } from '../domain/project'
import type { Axis, Box, ProjectVector } from '../domain/project'

const identity = { x: 0, y: 0, z: 0, w: 1 }
const zero = { x: 0, y: 0, z: 0 }

function halfExtents(box: Box): ProjectVector {
  const extents: [number, number, number] = [0, 0, 0]
  for (const local of axes) {
    const axis = localAxis(box, local).findIndex((component) => component !== 0) as Axis
    extents[axis] = box.dimensions[local] / 2
  }
  return extents
}

function centerBounds(moving: ProjectVector, obstacle: ProjectVector, center: ProjectVector) {
  return axes.map((axis) => {
    const extent = moving[axis] + obstacle[axis]
    return { lower: center[axis] - extent, upper: center[axis] + extent }
  })
}

function penetration(center: ProjectVector, bounds: ReturnType<typeof centerBounds>) {
  return Math.min(...axes.map((axis) =>
    Math.min(center[axis] - bounds[axis].lower, bounds[axis].upper - center[axis]),
  ))
}

function castCandidate(
  box: Box,
  moving: ProjectVector,
  delta: ProjectVector,
  obstacle: Box,
  fixed: ProjectVector,
) {
  // Cast in relative, normalized coordinates to keep the float32 query independent of world position.
  const [x, y, z] = axes.map((axis) => box.center[axis] - obstacle.center[axis])
  const scale = Math.max(...moving, ...fixed, Math.abs(x), Math.abs(y), Math.abs(z), ...delta.map(Math.abs))
  if (!Number.isFinite(scale)) return true

  // Expanding the fixed box by the moving half extents reduces the swept box to its center ray.
  // Round the query outwards so the exact face calculation can resolve grazing contacts.
  const padding = 1e-6
  const shape = new RAPIER.Cuboid(
    moving[0] / scale + fixed[0] / scale + padding,
    moving[1] / scale + fixed[1] / scale + padding,
    moving[2] / scale + fixed[2] / scale + padding,
  )
  const ray = new RAPIER.Ray(
    { x: x / scale, y: y / scale, z: z / scale },
    { x: delta[0] / scale, y: delta[1] / scale, z: delta[2] / scale },
  )
  return shape.castRay(ray, zero, identity, 1, true) >= 0
}

function contactAlongPath(
  center: ProjectVector,
  delta: ProjectVector,
  bounds: ReturnType<typeof centerBounds>,
) {
  // Inside these bounds, penetration would exceed how far the boxes already overlap.
  const depth = Math.max(0, penetration(center, bounds))
  let entry = -Infinity
  let exit = 1
  let contact: { axis: Axis; limit: number } | undefined

  for (const axis of axes) {
    const start = center[axis]
    const speed = delta[axis]
    const boundsOnAxis = bounds[axis]
    const lower = start - boundsOnAxis.lower === depth ? start : boundsOnAxis.lower + depth
    const upper = boundsOnAxis.upper - start === depth ? start : boundsOnAxis.upper - depth
    if (lower >= upper) return null
    if (speed === 0) {
      if (start <= lower || start >= upper) return null
      continue
    }

    const limit = speed > 0 ? lower : upper
    const axisEntry = (limit - start) / speed
    if (axisEntry > entry) {
      entry = axisEntry
      contact = { axis, limit }
    }
    exit = Math.min(exit, ((speed > 0 ? upper : lower) - start) / speed)
  }

  // The interval is open: landing on a face or touching an edge is allowed.
  const time = Math.max(0, entry)
  return contact && time < exit ? { ...contact, time } : null
}

const queries: CollisionQueries = {
  penetrationDepth(first, second) {
    return Math.max(0, penetration(first.center, centerBounds(halfExtents(first), halfExtents(second), second.center)))
  },

  firstContact(box, delta, obstacles) {
    const moving = halfExtents(box)
    let first: ReturnType<CollisionQueries['firstContact']> = null
    for (const obstacle of obstacles) {
      const fixed = halfExtents(obstacle)
      if (!castCandidate(box, moving, delta, obstacle, fixed)) continue
      const hit = contactAlongPath(box.center, delta, centerBounds(moving, fixed, obstacle.center))
      if (hit && (!first || hit.time < first.time)) first = { ...hit, id: obstacle.id }
    }
    return first
  },

  overlappingIds(boxes) {
    const ids = new Set<string>()
    const extents = boxes.map(halfExtents)
    for (let first = 0; first < boxes.length; first += 1) {
      for (let second = first + 1; second < boxes.length; second += 1) {
        const bounds = centerBounds(extents[first], extents[second], boxes[second].center)
        if (penetration(boxes[first].center, bounds) > 0) {
          ids.add(boxes[first].id)
          ids.add(boxes[second].id)
        }
      }
    }
    return ids
  },
}

export async function initializeRapierCollisions(): Promise<CollisionQueries> {
  await RAPIER.init()
  return queries
}
