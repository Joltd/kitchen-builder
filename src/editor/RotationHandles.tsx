import { Html } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { Vector3 } from 'three'
import type { Vector2 } from 'three'
import { axes, axisVector } from '../domain/project'
import type { Axis, BoxFace, ProjectVector } from '../domain/project'
import { axisColors } from './BoxHandles'
import { viewportPoint } from './handleOverlay'
import { millimetersPerMeter, toSceneDirection, toScenePosition } from './sceneCoordinates'

const sides = [-1, 1] as const
const markerIds = ['negative', 'positive'] as const
const arcSpan = 2 * Math.PI / 3
const preferredStarts = [Math.PI * .42, -Math.PI * .18, -Math.PI * .22]
const phaseOffsets = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6].map((step) => step * Math.PI / 6)
const markerWidth = 50
const markerHeight = 30
const markerOffsets = [0, -1, 1, -2, 2, -3, 3]

function overlap(first: Vector2, second: Vector2) {
  return Math.max(0, markerWidth - Math.abs(first.x - second.x)) *
    Math.max(0, markerHeight - Math.abs(first.y - second.y))
}

function separateMarker(point: Vector2, placed: readonly Vector2[], clamp: (point: Vector2) => Vector2) {
  const available = (candidate: Vector2) => placed.every((other) => overlap(candidate, other) === 0)
  if (available(point)) return point

  let nearest = point
  let nearestDistance = Infinity
  for (const x of markerOffsets) {
    for (const y of markerOffsets) {
      const candidate = clamp(point.clone().set(point.x + x * markerWidth, point.y + y * markerHeight))
      const distance = candidate.distanceToSquared(point)
      if (distance < nearestDistance && available(candidate)) {
        nearest = candidate
        nearestDistance = distance
      }
    }
  }
  return nearest
}

export function RotationHandles({
  frame, portal, groupId, onApply,
}: {
  frame: { center: ProjectVector; dimensions: ProjectVector }
  portal: RefObject<HTMLDivElement>
  groupId: string
  onApply: (direction: BoxFace) => void
}) {
  const invalidate = useThree((state) => state.invalidate)
  const overlay = useRef<HTMLDivElement>(null)
  const pivot = useRef<SVGCircleElement>(null)
  const arcPaths = useRef<(SVGPathElement | null)[]>([])
  const leaders = useRef<(SVGPathElement | null)[]>([])
  const markers = useRef<(HTMLButtonElement | null)[]>([])
  const { center, radius, planes } = useMemo(() => ({
    center: toScenePosition(frame.center),
    radius: Math.hypot(...frame.dimensions) * .55 / millimetersPerMeter,
    planes: axes.map((axis) => ({
      normal: toSceneDirection(axisVector(axis)),
      first: toSceneDirection(axisVector((axis + 1) % 3 as Axis)),
      second: toSceneDirection(axisVector((axis + 2) % 3 as Axis)),
    })),
  }), [frame])

  useFrame(({ camera, size: { width, height } }) => {
    if (!overlay.current || width < markerWidth || height < markerHeight) return
    camera.updateMatrixWorld()
    const origin = center.clone().project(camera)
    const originPixel = viewportPoint(origin, width, height)
    const visible = Math.abs(origin.z) < 1 && originPixel.x >= 0 && originPixel.x <= width &&
      originPixel.y >= 0 && originPixel.y <= height
    overlay.current.style.visibility = visible ? 'visible' : 'hidden'
    if (!visible) return

    pivot.current?.setAttribute('cx', String(originPixel.x))
    pivot.current?.setAttribute('cy', String(originPixel.y))
    const onePixel = new Vector3(origin.x + 2 / width, origin.y, origin.z).unproject(camera).distanceTo(center)
    const maxRadius = Math.min(width, height) * .38
    const displayRadius = Math.min(maxRadius * onePixel, Math.max(Math.min(76, maxRadius) * onePixel, radius))
    // Edge-on planes have fewer usable positions, so place their markers first.
    const viewDirection = camera.getWorldDirection(new Vector3())
    const axisOrder = [...axes].sort((a, b) =>
      Math.abs(viewDirection.dot(planes[a].normal)) - Math.abs(viewDirection.dot(planes[b].normal)))
    const placed: Vector2[] = []
    const toPath = (points: readonly Vector2[]) => points.map(({ x, y }, index) =>
      `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
    const clamp = (point: Vector2) => point.clone().set(
      Math.min(width - markerWidth / 2, Math.max(markerWidth / 2, point.x)),
      Math.min(height - markerHeight / 2, Math.max(markerHeight / 2, point.y)),
    )

    for (const axis of axisOrder) {
      const { first, second } = planes[axis]
      const project = (angle: number) => viewportPoint(center.clone()
        .addScaledVector(first, displayRadius * Math.cos(angle))
        .addScaledVector(second, displayRadius * Math.sin(angle))
        .project(camera), width, height)
      // Pick a visible segment with distinct endpoints, including when a plane is seen edge-on.
      let best: { start: number; anchors: Vector2[]; points: Vector2[]; penalty: number } | undefined
      for (const offset of phaseOffsets) {
        const start = preferredStarts[axis] + offset
        const anchors = [project(start), project(start + arcSpan)]
        const points = anchors.map(clamp)
        const crowding = placed.reduce((sum, point) => sum + overlap(points[0], point) + overlap(points[1], point), 0)
        const displacement = points[0].distanceTo(anchors[0]) + points[1].distanceTo(anchors[1])
        const penalty = 4 * (overlap(points[0], points[1]) + crowding) + displacement
        if (!best || penalty < best.penalty) best = { start, anchors, points, penalty }
        if (penalty === 0) break
      }
      if (!best) continue
      const { start, anchors, points } = best
      const arc = Array.from({ length: 25 }, (_, index) => project(start + arcSpan * index / 24))
      arcPaths.current[axis]?.setAttribute('d', toPath(arc))
      for (const [sideIndex, proposed] of points.entries()) {
        const point = separateMarker(proposed, placed, clamp)
        placed.push(point)
        const index = axis * 2 + sideIndex
        const button = markers.current[index]
        if (button) {
          button.style.left = `${point.x}px`
          button.style.top = `${point.y}px`
        }
        leaders.current[index]?.setAttribute('d', toPath([anchors[sideIndex], point]))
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
      zIndexRange={[2, 2]}
    >
      <div id={groupId} className="rotation-overlay" role="group" aria-label="Rotation markers" ref={overlay}>
        <svg className="rotation-guides" aria-hidden="true">
          <circle className="rotation-pivot" ref={pivot} r={3} />
          {axes.map((axis) => (
            <g key={axis} stroke={axisColors[axis]}>
              <path ref={(path) => { arcPaths.current[axis] = path }} />
              {markerIds.map((id, index) => <path key={id} ref={(path) => { leaders.current[axis * 2 + index] = path }} />)}
            </g>
          ))}
        </svg>
        {axes.flatMap((axis) => sides.map((side, index) => {
          const angle = side === 1 ? '+90°' : '−90°'
          const name = 'XYZ'[axis]
          return (
            <button
              key={`${name}${side}`}
              ref={(button) => {
                markers.current[axis * 2 + index] = button
                if (button) invalidate()
              }}
              type="button"
              className="edit-handle rotation-handle"
              style={{ color: axisColors[axis] }}
              aria-label={`Rotate ${angle} around ${name}`}
              onClick={(event) => {
                event.stopPropagation()
                onApply({ axis, side })
              }}
            >
              {name} {angle}
            </button>
          )
        }))}
      </div>
    </Html>
  )
}
