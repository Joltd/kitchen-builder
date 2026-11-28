import { withAxis } from '../domain/project'
import type { Axis, Box, ProjectVector } from '../domain/project'
import { firstSpaceExit } from './spacePlacement'

interface SweepHit {
  id: string
  time: number
  axis: Axis
  limit: number
}

export interface CollisionQueries {
  firstContact(box: Box, delta: ProjectVector, obstacles: readonly Box[]): SweepHit | null
  overlappingIds(boxes: readonly Box[]): ReadonlySet<string>
  penetrationDepth(first: Box, second: Box): number
}

export function translated(center: ProjectVector, delta: ProjectVector, time = 1): ProjectVector {
  return [center[0] + delta[0] * time, center[1] + delta[1] * time, center[2] + delta[2] * time]
}

export function difference(target: ProjectVector, center: ProjectVector): ProjectVector {
  return [target[0] - center[0], target[1] - center[1], target[2] - center[2]]
}

function isMoving(delta: ProjectVector) {
  return delta.some((amount) => amount !== 0)
}

function groupDelta(box: Box, delta: ProjectVector, groups: readonly ReadonlySet<string>[]): ProjectVector {
  const amount = (axis: Axis) => groups[axis].has(box.id) ? delta[axis] : 0
  return [amount(0), amount(1), amount(2)]
}

export function firstGroupContact(
  boxes: readonly Box[],
  deltas: readonly ProjectVector[],
  collisions: CollisionQueries,
) {
  let first: (SweepHit & { moving: number; obstacle: number }) | null = null
  const movingIds = deltas.map(isMoving)
  for (let moving = 0; moving < boxes.length; moving += 1) {
    if (!movingIds[moving] || boxes[moving].kind === 'spaceBox') continue
    for (let obstacle = 0; obstacle < boxes.length; obstacle += 1) {
      if (boxes[obstacle].kind === 'spaceBox' || obstacle === moving || (movingIds[obstacle] && obstacle < moving)) continue
      // Cast against the obstacle's starting pose in its own moving frame.
      const relative = difference(deltas[moving], deltas[obstacle])
      if (!isMoving(relative)) continue
      const hit = collisions.firstContact(boxes[moving], relative, [boxes[obstacle]])
      if (hit && (!first || hit.time < first.time)) first = { ...hit, moving, obstacle }
    }
  }
  return first
}

export function resolveGroupMove(
  boxes: readonly Box[],
  groups: readonly ReadonlySet<string>[],
  movement: { delta: ProjectVector; target?: Pick<Box, 'id' | 'center'> },
  collisions: CollisionQueries,
  force: boolean,
  editingSpace = false,
) {
  let { delta } = movement
  const { target } = movement
  let objects = boxes
  let spaceBlocked = false
  const blockerIds = new Set<string>()
  const targets = boxes.map((box) => box.id === target?.id
    ? target.center
    : translated(box.center, groupDelta(box, delta, groups)))
  if (targets.some((center) => !center.every(Number.isFinite))) return null

  while (isMoving(delta)) {
    const deltas = objects.map((box) => groupDelta(box, delta, groups))
    const hit = force ? null : firstGroupContact(objects, deltas, collisions)
    const proposed = objects.map((box, index) => isMoving(deltas[index]) ? { ...box, center: targets[index] } : box)
    const spaceTime = force || editingSpace ? 1 : firstSpaceExit(objects, proposed)
    if (spaceTime < 1 && spaceTime <= (hit?.time ?? 1)) {
      objects = spaceTime === 0 ? objects : objects.map((box, index) => isMoving(deltas[index])
        ? { ...box, center: translated(box.center, difference(targets[index], box.center), spaceTime) } : box)
      spaceBlocked = true
      break
    }
    if (!hit) {
      objects = proposed
      break
    }

    const { axis, moving, obstacle, limit, time } = hit
    const movingTowardObstacle = deltas[moving][axis] !== 0
    const advance = (limit - objects[moving].center[axis]) * (movingTowardObstacle ? 1 : -1)
    blockerIds.add(boxes[movingTowardObstacle ? obstacle : moving].id)
    objects = objects.map((box, index) => {
      const step = deltas[index]
      if (!isMoving(step)) return box
      const center = translated(box.center, step, time)
      if (step[axis] === 0) return { ...box, center }
      const coordinate = movingTowardObstacle && index === moving ? limit : box.center[axis] + advance
      targets[index] = withAxis(targets[index], axis, coordinate)
      return { ...box, center: withAxis(center, axis, coordinate) }
    })
    delta = withAxis(translated([0, 0, 0], delta, 1 - time), axis, 0)
  }

  return { objects, blockerIds: [...blockerIds], spaceBlocked }
}
