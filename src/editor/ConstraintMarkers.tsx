import { Html } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { Raycaster, Vector2, Vector3 } from 'three'
import type { Mesh } from 'three'
import { axisVector, facePlane, withAxis } from '../domain/project'
import type { Box, ParallelFaces } from '../domain/project'
import type { FaceRole } from './ConstraintOverlay'
import { toSceneDirection, toScenePosition } from './sceneCoordinates'

interface FaceMarker {
  boxId: string
  position: Vector3
  normal: Vector3
  links: { id: string; label: string; offset: number; role: FaceRole }[]
}

function groupByFace(boxes: readonly Box[], constraints: readonly ParallelFaces[]) {
  const boxById = new Map(boxes.map((box) => [box.id, box]))
  const faces = new Map<string, FaceMarker>()
  for (const constraint of constraints) {
    for (const role of ['moving', 'reference'] as const) {
      const face = constraint[role]
      const other = constraint[role === 'moving' ? 'reference' : 'moving']
      const box = boxById.get(face.boxId)
      const otherBox = boxById.get(other.boxId)
      if (!box || !otherBox || box.kind === 'spaceBox') continue

      const key = `${face.boxId}/${face.axis}/${face.side}`
      let marker = faces.get(key)
      if (!marker) {
        const { axis, coordinate, direction } = facePlane(box, face)
        const normal = toSceneDirection(axisVector(axis, direction))
        const position = toScenePosition(withAxis(box.center, axis, coordinate)).addScaledVector(normal, 0.00025)
        marker = { boxId: box.id, position, normal, links: [] }
        faces.set(key, marker)
      }

      const localFace = `${'XYZ'[face.axis]}${face.side === 1 ? '+' : '−'}`
      const otherFace = `${'XYZ'[other.axis]}${other.side === 1 ? '+' : '−'}`
      marker.links.push({
        id: constraint.id, role, offset: constraint.offset,
        label: `Parallel Faces, ${box.name} ${localFace} to ${otherBox.name} ${otherFace}, ${constraint.offset} mm`,
      })
    }
  }
  return faces
}

export function ConstraintMarkers({ boxes, constraints, boxMeshes, portal, inspectedId, dragging, onInspect }: {
  boxes: readonly Box[]
  constraints: readonly ParallelFaces[]
  boxMeshes: RefObject<Map<string, Mesh>>
  portal: RefObject<HTMLDivElement>
  inspectedId: string | null
  dragging: boolean
  onInspect: (id: string, boxId: string) => void
}) {
  const faces = useMemo(() => groupByFace(boxes, constraints), [boxes, constraints])
  const rows = useRef(new Map<string, HTMLDivElement>())
  const { invalidate } = useThree()
  const { raycaster, projected, pointer } = useMemo(() => ({
    raycaster: new Raycaster(),
    projected: new Vector3(),
    pointer: new Vector2(),
  }), [])

  useFrame(({ camera, size }) => {
    camera.updateMatrixWorld()
    const meshes = [...boxMeshes.current.values()]
    for (const mesh of meshes) mesh.updateWorldMatrix(true, false)

    for (const [key, { position, normal }] of faces) {
      const row = rows.current.get(key)
      if (!row) continue
      projected.copy(position).project(camera)
      let visible = Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1 && Math.abs(projected.z) < 1
      if (visible) {
        raycaster.setFromCamera(pointer.set(projected.x, projected.y), camera)
        visible = raycaster.ray.direction.dot(normal) < -0.001
        if (visible) {
          raycaster.far = raycaster.ray.origin.distanceTo(position)
          visible = raycaster.intersectObjects(meshes, false).length === 0
        }
      }
      row.style.visibility = visible ? 'visible' : 'hidden'
      if (visible) {
        row.style.left = `${(projected.x + 1) * size.width / 2}px`
        row.style.top = `${(1 - projected.y) * size.height / 2}px`
      }
    }
  })

  return (
    <Html
      fullscreen
      portal={portal}
      wrapperClass="handle-overlay"
      style={{ pointerEvents: 'none' }}
      calculatePosition={(_, __, { width, height }) => [width / 2, height / 2]}
      onOcclude={() => {}}
      zIndexRange={[1, 1]}
    >
      {[...faces].map(([key, { boxId, links }]) => (
        <div key={key} className="scene-constraint-markers" ref={(row) => {
          if (row) {
            rows.current.set(key, row)
            invalidate()
          } else {
            rows.current.delete(key)
          }
        }}>
          {links.map(({ id, label, offset, role }) => (
            <button
              key={id}
              type="button"
              data-role={role}
              title={label}
              aria-label={label}
              aria-pressed={id === inspectedId}
              disabled={dragging}
              onClick={() => onInspect(id, boxId)}
            >
              <span aria-hidden="true">∥</span> {offset} mm
            </button>
          ))}
        </div>
      ))}
    </Html>
  )
}
