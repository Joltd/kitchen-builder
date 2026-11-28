import { Line } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useEffect, useMemo, useState } from 'react'
import type { RefObject } from 'react'
import { MathUtils, PerspectiveCamera, Raycaster, Vector2 } from 'three'
import type { Camera, Mesh, Vector3 } from 'three'
import { boxEdges, edgeEndpoints } from '../domain/project'
import type { Box, EdgeReference } from '../domain/project'
import { toScenePosition } from './sceneCoordinates'

const hitRadius = 8
const edgeColor = '#52e0cc'

function sceneEdge(box: Box, edge: EdgeReference) {
  const [start, end] = edgeEndpoints(box, edge)
  return [toScenePosition(start), toScenePosition(end)] as const
}

interface SceneEdge {
  edge: EdgeReference
  points: readonly [Vector3, Vector3]
}

function closestVisibleEdge(
  edges: readonly SceneEdge[],
  meshes: Mesh[],
  camera: Camera,
  raycaster: Raycaster,
  pointer: Vector2,
  width: number,
  height: number,
) {
  camera.updateMatrixWorld()
  meshes.forEach((mesh) => mesh.updateWorldMatrix(true, false))
  const screenPoint = (point: Vector3) => new Vector2((point.x + 1) * width / 2, (1 - point.y) * height / 2)
  let closest: EdgeReference | undefined
  let bestDistance = hitRadius * hitRadius
  let bestDepth = Infinity

  for (const { edge, points: [start, end] } of edges) {
    const projectedStart = start.clone().project(camera)
    const projectedEnd = end.clone().project(camera)
    if (Math.abs(projectedStart.z) > 1 || Math.abs(projectedEnd.z) > 1) continue
    const first = screenPoint(projectedStart)
    const segment = screenPoint(projectedEnd).sub(first)
    if (segment.lengthSq() < 1e-6) continue
    const fraction = MathUtils.clamp(pointer.clone().sub(first).dot(segment) / segment.lengthSq(), 0, 1)
    const projected = first.addScaledVector(segment, fraction)
    const distance = pointer.distanceToSquared(projected)
    if (distance > bestDistance) continue

    raycaster.setFromCamera(new Vector2(projected.x * 2 / width - 1, 1 - projected.y * 2 / height), camera)
    let position = fraction
    if (camera instanceof PerspectiveCamera) {
      // Convert the screen-space fraction to a position on the world-space segment.
      const startDepth = start.clone().applyMatrix4(camera.matrixWorldInverse).z
      const endDepth = end.clone().applyMatrix4(camera.matrixWorldInverse).z
      position = fraction * startDepth / ((1 - fraction) * endDepth + fraction * startDepth)
    }
    const depth = start.clone().lerp(end, position).sub(raycaster.ray.origin).dot(raycaster.ray.direction)
    if (distance === bestDistance && depth >= bestDepth) continue
    raycaster.far = Math.max(0, depth - 0.00001)
    if (raycaster.intersectObjects(meshes, false).length) continue

    closest = edge
    bestDistance = distance
    bestDepth = depth
  }
  return closest
}

function sameEdge(first?: EdgeReference, second?: EdgeReference) {
  return first === second || !!first && !!second && first.boxId === second.boxId &&
    first.axis === second.axis && first.sides[0] === second.sides[0] && first.sides[1] === second.sides[1]
}

export function EdgeHighlight({ boxes, edge, hover = false }: {
  boxes: readonly Box[]
  edge: EdgeReference
  hover?: boolean
}) {
  const box = boxes.find(({ id }) => id === edge.boxId)
  return box ? (
    <Line points={[...sceneEdge(box, edge)]} color={edgeColor} lineWidth={hover ? 2.5 : 4}
      polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
  ) : null
}

export function BoxEdgePicker({ boxes, boxMeshes, selected, onPick }: {
  boxes: readonly Box[]
  boxMeshes: RefObject<Map<string, Mesh>>
  selected?: EdgeReference
  onPick: (edge: EdgeReference) => void
}) {
  const { camera, gl } = useThree()
  const [hover, setHover] = useState<EdgeReference>()
  const edges = useMemo(() => boxes.filter(({ kind }) => kind === 'box').flatMap((box) => boxEdges.map((local) => {
    const edge = { ...local, boxId: box.id }
    return { edge, points: sceneEdge(box, edge) }
  })), [boxes])

  useEffect(() => {
    const canvas = gl.domElement
    const raycaster = new Raycaster()
    let press: Vector2 | undefined
    const pick = (event: MouseEvent) => {
      const bounds = canvas.getBoundingClientRect()
      const pointer = new Vector2(event.clientX - bounds.left, event.clientY - bounds.top)
      return closestVisibleEdge(edges, [...boxMeshes.current.values()], camera, raycaster, pointer,
        bounds.width, bounds.height)
    }
    function move(event: PointerEvent) {
      const edge = event.buttons ? undefined : pick(event)
      setHover((prior) => sameEdge(prior, edge) ? prior : edge)
    }
    function down(event: PointerEvent) {
      press = event.button === 0 ? new Vector2(event.clientX, event.clientY) : undefined
    }
    function click(event: MouseEvent) {
      if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 3) return
      press = undefined
      const edge = pick(event)
      if (edge) onPick(edge)
    }
    const leave = () => setHover(undefined)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('click', click)
    return () => {
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('click', click)
    }
  }, [boxMeshes, camera, edges, gl, onPick])

  return hover && !sameEdge(hover, selected) ? <EdgeHighlight boxes={boxes} edge={hover} hover /> : null
}
