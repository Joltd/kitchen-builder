import { Matrix4, Quaternion, Vector3 } from 'three'
import { localAxis } from '../domain/project'
import type { Box, ProjectVector } from '../domain/project'

export const millimetersPerMeter = 1000

export function toSceneDirection([x, y, z]: ProjectVector): Vector3 {
  return new Vector3(x, z, -y)
}

export function toScenePosition(position: ProjectVector): Vector3 {
  return toSceneDirection(position).divideScalar(millimetersPerMeter)
}

export function boxRotation(box: Box): Quaternion {
  const x = toSceneDirection(localAxis(box, 0))
  const y = toSceneDirection(localAxis(box, 2))
  const z = toSceneDirection(localAxis(box, 1)).negate()
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z))
}
