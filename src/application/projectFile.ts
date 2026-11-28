import { axes, tagNameKey } from '../domain/project'
import type { Axis, Box, Constraint, EdgeReference, FaceReference, Group, Project, ProjectVector, Side, Tag } from '../domain/project'
import { indexProjectTree, subtreeIds } from '../domain/projectTree'
import { buildFaceConstraints } from './parallelFaces'

const format = 'kitchen-builder'
const legacyVersion = 1
const spaceVersion = 2
const tagVersion = 3
const visibilityVersion = 4

export function serializeProject(project: Project) {
  const version = project.objects.some(({ hidden }) => hidden !== undefined) ? visibilityVersion
    : project.tags !== undefined || project.objects.some(({ tagIds }) => tagIds !== undefined) ? tagVersion
    : project.objects.some(({ kind }) => kind === 'spaceBox') ? spaceVersion : legacyVersion
  return JSON.stringify({ format, version, project }, null, 2) + '\n'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isVector(value: unknown): value is ProjectVector {
  return Array.isArray(value) && value.length === 3 && value.every(isFiniteNumber)
}

function isOrientation(value: unknown): value is Box['orientation'] {
  if (value === undefined) return true
  if (!isVector(value)) return false
  const axes = value.map(Math.abs)
  if (new Set(axes).size !== 3 || !axes.every((axis) => axis === 1 || axis === 2 || axis === 3)) return false
  // In cyclic axis order, the signs must have a positive product for a rotation.
  const sign = axes[0] % 3 + 1 === axes[1] ? 1 : -1
  return Math.sign(value[0] * value[1] * value[2]) === sign
}

function isNamedNode(value: unknown): value is Record<string, unknown> & Pick<Box, 'id' | 'name' | 'parentId'> {
  return isRecord(value) && isId(value.id) && typeof value.name === 'string' &&
    (value.parentId === undefined || isId(value.parentId))
}

function isBox(value: unknown, allowSpace: boolean): value is Box {
  return isNamedNode(value) && (value.kind === 'box' ||
    (allowSpace && value.kind === 'spaceBox' && value.parentId === undefined)) && isVector(value.center) &&
    isVector(value.dimensions) && value.dimensions.every((size) => size > 0) && isOrientation(value.orientation) &&
    (value.hidden === undefined || typeof value.hidden === 'boolean')
}

function isGroup(value: unknown): value is Group {
  return isNamedNode(value) && value.kind === 'group'
}

function isTag(value: unknown): value is Tag {
  return isRecord(value) && isId(value.id) && typeof value.name === 'string' && value.name.trim().length > 0
}

function isAxis(value: unknown): value is Axis {
  return axes.some((axis) => axis === value)
}

function isSide(value: unknown): value is Side {
  return value === -1 || value === 1
}

function isFace(value: unknown): value is FaceReference {
  return isRecord(value) && isId(value.boxId) && isAxis(value.axis) && isSide(value.side)
}

function isEdge(value: unknown): value is EdgeReference {
  return isRecord(value) && isId(value.boxId) && isAxis(value.axis) &&
    Array.isArray(value.sides) && value.sides.length === 2 && value.sides.every(isSide)
}

function isConstraint(value: unknown): value is Constraint {
  if (!isRecord(value) || !isId(value.id)) return false
  if (value.kind === 'parallelFaces') {
    return isFace(value.moving) && isFace(value.reference) &&
      isFiniteNumber(value.offset) && value.offset >= 0 && isSide(value.side)
  }
  return value.kind === 'fixedDimension' && isFiniteNumber(value.size) && value.size > 0 &&
    (value.edge === undefined ? isFace(value.face) : value.face === undefined && isEdge(value.edge))
}

type OpenProjectResult = { ok: true; project: Project } | { ok: false; error: string }

export function parseProjectFile(contents: string): OpenProjectResult {
  let file: unknown
  try {
    file = JSON.parse(contents.replace(/^\uFEFF/, ''))
  } catch {
    return { ok: false, error: 'The file does not contain valid JSON.' }
  }
  if (!isRecord(file) || file.format !== format) return { ok: false, error: 'Choose a Kitchen Builder project file.' }
  const { version } = file
  if (version !== legacyVersion && version !== spaceVersion && version !== tagVersion && version !== visibilityVersion) {
    return { ok: false, error: 'This project file version is unsupported.' }
  }

  const data = file.project
  if (!isRecord(data) || typeof data.name !== 'string' || !Array.isArray(data.objects) ||
    !data.objects.every((box): box is Box => isBox(box, version >= spaceVersion))) {
    return { ok: false, error: 'The project contains invalid box data.' }
  }
  const { name, objects, groups, constraints, tags } = data
  if (version < visibilityVersion && objects.some(({ hidden }) => hidden !== undefined)) {
    return { ok: false, error: 'Visibility requires project file version 4.' }
  }
  if (groups !== undefined && (!Array.isArray(groups) || !groups.every(isGroup))) {
    return { ok: false, error: 'The project contains invalid group data.' }
  }
  if (constraints !== undefined && (!Array.isArray(constraints) || !constraints.every(isConstraint))) {
    return { ok: false, error: 'The project contains invalid constraint data.' }
  }

  if (tags !== undefined && (!Array.isArray(tags) || !tags.every(isTag))) {
    return { ok: false, error: 'The project contains invalid tag data.' }
  }
  if (version < tagVersion && (tags !== undefined || objects.some(({ tagIds }) => tagIds !== undefined))) {
    return { ok: false, error: 'Tags require project file version 3.' }
  }
  const tagIds = new Set(tags?.map(({ id }) => id))
  const tagNames = new Set(tags?.map(({ name }) => tagNameKey(name)))
  if (tagIds.size !== tagNames.size || tagIds.size !== (tags?.length ?? 0)) {
    return { ok: false, error: 'The project contains duplicate tag IDs or names.' }
  }
  if (objects.some((box) => box.tagIds !== undefined && (!Array.isArray(box.tagIds) ||
    !box.tagIds.every((id) => tagIds.has(id)) || new Set(box.tagIds).size !== box.tagIds.length))) {
    return { ok: false, error: 'The project contains invalid references to tags.' }
  }

  const project: Project = { name, objects, ...(groups && { groups }), ...(constraints && { constraints }), ...(tags && { tags }) }
  const tree = indexProjectTree(project)
  const roots = tree.children.get(undefined)?.map(({ id }) => id) ?? []
  if (subtreeIds(tree, roots).size !== objects.length + (groups?.length ?? 0) ||
    [...tree.children.keys()].some((id) => id !== undefined && tree.byId.get(id)?.kind !== 'group')) {
    return { ok: false, error: 'The project contains an invalid group hierarchy or duplicate IDs.' }
  }

  const constraintIds = new Set<string>()
  const lockedAxes = new Map<string, Set<Axis>>()
  for (const constraint of project.constraints ?? []) {
    if (constraintIds.has(constraint.id)) return { ok: false, error: 'The project contains duplicate constraint IDs.' }
    constraintIds.add(constraint.id)
    if (constraint.kind !== 'fixedDimension') continue
    const { boxId, axis } = constraint.edge ?? constraint.face
    const box = tree.byId.get(boxId)
    const locked = lockedAxes.get(boxId) ?? new Set<Axis>()
    if (!box || box.kind === 'group' || locked.has(axis) || box.dimensions[axis] !== constraint.size) {
      return { ok: false, error: 'The project contains an invalid Fixed Dimension constraint.' }
    }
    locked.add(axis)
    lockedAxes.set(boxId, locked)
  }
  const links = buildFaceConstraints(project)
  return 'error' in links ? { ok: false, error: links.error } : { ok: true, project }
}
