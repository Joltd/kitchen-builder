import { facePlane, withAxis } from '../domain/project'
import type { Box, BoxFace } from '../domain/project'

export function measurePlanes(first: Box, firstFace: BoxFace, second: Box, secondFace: BoxFace) {
  if (first.id === second.id && firstFace.axis === secondFace.axis && firstFace.side === secondFace.side) return
  const from = facePlane(first, firstFace)
  const to = facePlane(second, secondFace)
  const distance = Math.abs(to.coordinate - from.coordinate)
  if (from.axis !== to.axis || !Number.isFinite(distance)) return

  const start = withAxis(first.center, from.axis, from.coordinate)
  const end = withAxis(start, from.axis, to.coordinate)
  const reference = withAxis(second.center, to.axis, to.coordinate)
  return { distance, start, end, reference }
}
