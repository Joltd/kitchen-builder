import { Html, Line } from '@react-three/drei'
import { DoubleSide, FrontSide, Matrix4, Quaternion, Vector3 } from 'three'
import { axes, axisVector, facePlane, localAxis, withAxis } from '../domain/project'
import type { Box, BoxFace, FaceReference } from '../domain/project'
import { millimetersPerMeter, toSceneDirection, toScenePosition } from './sceneCoordinates'

export type FaceRole = 'moving' | 'reference'
export type FaceHighlights = Partial<Record<FaceRole, FaceReference>>

const colors = { moving: '#52e0cc', reference: '#94b0ff' }

export function boxFaceFromSceneNormal({ x, y, z }: Vector3): BoxFace {
  if (x !== 0) return { axis: 0, side: x > 0 ? 1 : -1 }
  if (y !== 0) return { axis: 2, side: y > 0 ? 1 : -1 }
  return { axis: 1, side: z < 0 ? 1 : -1 }
}

export function FaceHighlight({ box, face, role, hover, depthTest = true }: {
  box: Box; face: BoxFace; role: FaceRole; hover: boolean; depthTest?: boolean
}) {
  const { axis, coordinate, direction } = facePlane(box, face)
  const [u, v] = axes.filter((axis) => axis !== face.axis)
  const normal = toSceneDirection(axisVector(axis, direction))
  const tangent = toSceneDirection(localAxis(box, u))
  const bitangent = new Vector3().crossVectors(normal, tangent)
  const quaternion = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(tangent, bitangent, normal))
  const position = toScenePosition(withAxis(box.center, axis, coordinate)).addScaledVector(normal, 0.0001)
  const halfWidth = box.dimensions[u] / (2 * millimetersPerMeter)
  const halfHeight = box.dimensions[v] / (2 * millimetersPerMeter)
  const color = colors[role]
  const space = box.kind === 'spaceBox'
  return (
    <group position={position} quaternion={quaternion}>
      <mesh renderOrder={depthTest ? 0 : 3}>
        <planeGeometry args={[halfWidth * 2, halfHeight * 2]} />
        <meshBasicMaterial
          color={color} transparent opacity={hover ? 0.19 : 0.46}
          side={depthTest && !space ? FrontSide : DoubleSide} depthTest={depthTest} depthWrite={false}
        />
      </mesh>
      <Line points={[
        [-halfWidth, -halfHeight, 0], [halfWidth, -halfHeight, 0], [halfWidth, halfHeight, 0],
        [-halfWidth, halfHeight, 0], [-halfWidth, -halfHeight, 0],
      ]} color={color} lineWidth={hover ? 1 : 2} depthTest={depthTest} renderOrder={depthTest ? 0 : 3} />
    </group>
  )
}

function OffsetMarker({ box, face, signedOffset }: { box: Box; face: BoxFace; signedOffset: number }) {
  const { axis, coordinate, direction } = facePlane(box, face)
  const start = toScenePosition(withAxis(box.center, axis, coordinate))
  const normal = toSceneDirection(axisVector(axis, direction * Math.sign(signedOffset)))
  const length = Math.abs(signedOffset) / millimetersPerMeter
  const end = start.clone().addScaledVector(normal, length)
  const headLength = Math.min(0.06, length * 0.45)
  const arrowRotation = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), normal)
  const projectDirection = direction * signedOffset > 0 ? '+' : '−'

  return (
    <>
      {length > 0 && (
        <>
          <Line points={[start, end]} color="#fff4dd" lineWidth={2} depthTest={false} renderOrder={3} />
          <mesh position={end.clone().addScaledVector(normal, -headLength / 2)} quaternion={arrowRotation} renderOrder={3}>
            <coneGeometry args={[headLength * 0.45, headLength, 12]} />
            <meshBasicMaterial color="#fff4dd" depthTest={false} />
          </mesh>
        </>
      )}
      <Html position={end} center pointerEvents="none" style={{ pointerEvents: 'none' }}>
        <output className="offset-marker">
          {length > 0 ? `${Math.abs(signedOffset)} mm · ${projectDirection}${'XYZ'[axis]}` : '0 mm · Coplanar'}
        </output>
      </Html>
    </>
  )
}

export function ConstraintOverlay({ boxes, highlights, hover, signedOffset, depthTest }: {
  boxes: readonly Box[]
  highlights?: FaceHighlights
  hover: { face: FaceReference; role: FaceRole } | null
  signedOffset?: number
  depthTest?: boolean
}) {
  const moving = boxes.find(({ id }) => id === highlights?.moving?.boxId)
  const reference = boxes.find(({ id }) => id === highlights?.reference?.boxId)
  const hovered = boxes.find(({ id }) => id === hover?.face.boxId)
  return (
    <>
      {moving && highlights?.moving && <FaceHighlight box={moving} face={highlights.moving} role="moving" hover={false} depthTest={depthTest} />}
      {reference && highlights?.reference && <FaceHighlight box={reference} face={highlights.reference} role="reference" hover={false} depthTest={depthTest} />}
      {hovered && hover && <FaceHighlight box={hovered} face={hover.face} role={hover.role} hover />}
      {moving && reference && highlights?.reference && signedOffset !== undefined &&
        <OffsetMarker box={reference} face={highlights.reference} signedOffset={signedOffset} />}
    </>
  )
}
