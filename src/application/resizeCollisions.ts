import { axes, boxBounds } from '../domain/project'
import type { Axis, Box, ProjectVector } from '../domain/project'

export const contactTolerance = 1e-8
type Bounds = ReturnType<typeof boxBounds>

// Two intervals overlap strictly on an axis only when both distances are positive.
function overlaps(first: Bounds, second: Bounds, axis: Axis) {
  return [first.max[axis] - second.min[axis], second.max[axis] - first.min[axis]] as const
}

function initialDepth(first: Bounds, second: Bounds) {
  return Math.max(0, Math.min(...axes.flatMap((axis) => overlaps(first, second, axis))))
}

export function resizeSeparation(first: Bounds, second: Bounds, axis: Axis) {
  const depth = initialDepth(first, second)
  if (axes.some((other) => other !== axis &&
    Math.min(...overlaps(first, second, other)) <= depth + contactTolerance)) return undefined

  const distances = overlaps(first, second, axis)
  // Keep the original order of separated boxes. For existing overlap, hold its
  // shallower side to the initial penetration, as in the move sweep.
  return { firstBeforeSecond: distances[0] <= distances[1], depth }
}

export function firstResizeContact(before: readonly Box[], after: readonly Box[]) {
  const start = before.map(boxBounds)
  const end = after.map(boxBounds)
  let time = 1
  const blockerIds = new Set<string>()
  for (let first = 0; first < before.length; first += 1) {
    if (before[first].kind === 'spaceBox') continue
    for (let second = first + 1; second < before.length; second += 1) {
      if (before[second].kind === 'spaceBox') continue
      if (before[first] === after[first] && before[second] === after[second]) continue
      const depth = initialDepth(start[first], start[second])
      let entry = 0
      let exit = 1
      for (const axis of axes) {
        const from = overlaps(start[first], start[second], axis)
        const to = overlaps(end[first], end[second], axis)
        for (const direction of [0, 1] as const) {
          const initial = from[direction] - depth
          const final = to[direction] - depth
          if (initial <= contactTolerance && final <= contactTolerance) {
            exit = 0
          } else if (initial <= contactTolerance) {
            entry = Math.max(entry, -initial / (final - initial))
          } else if (final <= contactTolerance) {
            exit = Math.min(exit, initial / (initial - final))
          }
        }
      }
      if (entry >= exit || entry > time) continue
      if (entry < time) blockerIds.clear()
      time = entry
      if (before[first] !== after[first]) blockerIds.add(before[second].id)
      if (before[second] !== after[second]) blockerIds.add(before[first].id)
    }
  }
  return { time, blockerIds: [...blockerIds] }
}

export function interpolateResize(before: readonly Box[], after: readonly Box[], time: number) {
  if (time === 0) return before
  if (time === 1) return after
  const interpolate = (from: ProjectVector, to: ProjectVector): ProjectVector => [
    from[0] + (to[0] - from[0]) * time,
    from[1] + (to[1] - from[1]) * time,
    from[2] + (to[2] - from[2]) * time,
  ]
  return before.map((box, index) => {
    const target = after[index]
    return box === target ? box : {
      ...box,
      center: interpolate(box.center, target.center),
      dimensions: interpolate(box.dimensions, target.dimensions),
    }
  })
}
