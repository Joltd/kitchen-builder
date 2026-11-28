export type ProjectVector = readonly [x: number, y: number, z: number]
export type Axis = 0 | 1 | 2
export type Side = -1 | 1
type SignedAxis = -3 | -2 | -1 | 1 | 2 | 3
type Orientation = readonly [SignedAxis, SignedAxis, SignedAxis]

export const axes = [0, 1, 2] as const

const identity: Orientation = [1, 2, 3]
const quarterTurns: readonly Orientation[] = [
  [1, 3, -2],
  [-3, 2, 1],
  [2, -1, 3],
]

export interface Box {
  readonly id: string
  readonly kind: 'box' | 'spaceBox'
  readonly name: string
  readonly parentId?: string
  readonly tagIds?: readonly string[]
  readonly hidden?: boolean
  readonly center: ProjectVector
  readonly dimensions: ProjectVector
  // Each entry maps a positive local axis to a signed project axis (±1, ±2, ±3).
  readonly orientation?: Orientation
}

export interface BoxFace {
  readonly axis: Axis
  readonly side: Side
}

export interface FaceReference extends BoxFace {
  readonly boxId: string
}

export interface BoxEdge {
  readonly axis: Axis
  // Signs on the two other local axes, in X/Y/Z order.
  readonly sides: readonly [Side, Side]
}

export interface EdgeReference extends BoxEdge {
  readonly boxId: string
}

const sides = [-1, 1] as const
export const boxEdges: readonly BoxEdge[] = axes.flatMap((axis) => sides.flatMap((first) =>
  sides.map((second) => ({ axis, sides: [first, second] as const }))))

export interface ParallelFaces {
  readonly id: string
  readonly kind: 'parallelFaces'
  readonly moving: FaceReference
  readonly reference: FaceReference
  readonly offset: number
  readonly side: Side
}

export type FixedDimension = {
  readonly id: string
  readonly kind: 'fixedDimension'
  readonly size: number
} & (
  | { readonly edge: EdgeReference; readonly face?: never }
  | { readonly face: FaceReference; readonly edge?: never }
)

export type Constraint = ParallelFaces | FixedDimension

export function fixedDimension(project: Project, boxId: string, axis: Axis) {
  return project.constraints?.find((constraint): constraint is FixedDimension => {
    if (constraint.kind !== 'fixedDimension') return false
    const dimension = constraint.edge ?? constraint.face
    return dimension.boxId === boxId && dimension.axis === axis
  })
}

export function constraintIncludes(constraint: Constraint, boxId: string) {
  return constraint.kind === 'fixedDimension' ? (constraint.edge ?? constraint.face).boxId === boxId
    : constraint.moving.boxId === boxId || constraint.reference.boxId === boxId
}

export function axisVector(axis: Axis, length = 1): ProjectVector {
  return [axis === 0 ? length : 0, axis === 1 ? length : 0, axis === 2 ? length : 0]
}

export function localAxis(box: Pick<Box, 'orientation'>, axis: Axis): ProjectVector {
  const direction = (box.orientation ?? identity)[axis]
  return axisVector((Math.abs(direction) - 1) as Axis, Math.sign(direction))
}

export function facePlane(box: Box, face: BoxFace) {
  const normal = localAxis(box, face.axis)
  const axis = axes.find((axis) => normal[axis] !== 0)!
  const direction = normal[axis] * face.side
  const fromCenter = direction * box.dimensions[face.axis] / 2
  return { axis, direction, fromCenter, coordinate: box.center[axis] + fromCenter }
}

export function withAxis(vector: ProjectVector, axis: Axis, value: number): ProjectVector {
  const result: [number, number, number] = [...vector]
  result[axis] = value
  return result
}

export function edgeEndpoints(box: Box, edge: BoxEdge): readonly [ProjectVector, ProjectVector] {
  const [first, second] = axes.filter((axis) => axis !== edge.axis)
  let center = box.center
  for (const [axis, side] of [[first, edge.sides[0]], [second, edge.sides[1]]] as const) {
    const plane = facePlane(box, { axis, side })
    center = withAxis(center, plane.axis, plane.coordinate)
  }
  const end = (side: Side) => {
    const plane = facePlane(box, { axis: edge.axis, side })
    return withAxis(center, plane.axis, plane.coordinate)
  }
  return [end(-1), end(1)]
}

export function projectDimensions(box: Box): ProjectVector {
  const dimensions: [number, number, number] = [0, 0, 0]
  for (const axis of axes) {
    dimensions[facePlane(box, { axis, side: 1 }).axis] = box.dimensions[axis]
  }
  return dimensions
}

export function boxBounds(box: Box) {
  const dimensions = projectDimensions(box)
  return {
    min: axes.map((axis) => box.center[axis] - dimensions[axis] / 2) as unknown as ProjectVector,
    max: axes.map((axis) => box.center[axis] + dimensions[axis] / 2) as unknown as ProjectVector,
  }
}

export function selectionFrame(boxes: readonly Box[]) {
  if (!boxes.length) return undefined
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const box of boxes) {
    const bounds = boxBounds(box)
    for (const axis of axes) {
      min[axis] = Math.min(min[axis], bounds.min[axis])
      max[axis] = Math.max(max[axis], bounds.max[axis])
    }
  }
  const center: ProjectVector = axes.map((axis) => min[axis] / 2 + max[axis] / 2) as unknown as ProjectVector
  const dimensions: ProjectVector = [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
  return { min, max, center, dimensions }
}

export function rotateBox(box: Box, axis: Axis, side: Side = 1, pivot = box.center): Box {
  const turn = quarterTurns[axis]
  const rotateDirection = (direction: SignedAxis) => {
    const source = Math.abs(direction) - 1
    return (turn[source] * Math.sign(direction) * (source === axis ? 1 : side)) as SignedAxis
  }
  const [x, y, z] = box.orientation ?? identity
  const first = (axis + 1) % 3 as Axis
  const second = (axis + 2) % 3 as Axis
  const center = withAxis(
    withAxis(box.center, first, pivot[first] - side * (box.center[second] - pivot[second])),
    second, pivot[second] + side * (box.center[first] - pivot[first]),
  )
  return { ...box, center, orientation: [rotateDirection(x), rotateDirection(y), rotateDirection(z)] }
}

export function resizeBoxFromFace(box: Box, face: BoxFace, size: number): Box {
  const direction = localAxis(box, face.axis)
  const shift = (size - box.dimensions[face.axis]) / 2 * face.side
  return {
    ...box,
    dimensions: withAxis(box.dimensions, face.axis, size),
    center: [
      box.center[0] + direction[0] * shift,
      box.center[1] + direction[1] * shift,
      box.center[2] + direction[2] * shift,
    ],
  }
}

export interface Project {
  readonly name: string
  readonly objects: readonly Box[]
  readonly groups?: readonly Group[]
  readonly constraints?: readonly Constraint[]
  readonly tags?: readonly Tag[]
}

export interface Tag {
  readonly id: string
  readonly name: string
}

export function tagNameKey(name: string) {
  return name.trim().toLowerCase()
}

export interface Group {
  readonly id: string
  readonly kind: 'group'
  readonly name: string
  readonly parentId?: string
}

export type ProjectNode = Box | Group

export function hasMixedBoxKinds(boxes: readonly Box[]) {
  return boxes.some(({ kind }) => kind !== boxes[0].kind)
}
