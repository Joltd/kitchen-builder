import { Html } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import type { Vector2 } from 'three'
import { axes, localAxis } from '../domain/project'
import type { Axis, Box, BoxFace } from '../domain/project'
import { axisColors } from './BoxHandles'
import { placeHandle, viewportPoint } from './handleOverlay'
import { millimetersPerMeter, toSceneDirection, toScenePosition } from './sceneCoordinates'

export type MarkerInput = 'hovered' | 'focused'

const directions = axes.flatMap((axis) => ([-1, 1] as const).map((side) => ({ axis, side })))
const markerSpacing = 42

export function directionLabel({ axis, side }: BoxFace) {
  return `${side === 1 ? '+' : '−'}${'XYZ'[axis]}`
}

export function DirectionHandles({
  geometry, portal, tool, groupId, selected, lockedAxes, status, onPreview, onApply,
}: {
  geometry: Pick<Box, 'center' | 'dimensions' | 'orientation'>
  portal: RefObject<HTMLDivElement>
  tool: string
  groupId: string
  selected?: BoxFace | null
  lockedAxes?: readonly Axis[]
  status?: string
  onPreview?: (input: MarkerInput, direction: BoxFace | null) => void
  onApply: (direction: BoxFace) => void
}) {
  const invalidate = useThree((state) => state.invalidate)
  const buttons = useRef(new Map<BoxFace, HTMLButtonElement>())
  const { center, anchors } = useMemo(() => {
    const center = toScenePosition(geometry.center)
    return {
      center,
      anchors: directions.map(({ axis, side }) => center.clone().addScaledVector(
        toSceneDirection(localAxis(geometry, axis)), side * geometry.dimensions[axis] / (2 * millimetersPerMeter),
      )),
    }
  }, [geometry])

  useFrame(({ camera, size: { width, height } }) => {
    camera.updateMatrixWorld()
    const origin = center.clone().project(camera)
    const originPixel = viewportPoint(origin, width, height)
    const placed: Vector2[] = []

    directions.forEach((direction, index) => {
      const button = buttons.current.get(direction)
      if (!button) return

      const face = anchors[index].clone().project(camera)
      const offset = viewportPoint(face, width, height).sub(originPixel)
      const distance = offset.length()
      // In an end-on view the two face centers coincide. Spread the signed pair diagonally.
      if (distance < 0.01) offset.set(direction.side, direction.side)
      offset.normalize()
      const position = originPixel.clone().addScaledVector(offset, Math.max(56, distance + 16))
      while (placed.some((other) => position.distanceTo(other) < markerSpacing)) {
        position.addScaledVector(offset, markerSpacing)
      }

      const visible = Math.abs(origin.z) < 1 && Math.abs(face.z) < 1 &&
        position.x >= 16 && position.x <= width - 16 && position.y >= 14 && position.y <= height - 14
      button.parentElement!.style.visibility = visible ? 'visible' : 'hidden'
      if (!visible) return
      placed.push(position)
      placeHandle(button, position, originPixel)
    })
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
      <div id={groupId} role="group" aria-label={`${tool} directions`}>
        {directions.map((direction) => {
          const label = directionLabel(direction)
          return (
            <div className="handle-marker" key={label} style={{ color: axisColors[direction.axis] }}>
              <button
                ref={(button) => {
                  if (button) {
                    buttons.current.set(direction, button)
                    invalidate()
                  } else {
                    buttons.current.delete(direction)
                  }
                }}
                type="button"
                className="edit-handle direction-handle"
                aria-label={`${tool} along ${label}`}
                aria-pressed={selected === undefined ? undefined
                  : selected?.axis === direction.axis && selected.side === direction.side}
                disabled={lockedAxes?.includes(direction.axis)}
                onPointerEnter={() => onPreview?.('hovered', direction)}
                onPointerLeave={() => onPreview?.('hovered', null)}
                onFocus={() => onPreview?.('focused', direction)}
                onBlur={() => onPreview?.('focused', null)}
                onClick={(event) => {
                  event.stopPropagation()
                  onApply(direction)
                }}
              >
                {label}
              </button>
            </div>
          )
        })}
        {status && <output className="drag-readout">{status}</output>}
      </div>
    </Html>
  )
}
