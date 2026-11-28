import { axes, boxBounds, withAxis } from '../domain/project'
import type { Box, ProjectVector } from '../domain/project'
import { contactTolerance } from './resizeCollisions'

type Bounds = ReturnType<typeof boxBounds>

export const spaceLimitNotice = 'The Space boundary limits this edit.'

// Remove the intersection, keeping up to six disjoint slabs of the uncovered volume.
function subtract(body: Bounds, space: Bounds, tolerance: readonly number[]): Bounds[] {
  let { min, max } = body
  const remaining: Bounds[] = []
  for (const axis of axes) {
    if (Math.min(max[axis], space.max[axis]) - Math.max(min[axis], space.min[axis]) <= 0) {
      return [body]
    }
    if (space.min[axis] > min[axis]) {
      remaining.push({ min, max: withAxis(max, axis, space.min[axis]) })
      min = withAxis(min, axis, space.min[axis])
    }
    if (space.max[axis] < max[axis]) {
      remaining.push({ min: withAxis(min, axis, space.max[axis]), max })
      max = withAxis(max, axis, space.max[axis])
    }
  }
  return remaining.filter(({ min, max }) => axes.every((axis) => max[axis] - min[axis] > tolerance[axis]))
}

function contains(body: Bounds, spaces: readonly Bounds[]) {
  const tolerance = axes.map((axis) => Math.min(contactTolerance, (body.max[axis] - body.min[axis]) / 4))
  let remaining = [body]
  for (const space of spaces) {
    remaining = remaining.flatMap((region) => subtract(region, space, tolerance))
    if (!remaining.length) return true
  }
  return false
}

function spaceBounds(boxes: readonly Box[]) {
  return boxes.filter(({ kind }) => kind === 'spaceBox').map(boxBounds)
}

export function outsideSpaceIds(boxes: readonly Box[]) {
  const spaces = spaceBounds(boxes)
  return new Set(spaces.length ? boxes.filter((box) =>
    box.kind === 'box' && !contains(boxBounds(box), spaces)).map(({ id }) => id) : [])
}

function interpolate(from: ProjectVector, to: ProjectVector, time: number): ProjectVector {
  return [
    from[0] + (to[0] - from[0]) * time,
    from[1] + (to[1] - from[1]) * time,
    from[2] + (to[2] - from[2]) * time,
  ]
}

function firstExit(start: Bounds, end: Bounds, spaces: readonly Bounds[]) {
  // Coverage cannot change between crossings of a moving face and a Space face.
  const crossings = new Set([0, 1])
  for (const axis of axes) {
    for (const face of ['min', 'max'] as const) {
      const travel = end[face][axis] - start[face][axis]
      if (travel === 0) continue
      for (const space of spaces) {
        for (const boundary of [space.min[axis], space.max[axis]]) {
          const time = (boundary - start[face][axis]) / travel
          if (time > 0 && time < 1) crossings.add(time)
        }
      }
    }
  }
  const times = [...crossings].sort((first, second) => first - second)
  const boundsAt = (time: number) => ({
    min: interpolate(start.min, end.min, time),
    max: interpolate(start.max, end.max, time),
  })
  let entered = contains(start, spaces)
  for (let index = 1; index < times.length; index += 1) {
    const lower = times[index - 1]
    const time = lower / 2 + times[index] / 2
    const inside = contains(boundsAt(time), spaces)
    // A box left outside by Shift or a Space edit can move freely until it reenters.
    if (!inside && (entered || (index > 1 && contains(boundsAt(lower), spaces)))) return lower
    entered ||= inside
  }
  return 1
}

export function firstSpaceExit(before: readonly Box[], after: readonly Box[]) {
  const spaces = spaceBounds(before)
  if (!spaces.length) return 1
  let time = 1
  for (const [index, box] of before.entries()) {
    if (box.kind !== 'box' || box === after[index]) continue
    time = Math.min(time, firstExit(boxBounds(box), boxBounds(after[index]), spaces))
    if (time === 0) break
  }
  return time
}

export function newlyOutsideSpace(before: readonly Box[], after: readonly Box[]) {
  const previous = outsideSpaceIds(before)
  return [...outsideSpaceIds(after)].some((id) => !previous.has(id))
}

export function findSpacePlacement(
  bodies: readonly Box[], existing: readonly Box[], preferred: ProjectVector,
): ProjectVector | undefined {
  const spaces = spaceBounds(existing)
  if (!spaces.length) return preferred
  const furniture = existing.filter(({ kind }) => kind === 'box').map(boxBounds)
  const bounds = bodies.map(boxBounds)
  const ranges = axes.map((axis) => {
    const low = Math.min(...spaces.map(({ min }) => min[axis])) - Math.min(...bounds.map(({ min }) => min[axis]))
    const high = Math.max(...spaces.map(({ max }) => max[axis])) - Math.max(...bounds.map(({ max }) => max[axis]))
    return { low, high }
  })
  if (ranges.some(({ low, high }) => low > high + contactTolerance)) return undefined
  const fits = (delta: ProjectVector) => bounds.every(({ min, max }) => {
    const moved = {
      min: [min[0] + delta[0], min[1] + delta[1], min[2] + delta[2]] as const,
      max: [max[0] + delta[0], max[1] + delta[1], max[2] + delta[2]] as const,
    }
    return contains(moved, spaces) && !furniture.some((obstacle) => axes.every((axis) =>
      Math.min(moved.max[axis], obstacle.max[axis]) - Math.max(moved.min[axis], obstacle.min[axis]) > contactTolerance))
  })
  if (fits(preferred)) return preferred

  // Coverage and collision status can only change at alignments with another face.
  const fixed = [...spaces, ...furniture]
  const candidates = axes.map((axis) => {
    const positions = new Set([preferred[axis]])
    for (const body of bounds) {
      for (const obstacle of fixed) {
        for (const face of [obstacle.min[axis], obstacle.max[axis]]) {
          positions.add(face - body.min[axis])
          positions.add(face - body.max[axis])
        }
      }
    }
    const { low, high } = ranges[axis]
    return [...positions].filter((position) =>
      Number.isFinite(position) && position >= low - contactTolerance && position <= high + contactTolerance)
      .sort((first, second) => Math.abs(first - preferred[axis]) - Math.abs(second - preferred[axis]))
  })
  for (const x of candidates[0]) {
    for (const z of candidates[2]) {
      for (const y of candidates[1]) {
        const delta: ProjectVector = [x, y, z]
        if (fits(delta)) return delta
      }
    }
  }
}
