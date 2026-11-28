import { Line } from '@react-three/drei'
import type { PlaneTarget } from '../application/planeTarget'
import { axes, axisVector, boxBounds, withAxis } from '../domain/project'
import type { Box, selectionFrame } from '../domain/project'
import { FaceHighlight } from './ConstraintOverlay'
import { toScenePosition } from './sceneCoordinates'

export function PlaneOverlay({ bounds, source, target }: {
  bounds: Pick<NonNullable<ReturnType<typeof selectionFrame>>, 'min' | 'max'>
  source?: Box
  target: PlaneTarget
}) {
  const { axis, coordinate, face } = target
  const [u, v] = axes.filter((candidate) => candidate !== axis)
  const sourceBounds = source ? boxBounds(source) : bounds
  const padding = 60
  const minU = Math.min(bounds.min[u], sourceBounds.min[u]) - padding
  const maxU = Math.max(bounds.max[u], sourceBounds.max[u]) + padding
  const minV = Math.min(bounds.min[v], sourceBounds.min[v]) - padding
  const maxV = Math.max(bounds.max[v], sourceBounds.max[v]) + padding
  const origin = axisVector(axis, coordinate)
  const point = (first: number, second: number) => toScenePosition(withAxis(withAxis(origin, u, first), v, second))

  return (
    <>
      <Line
        points={[point(minU, minV), point(maxU, minV), point(maxU, maxV), point(minU, maxV), point(minU, minV)]}
        color="#94b0ff"
        lineWidth={2}
        dashed
        dashSize={0.05}
        gapSize={0.03}
        depthTest={false}
        depthWrite={false}
        renderOrder={3}
      />
      {source && face && <FaceHighlight box={source} face={face} role="reference" hover={false} depthTest={false} />}
    </>
  )
}
