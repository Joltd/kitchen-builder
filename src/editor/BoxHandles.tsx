import { Html } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent, RefObject } from 'react'
import { PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three'
import type { Camera } from 'three'
import type { ProjectCommand } from '../application/projectCommands'
import { axes, axisVector, localAxis } from '../domain/project'
import type { Axis, Box, BoxFace, selectionFrame } from '../domain/project'
import { placeHandle, viewportPoint } from './handleOverlay'
import { millimetersPerMeter, toSceneDirection, toScenePosition } from './sceneCoordinates'

export type EditMode = 'Move' | 'Resize'

export const axisColors = ['#e47976', '#75c5a5', '#77aef6']
const axisNames = ['X', 'Y', 'Z']
const dimensionNames = ['Width', 'Depth', 'Height']

type Handle =
  | { kind: 'axis'; label: string; axis: Axis }
  | { kind: 'face'; label: string; face: BoxFace }

const moveHandles: readonly Handle[] = axes.map((axis) => ({ kind: 'axis', label: axisNames[axis], axis }))
const resizeHandles: readonly Handle[] = axes.flatMap((axis) =>
  ([-1, 1] as const).map((side) => ({
    kind: 'face' as const,
    label: `${axisNames[axis]}${side === -1 ? '−' : '+'}`,
    face: { axis, side },
  })),
)

function projectAxis(axis: Axis): Vector3 {
  return toSceneDirection(axisVector(axis))
}

function handleDirection(axis: Axis, cameraDirection: Vector3): Vector3 {
  const direction = projectAxis(axis)
  return cameraDirection.dot(direction) > 0.001 ? direction.negate() : direction
}

type HandleGeometry = Pick<Box, 'center' | 'dimensions' | 'orientation'>
type HandleTarget =
  | { box: Box; lockedAxes: readonly Axis[] }
  | { frame: NonNullable<ReturnType<typeof selectionFrame>>; ids: readonly string[] }

function handleGeometry(handle: Handle, box: HandleGeometry, camera: Camera, height: number) {
  const center = toScenePosition(box.center)
  const perspective = camera instanceof PerspectiveCamera
  const cameraDirection = camera.getWorldDirection(new Vector3())
  const view = perspective
    ? camera.position.clone().sub(center).normalize()
    : cameraDirection.clone().negate()
  const depth = perspective ? -center.clone().applyMatrix4(camera.matrixWorldInverse).z : 1
  const radius = 164 * depth / (height * camera.projectionMatrix.elements[5])

  const direction = handle.kind === 'axis'
    ? handleDirection(handle.axis, cameraDirection)
    : toSceneDirection(localAxis(box, handle.face.axis)).multiplyScalar(handle.face.side)
  const normal = view.clone().addScaledVector(direction, -view.dot(direction))
  if (normal.lengthSq() < 0.12) return null
  normal.normalize()

  if (handle.kind === 'axis') {
    return { anchor: center.clone().addScaledVector(direction, radius), origin: center, normal, direction }
  }

  // Place each resize handle at the midpoint of an edge on the most visible adjacent face.
  const { axis } = handle.face
  const adjacent = axes.filter((other) => other !== axis).map((other) => {
    const axis = toSceneDirection(localAxis(box, other))
    return { axis, facing: view.dot(axis), halfSize: box.dimensions[other] / (2 * millimetersPerMeter) }
  })
  const [first, second] = adjacent
  const edge = Math.abs(first.facing) >= Math.abs(second.facing) ? first : second
  const origin = center.addScaledVector(edge.axis, Math.sign(edge.facing) * edge.halfSize)
  const anchor = origin.clone().addScaledVector(direction, box.dimensions[axis] / (2 * millimetersPerMeter))
  return { anchor, origin, normal, direction }
}

interface Gesture {
  handle: Handle
  boxId?: string
  copying: boolean
  originalSize?: number
  pointerId: number
  plane: Plane
  start: Vector3
  direction: Vector3
  offset: number
}

interface HandlesProps {
  target: HandleTarget
  mode: EditMode
  portal: RefObject<HTMLDivElement>
  setDragging: (dragging: boolean) => void
  onPreview: (command: ProjectCommand | null, copying?: boolean) => void
  onCommitPreview: () => void
  onClearBlockers: () => void
}

export function BoxHandles({ target, mode, portal, setDragging, onPreview, onCommitPreview, onClearBlockers }: HandlesProps) {
  const { camera, gl, size, invalidate } = useThree()
  const [raycaster] = useState(() => new Raycaster())
  const [active, setActive] = useState<{ handle: Handle; copying: boolean } | null>(null)
  const [forcing, setForcing] = useState(false)
  const gesture = useRef<Gesture | null>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const box = 'box' in target ? target.box : undefined
  const geometry: HandleGeometry = 'frame' in target ? target.frame : target.box
  const handles = mode === 'Move' ? moveHandles : resizeHandles

  useFrame(() => {
    camera.updateMatrixWorld()
    for (const handle of handles) {
      const button = buttons.current.get(handle.label)
      if (!button) continue
      const handlePose = handleGeometry(handle, geometry, camera, size.height)
      const point = handlePose?.anchor.project(camera)
      const visible = point && Math.abs(point.z) < 1 && Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1
      button.parentElement!.style.visibility = visible || active?.handle === handle ? 'visible' : 'hidden'
      if (handlePose && point && visible) {
        placeHandle(button, viewportPoint(point, size.width, size.height),
          viewportPoint(handlePose.origin.project(camera), size.width, size.height))
      }
    }
  })

  const cancel = useCallback(() => {
    if (!gesture.current) return
    gesture.current = null
    setActive(null)
    setDragging(false)
    onPreview(null)
  }, [onPreview, setDragging])

  useEffect(() => {
    function updateShift(event: KeyboardEvent) {
      if (event.key !== 'Shift' || !gesture.current || gesture.current.handle.kind === 'face') return
      setForcing(event.shiftKey)
      if (event.shiftKey && !event.repeat) onClearBlockers()
    }

    function cancelGesture() {
      const drag = gesture.current
      if (!drag) return
      const { handle, pointerId } = drag
      cancel()
      const button = buttons.current.get(handle.label)
      if (button?.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId)
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') cancelGesture()
      updateShift(event)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', updateShift)
    window.addEventListener('blur', cancelGesture)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', updateShift)
      window.removeEventListener('blur', cancelGesture)
      cancel()
    }
  }, [cancel, onClearBlockers])

  function hit(plane: Plane, event: PointerEvent<HTMLButtonElement>) {
    const bounds = gl.domElement.getBoundingClientRect()
    const pointer = new Vector2(
      (event.clientX - bounds.left) / bounds.width * 2 - 1,
      1 - (event.clientY - bounds.top) / bounds.height * 2,
    )
    raycaster.setFromCamera(pointer, camera)
    if (Math.abs(raycaster.ray.direction.dot(plane.normal)) < 0.05) return null
    return raycaster.ray.intersectPlane(plane, new Vector3())
  }

  function start(handle: Handle, event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return
    event.stopPropagation()
    if (gesture.current) return
    const handlePose = handleGeometry(handle, geometry, camera, size.height)
    if (!handlePose) return
    const plane = new Plane().setFromNormalAndCoplanarPoint(handlePose.normal, handlePose.anchor)
    const point = hit(plane, event)
    if (!point) return

    event.currentTarget.setPointerCapture(event.pointerId)
    const copying = !!box && handle.kind === 'axis' && (event.ctrlKey || event.metaKey)
    gesture.current = {
      handle, boxId: box?.id, copying, pointerId: event.pointerId, plane, start: point, direction: handlePose.direction, offset: 0,
    }
    setForcing(event.shiftKey)
    onClearBlockers()
    setActive({ handle, copying })
    setDragging(true)
  }

  function previewAt(drag: Gesture, event: PointerEvent<HTMLButtonElement>) {
    if (drag.handle.kind !== 'face') setForcing(event.shiftKey)
    const point = hit(drag.plane, event)
    if (!point) return
    const { handle, direction } = drag
    const change = point.sub(drag.start).dot(direction) * millimetersPerMeter

    if (handle.kind === 'face') {
      // The inspector can commit an input on blur after the handle receives pointer down.
      const original = drag.originalSize ??= geometry.dimensions[handle.face.axis]
      const size = Math.max(Math.min(original, 1), original + Math.round(change))
      onPreview(size === original ? null : 'box' in target
        ? { type: 'resizeObject', id: target.box.id, face: handle.face, size }
        : { type: 'resizeGroup', ids: target.ids, face: handle.face, size })
      return
    }

    const offset = Math.round(change * direction.dot(projectAxis(handle.axis)))
    const step = offset - drag.offset
    drag.offset = offset
    if (step === 0) return
    const delta = axisVector(handle.axis, step)
    if (drag.boxId) {
      onPreview({ type: 'moveObject', id: drag.boxId, delta, force: event.shiftKey }, drag.copying)
    } else if ('ids' in target) {
      onPreview({ type: 'moveGroup', ids: target.ids, delta, force: event.shiftKey })
    }
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const drag = gesture.current
    if (drag?.pointerId !== event.pointerId) return
    event.stopPropagation()
    previewAt(drag, event)
  }

  function finish(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const drag = gesture.current
    if (drag?.pointerId !== event.pointerId) return
    event.stopPropagation()
    if (!commit) {
      cancel()
      return
    }

    previewAt(drag, event)
    gesture.current = null
    setActive(null)
    setDragging(false)
    onCommitPreview()
  }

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
      {handles.map((handle) => {
        const label = handle.kind === 'face'
          ? `Resize ${box ? 'local' : 'selection'} ${handle.label}`
          : `Move along ${handle.label}`
        const title = box && handle.kind === 'axis' ? `${label} · Ctrl or Cmd-drag to copy` : label
        const color = axisColors[handle.kind === 'axis' ? handle.axis : handle.face.axis]
        return (
          <div className="handle-marker" key={handle.label} style={{ color }}>
            <button
              ref={(button) => {
                if (button) {
                  buttons.current.set(handle.label, button)
                  invalidate()
                } else {
                  buttons.current.delete(handle.label)
                }
              }}
              type="button"
              className={`edit-handle edit-handle-${handle.kind}`}
              aria-label={label}
              disabled={'lockedAxes' in target && handle.kind === 'face' && target.lockedAxes.includes(handle.face.axis)}
              title={title}
              data-active={active?.handle === handle}
              onPointerDown={(event) => start(handle, event)}
              onPointerMove={move}
              onPointerUp={(event) => finish(event, true)}
              onPointerCancel={(event) => finish(event, false)}
              onLostPointerCapture={(event) => finish(event, false)}
              onClick={(event) => event.stopPropagation()}
            >
              {handle.label}
            </button>
          </div>
        )
      })}
      {active?.handle.kind === 'face' && (
        <output className="drag-readout">
          {dimensionNames[active.handle.face.axis]} {Number(geometry.dimensions[active.handle.face.axis].toFixed(3))} mm
        </output>
      )}
      {active?.handle.kind === 'axis' && (active.copying || forcing) && (
        <output className={`drag-readout${forcing ? ' forced-move' : ''}`}>
          {active.copying ? (forcing ? 'Copying · Forced movement' : 'Copying') : 'Forced movement · Shift'}
        </output>
      )}
    </Html>
  )
}
