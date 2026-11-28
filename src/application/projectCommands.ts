import { axes, axisVector, boxBounds, fixedDimension, hasMixedBoxKinds, resizeBoxFromFace, rotateBox, selectionFrame, withAxis } from '../domain/project'
import type { Axis, Box, BoxFace, Constraint, EdgeReference, Group, ParallelFaces, Project, ProjectVector, Side } from '../domain/project'
import { indexProjectTree, subtreeIds } from '../domain/projectTree'
import { difference, firstGroupContact, resolveGroupMove, translated } from './moveCollisions'
import type { CollisionQueries } from './moveCollisions'
import { findPlaneTarget } from './planeTarget'
import type { PlaneCommand } from './planeTarget'
import { buildFaceConstraints, checkParallelFacePlacement, movementGroups, placeParallelFaces, reconcileEditedBox, resizeLinkedFaces, spaceAnchoredAxes } from './parallelFaces'
import { resizeGroup } from './groupResize'
import { groupNodes, pruneEmptyGroups, renameNode, resolveGroupSelection } from './projectGroups'
import { editTags, importTags, tagsForBoxes } from './projectTags'
import type { TagCommand } from './projectTags'
import { firstResizeContact, interpolateResize } from './resizeCollisions'
import { findSpacePlacement, firstSpaceExit, newlyOutsideSpace, spaceLimitNotice } from './spacePlacement'

export type ProjectCommand =
  | { type: 'addBox'; id: string; name: string }
  | { type: 'addSpaceBox'; id: string; name: string }
  | { type: 'renameNode'; id: string; name: string }
  | { type: 'setVisibility'; ids: readonly string[]; visible: boolean }
  | TagCommand
  | { type: 'groupNodes'; id: string; name: string; ids: readonly string[] }
  | { type: 'removeObject'; id: string }
  | { type: 'removeObjects'; ids: readonly string[] }
  | { type: 'pasteBoxes'; clipboard: ProjectClipboard; boxIds: readonly string[]; constraintIds: readonly string[]; groupIds?: readonly string[] }
  | { type: 'duplicateBox'; sourceId: string; id: string; constraintIds: readonly string[]; delta: ProjectVector; force?: boolean }
  | ({ type: 'moveObject'; id: string; force?: boolean } &
    ({ center: ProjectVector } | { delta: ProjectVector }))
  | { type: 'moveGroup'; ids: readonly string[]; delta: ProjectVector; force?: boolean }
  | PlaneCommand
  | { type: 'resizeObject'; id: string; dimensions: ProjectVector }
  | { type: 'resizeObject'; id: string; face: BoxFace; size: number }
  | { type: 'resizeGroup'; ids: readonly string[]; face: BoxFace; size: number }
  | { type: 'rotateObject'; id: string; axis: Axis; side?: Side }
  | { type: 'rotateGroup'; ids: readonly string[]; axis: Axis; side: Side }
  | { type: 'addConstraint'; constraint: ParallelFaces }
  | { type: 'addFixedDimension'; id: string; edge: EdgeReference }
  | { type: 'editConstraint'; id: string; offset: number; side: Side }
  | { type: 'removeConstraint'; id: string }

type CommandResult =
  | { ok: true; project: Project; blockerIds?: readonly string[]; notice?: string }
  | { ok: false; error: string; blockerIds?: readonly string[] }

export interface ProjectClipboard {
  readonly objects: readonly Box[]
  readonly constraints: readonly Constraint[]
  readonly groups?: readonly Group[]
  readonly tags?: Project['tags']
}

const boxPlacementGap = 80

function rightmostX(boxes: readonly Box[]) {
  return boxes.reduce((right, box) => Math.max(right, boxBounds(box).max[0]), -Infinity)
}

function hasAllBoxes(constraint: Constraint, hasBox: (id: string) => boolean) {
  return constraint.kind === 'parallelFaces'
    ? hasBox(constraint.moving.boxId) && hasBox(constraint.reference.boxId)
    : hasBox((constraint.edge ?? constraint.face).boxId)
}

export function copyBoxes(project: Project, ids: readonly string[]): ProjectClipboard | null {
  const selected = subtreeIds(indexProjectTree(project), ids)
  const detachFromOutside = <Node extends Box | Group>(node: Node) =>
    node.parentId !== undefined && !selected.has(node.parentId) ? { ...node, parentId: undefined } : node
  const objects = project.objects.filter(({ id }) => selected.has(id)).map(detachFromOutside)
  if (!objects.length) return null
  const groups = project.groups?.filter(({ id }) => selected.has(id)).map(detachFromOutside)
  const constraints = (project.constraints ?? []).filter((link) => hasAllBoxes(link, (id) => selected.has(id)))
  const tags = tagsForBoxes(project, objects)
  return { objects, constraints, ...(groups?.length && { groups }), ...(tags?.length && { tags }) }
}

function idsAreAvailable(ids: readonly string[], originals: readonly { id: string }[], existing: readonly { id: string }[]) {
  if (ids.length !== originals.length) return false
  const unique = new Set(ids)
  return unique.size === ids.length && originals.every(({ id }) => !unique.has(id)) && existing.every(({ id }) => !unique.has(id))
}

function appendCopies(
  project: Project, clipboard: ProjectClipboard, boxIds: readonly string[], constraintIds: readonly string[],
  delta: ProjectVector = [0, 0, 0], groupIds: readonly string[] = [],
): CommandResult {
  const { objects, constraints, groups = [] } = clipboard
  const existingGroups = project.groups ?? []
  const existingLinks = project.constraints ?? []
  if (boxIds.length !== objects.length || groupIds.length !== groups.length ||
    !idsAreAvailable([...boxIds, ...groupIds], [...objects, ...groups], [...project.objects, ...existingGroups]) ||
    !idsAreAvailable(constraintIds, constraints, existingLinks)) {
    return { ok: false, error: 'Copying requires a new ID for each box, group and constraint.' }
  }

  const tree = indexProjectTree(clipboard)
  const roots = tree.children.get(undefined)?.map(({ id }) => id) ?? []
  if (objects.some(({ kind, parentId }) => kind === 'spaceBox' && parentId !== undefined) ||
    subtreeIds(tree, roots).size !== objects.length + groups.length ||
    [...tree.children.keys()].some((id) => id !== undefined && tree.byId.get(id)?.kind !== 'group')) {
    return { ok: false, error: 'The clipboard contains an invalid group hierarchy.' }
  }
  const remappedGroups = new Map(groups.map(({ id }, index) => [id, groupIds[index]]))
  const remapParent = <Node extends Box | Group>(node: Node, id: string): Node =>
    node.parentId === undefined ? { ...node, id } : { ...node, id, parentId: remappedGroups.get(node.parentId)! }
  const remappedIds = new Map(objects.map(({ id }, index) => [id, boxIds[index]]))
  if (!constraints.every((link) => hasAllBoxes(link, (id) => remappedIds.has(id)))) {
    return { ok: false, error: 'The clipboard contains a constraint with a missing box.' }
  }
  const imported = importTags(project.tags, clipboard.tags ?? [], objects)
  if (!imported) return { ok: false, error: 'The clipboard contains a reference to a missing tag.' }

  const copies = objects.map((box, index) => ({
    ...remapParent(box, boxIds[index]),
    center: translated(box.center, delta),
    ...(box.tagIds && { tagIds: [...new Set(box.tagIds.map((id) => imported.remapped.get(id)!))] }),
  }))
  if (copies.some(({ center }) => !center.every(Number.isFinite))) {
    return { ok: false, error: 'Pasting exceeds the supported coordinate range.' }
  }

  const remap = <Reference extends { boxId: string }>(reference: Reference): Reference =>
    ({ ...reference, boxId: remappedIds.get(reference.boxId)! })
  const links = constraints.map((link, index): Constraint => {
    const id = constraintIds[index]
    if (link.kind === 'parallelFaces') {
      return { ...link, id, moving: remap(link.moving), reference: remap(link.reference) }
    }
    return link.edge ? { ...link, id, edge: remap(link.edge) } : { ...link, id, face: remap(link.face) }
  })
  const next = { ...project, objects: [...project.objects, ...copies], ...(imported.tags && { tags: imported.tags }) }
  if (groups.length) next.groups = [...existingGroups, ...groups.map((group, index) => remapParent(group, groupIds[index]))]
  return { ok: true, project: links.length ? { ...next, constraints: [...existingLinks, ...links] } : next }
}

function duplicateBox(
  project: Project,
  { sourceId, id, constraintIds, delta, force }: Extract<ProjectCommand, { type: 'duplicateBox' }>,
  collisions: CollisionQueries,
): CommandResult {
  const clipboard = copyBoxes(project, [sourceId])
  if (!clipboard) return { ok: false, error: 'This object no longer exists.' }
  const inserted = appendCopies(project, clipboard, [id], constraintIds)
  if (!inserted.ok) return inserted
  const moved = applyProjectCommand(inserted.project, { type: 'moveObject', id, delta, force }, collisions)
  if (!moved.ok) return moved
  const source = clipboard.objects[0]
  const copy = moved.project.objects.at(-1)!
  return copy.center.every((value, axis) => value === source.center[axis]) ? { ...moved, project } : moved
}

function addBox(project: Project, command: Extract<ProjectCommand, { type: 'addBox' | 'addSpaceBox' }>): CommandResult {
  if (indexProjectTree(project).byId.has(command.id)) {
    return { ok: false, error: 'An object or group already has this ID.' }
  }

  const { id, name } = command
  const furniture = project.objects.filter(({ kind }) => kind === 'box')
  let box: Box
  if (command.type === 'addSpaceBox') {
    const last = project.objects.filter(({ kind }) => kind === 'spaceBox').at(-1)
    const frame = last ? undefined : selectionFrame(furniture)
    const min = axes.map((axis) => Math.min(0, (frame?.min[axis] ?? 0) - (frame ? boxPlacementGap : 0)))
    const defaults = [3000, 2500, 2400] as const
    const dimensions = axes.map((axis) => Math.max(defaults[axis], (frame?.max[axis] ?? 0) + boxPlacementGap - min[axis])) as unknown as ProjectVector
    const center: ProjectVector = last
      ? withAxis(last.center, 0, boxBounds(last).max[0] + dimensions[0] / 4)
      : [min[0] + dimensions[0] / 2, min[1] + dimensions[1] / 2, min[2] + dimensions[2] / 2]
    box = { kind: 'spaceBox', id, name, center, dimensions }
  } else {
    const dimensions: ProjectVector = [600, 560, 720]
    const rightEdge = Math.max(0, rightmostX(furniture))
    box = { kind: 'box', id, name, center: [0, dimensions[1] / 2, dimensions[2] / 2], dimensions }
    const delta = findSpacePlacement([box], project.objects, [rightEdge + boxPlacementGap + dimensions[0] / 2, 0, 0])
    if (!delta) return { ok: false, error: 'There is no room for this box inside Space.' }
    box = { ...box, center: translated(box.center, delta) }
  }
  const bounds = boxBounds(box)
  if (![...bounds.min, ...bounds.max].every(Number.isFinite)) {
    return { ok: false, error: 'The new box exceeds the supported coordinate range.' }
  }
  return { ok: true, project: { ...project, objects: [...project.objects, box] } }
}

function applyExactPlacement(
  before: readonly Box[],
  geometry: readonly Box[],
  project: Project,
  collisions: CollisionQueries,
  editingSpace: boolean,
): CommandResult {
  const deltas = project.objects.map((box, index) => difference(box.center, geometry[index].center))
  if (project.objects.some((box) => !box.center.every(Number.isFinite)) ||
    deltas.some((delta) => !delta.every(Number.isFinite))) {
    return { ok: false, error: 'The linked movement exceeds the supported coordinate range.' }
  }
  if (!editingSpace && (newlyOutsideSpace(before, project.objects) || firstSpaceExit(geometry, project.objects) < 1)) {
    return { ok: false, error: spaceLimitNotice }
  }
  const hit = firstGroupContact(geometry, deltas, collisions)
  let blockedBy = hit === null ? undefined : geometry[hit.obstacle]
  // A geometry edit can change the overlap at the sweep's starting pose. Compare its
  // ending overlap with the original project for pairs involved in inferred movement.
  for (let edited = 0; !blockedBy && edited < geometry.length; edited += 1) {
    if (before[edited] === geometry[edited] || geometry[edited].kind === 'spaceBox') continue
    for (let moving = 0; moving < geometry.length; moving += 1) {
      if (moving === edited || geometry[moving].kind === 'spaceBox' || deltas[moving].every((amount) => amount === 0)) continue
      const depth = collisions.penetrationDepth(project.objects[edited], project.objects[moving])
      if (depth > collisions.penetrationDepth(before[edited], before[moving]) + 1e-8) {
        blockedBy = geometry[edited]
        break
      }
    }
  }
  if (blockedBy) {
    return { ok: false, error: `Collision with ${blockedBy.name} blocks the linked movement.`, blockerIds: [blockedBy.id] }
  }
  return { ok: true, project }
}

function placeConstraint(
  project: Project,
  constraint: ParallelFaces,
  previous: readonly Constraint[],
): CommandResult {
  const constraints = previous.some(({ id }) => id === constraint.id)
    ? previous.map((link) => link.id === constraint.id ? constraint : link)
    : [...previous, constraint]
  const proposed = { ...project, constraints }
  const resolved = placeParallelFaces(proposed, constraint)
  if ('error' in resolved) return { ok: false, error: resolved.error }
  const { objects } = resolved
  const hit = firstResizeContact(project.objects, objects)
  const editingSpace = objects.some((box, index) => box.kind === 'spaceBox' && box !== project.objects[index])
  if (!editingSpace && firstSpaceExit(project.objects, objects) < hit.time) {
    return { ok: false, error: spaceLimitNotice }
  }
  if (hit.time < 1) {
    const blocker = project.objects.find(({ id }) => id === hit.blockerIds[0])!
    return { ok: false, error: `Collision with ${blocker.name} blocks the linked geometry.`, blockerIds: hit.blockerIds }
  }
  return { ok: true, project: { ...proposed, objects } }
}

function moveBoxes(
  project: Project,
  ids: readonly string[],
  delta: ProjectVector,
  collisions: CollisionQueries,
  force = false,
  target?: Pick<Box, 'id' | 'center'>,
): CommandResult {
  if (!delta.every(Number.isFinite) || (target && !target.center.every(Number.isFinite))) {
    return { ok: false, error: 'Enter a finite position in millimeters within the supported coordinate range.' }
  }
  const graph = buildFaceConstraints(project)
  if ('error' in graph) return { ok: false, error: graph.error }
  const groups = movementGroups(ids, graph.byAxis)
  const editingSpace = project.objects.some(({ id, kind }) => kind === 'spaceBox' && ids.includes(id))
  const anchored = spaceAnchoredAxes(ids, groups, graph.byAxis, project.objects).filter((axis) => delta[axis] !== 0)
  const targetId = target?.id
  const source = targetId && project.objects.find(({ id }) => id === targetId)
  for (const axis of anchored) {
    delta = withAxis(delta, axis, 0)
    if (target && source) target = { ...target, center: withAxis(target.center, axis, source.center[axis]) }
  }
  const result = resolveGroupMove(project.objects, groups, { delta, target }, collisions, force, editingSpace)
  if (!result) return { ok: false, error: 'The linked movement exceeds the supported coordinate range.' }
  const next = result.objects === project.objects ? project : { ...project, objects: result.objects }
  return { ok: true, project: next, blockerIds: result.blockerIds, notice: result.spaceBlocked ? spaceLimitNotice
    : anchored.length ? 'Parallel Faces holds this axis at a Space face.' : undefined }
}

function rotateGroup(
  project: Project, ids: readonly string[], axis: Axis, side: Side, collisions: CollisionQueries,
): CommandResult {
  const selected = new Set(ids)
  const frame = selectionFrame(project.objects.filter(({ id }) => selected.has(id)))!
  const objects = project.objects.map((box) => selected.has(box.id) ? rotateBox(box, axis, side, frame.center) : box)
  if (objects.some(({ center }) => !center.every(Number.isFinite))) {
    return { ok: false, error: 'This rotation exceeds the supported coordinate range.' }
  }
  const next = { ...project, objects }
  if (!objects.some(({ id, kind }) => selected.has(id) && kind === 'spaceBox') &&
    newlyOutsideSpace(project.objects, objects)) return { ok: false, error: spaceLimitNotice }
  const error = checkParallelFacePlacement(next)
  if (error) return { ok: false, error }

  const stationary = project.objects.flatMap((box, index) => selected.has(box.id) ? [] : [index])
  for (const [index, box] of objects.entries()) {
    if (!selected.has(box.id) || box.kind === 'spaceBox') continue
    for (const obstacleIndex of stationary) {
      const obstacle = objects[obstacleIndex]
      if (obstacle.kind === 'spaceBox') continue
      const priorDepth = collisions.penetrationDepth(project.objects[index], obstacle)
      if (collisions.penetrationDepth(box, obstacle) > priorDepth + 1e-8) {
        return { ok: false, error: `Collision with ${obstacle.name} blocks the rotation.`, blockerIds: [obstacle.id] }
      }
    }
  }
  return { ok: true, project: next }
}

export function applyProjectCommand(project: Project, command: ProjectCommand, collisions: CollisionQueries): CommandResult {
  const constraints = project.constraints ?? []
  switch (command.type) {
    case 'addBox':
    case 'addSpaceBox':
      return addBox(project, command)
    case 'groupNodes':
      return groupNodes(project, command.id, command.name, command.ids)
    case 'renameNode':
      return renameNode(project, command.id, command.name)
    case 'setVisibility': {
      const tree = indexProjectTree(project)
      if (!command.ids.every((id) => tree.byId.has(id))) {
        return { ok: false, error: 'This object or group no longer exists.' }
      }
      const ids = subtreeIds(tree, command.ids)
      const hidden = !command.visible
      const objects = project.objects.map((box) => ids.has(box.id) && Boolean(box.hidden) !== hidden
        ? { ...box, hidden: hidden || undefined } : box)
      return { ok: true, project: objects.some((box, index) => box !== project.objects[index])
        ? { ...project, objects } : project }
    }
    case 'createTag':
    case 'assignTag':
    case 'unassignTag':
    case 'renameTag':
      return editTags(project, command)
    case 'pasteBoxes': {
      const { clipboard, boxIds, constraintIds, groupIds } = command
      const frame = selectionFrame(clipboard.objects)
      if (!frame) return { ok: true, project }
      const kind = clipboard.objects[0].kind
      if (hasMixedBoxKinds(clipboard.objects)) {
        return { ok: false, error: 'Paste furniture and Space boxes separately.' }
      }
      const peers = project.objects.filter((box) => box.kind === kind)
      const preferred: ProjectVector = [peers.length ? rightmostX(peers) + boxPlacementGap - frame.min[0] : 0, 0, 0]
      const delta = kind === 'spaceBox' ? preferred : findSpacePlacement(clipboard.objects, project.objects, preferred)
      if (!delta) return { ok: false, error: 'There is no room for this selection inside Space.' }
      return appendCopies(project, clipboard, boxIds, constraintIds, delta, groupIds)
    }
    case 'duplicateBox':
      return duplicateBox(project, command, collisions)
    case 'removeObject':
    case 'removeObjects': {
      const requested = command.type === 'removeObject' ? [command.id] : command.ids
      if (!requested.length) return { ok: true, project }
      const tree = indexProjectTree(project)
      if (!requested.every((id) => tree.byId.has(id))) {
        return { ok: false, error: 'This object or group no longer exists.' }
      }
      const ids = subtreeIds(tree, requested)
      const objects = project.objects.filter(({ id }) => !ids.has(id))
      const groups = project.groups?.filter(({ id }) => !ids.has(id))
      return { ok: true, project: pruneEmptyGroups({
        ...project,
        objects,
        ...(groups ? { groups } : {}),
        constraints: constraints.filter((link) => hasAllBoxes(link, (id) => !ids.has(id))),
      }) }
    }
    case 'addConstraint':
      if (constraints.some(({ id }) => id === command.constraint.id)) {
        return { ok: false, error: 'A constraint already has this ID.' }
      }
      return placeConstraint(project, command.constraint, constraints)
    case 'addFixedDimension': {
      if (constraints.some(({ id }) => id === command.id)) {
        return { ok: false, error: 'A constraint already has this ID.' }
      }
      const { edge } = command
      if (!edge || !axes.includes(edge.axis) || !Array.isArray(edge.sides) || edge.sides.length !== 2 ||
        !edge.sides.every((side) => side === -1 || side === 1)) {
        return { ok: false, error: 'Select a box edge.' }
      }
      const box = project.objects.find(({ id }) => id === edge.boxId)
      if (!box) return { ok: false, error: 'This object no longer exists.' }
      if (fixedDimension(project, box.id, edge.axis)) {
        return { ok: false, error: 'This local dimension already has a Fixed Dimension constraint.' }
      }
      return {
        ok: true,
        project: {
          ...project,
          constraints: [...constraints, { id: command.id, kind: 'fixedDimension', edge, size: box.dimensions[edge.axis] }],
        },
      }
    }
    case 'editConstraint':
    case 'removeConstraint': {
      const constraint = constraints.find(({ id }) => id === command.id)
      if (!constraint) return { ok: false, error: 'This constraint no longer exists.' }
      if (command.type === 'removeConstraint') {
        return { ok: true, project: { ...project, constraints: constraints.filter((link) => link !== constraint) } }
      }
      if (constraint.kind !== 'parallelFaces') return { ok: false, error: 'Remove the Fixed Dimension to change its value.' }
      if (constraint.offset === command.offset && constraint.side === command.side) return { ok: true, project }
      return placeConstraint(project, { ...constraint, offset: command.offset, side: command.side }, constraints)
    }
    case 'resizeGroup':
    case 'moveGroup':
    case 'rotateGroup': {
      const selected = resolveGroupSelection(project, command.ids)
      if ('error' in selected) return { ok: false, error: selected.error }
      const ids = selected.boxes.map(({ id }) => id)
      if (command.type === 'resizeGroup') return resizeGroup(project, { ...command, ids })
      if (command.type === 'rotateGroup') return rotateGroup(project, ids, command.axis, command.side, collisions)
      return moveBoxes(project, ids, command.delta, collisions, command.force)
    }
    case 'moveToPlane':
    case 'resizeToPlane': {
      const { direction } = command
      const planned = findPlaneTarget(project, command)
      if ('error' in planned) return { ok: false, error: planned.error }
      const { target, frame, single, ids } = planned
      if (command.type === 'resizeToPlane') {
        const growth = Math.abs(target.delta)
        return applyProjectCommand(project, single ? {
          type: 'resizeObject', id: single.box.id, face: single.face,
          size: single.box.dimensions[single.face.axis] + growth,
        } : {
          type: 'resizeGroup', ids, face: direction, size: frame.dimensions[direction.axis] + growth,
        }, collisions)
      }
      const delta = axisVector(direction.axis, target.delta)
      const result = applyProjectCommand(project, single
        ? { type: 'moveObject', id: single.box.id, delta }
        : { type: 'moveGroup', ids, delta }, collisions)
      const blockerId = result.blockerIds?.[0]
      if (!result.ok || result.notice || blockerId === undefined) return result
      const blocker = project.objects.find(({ id }) => id === blockerId)!
      return { ...result, notice: `Collision with ${blocker.name} stopped the move before alignment.` }
    }
  }

  const box = project.objects.find(({ id }) => id === command.id)
  if (!box) return { ok: false, error: 'This object no longer exists.' }

  if (command.type === 'moveObject') {
    return 'center' in command
      ? moveBoxes(project, [box.id], difference(command.center, box.center), collisions, command.force,
        { id: box.id, center: command.center })
      : moveBoxes(project, [box.id], command.delta, collisions, command.force)
  }

  const edited = command.type === 'rotateObject'
    ? rotateBox(box, command.axis, command.side)
    : 'face' in command
      ? resizeBoxFromFace(box, command.face, command.size)
      : { ...box, dimensions: command.dimensions }
  if (!edited.dimensions.every((value) => Number.isFinite(value) && value > 0)) {
    return { ok: false, error: 'Enter a dimension greater than 0 mm.' }
  }
  if (!edited.center.every(Number.isFinite)) {
    return { ok: false, error: 'Enter a finite position in millimeters.' }
  }
  for (const axis of axes) {
    const lock = fixedDimension(project, box.id, axis)
    if (lock && edited.dimensions[axis] !== lock.size) {
      return { ok: false, error: `Local ${'XYZ'[axis]} is fixed at ${lock.size} mm.` }
    }
  }

  const geometry = project.objects.map((object) => object === box ? edited : object)
  if (command.type === 'resizeObject') {
    const resolved = resizeLinkedFaces({ ...project, objects: geometry }, edited.id)
    if ('error' in resolved) return { ok: false, error: resolved.error }
    const hit = firstResizeContact(project.objects, resolved.objects)
    const spaceTime = box.kind === 'spaceBox' ? 1 : firstSpaceExit(project.objects, resolved.objects)
    if (spaceTime < hit.time) {
      if (!('face' in command)) return { ok: false, error: spaceLimitNotice }
      const objects = interpolateResize(project.objects, resolved.objects, spaceTime)
      return { ok: true, project: { ...project, objects }, notice: spaceLimitNotice }
    }
    if (hit.time === 1) return { ok: true, project: { ...project, objects: resolved.objects } }
    const blocker = project.objects.find(({ id }) => id === hit.blockerIds[0])!
    const notice = `Collision with ${blocker.name} limits the resize.`
    if (!('face' in command)) return { ok: false, error: notice, blockerIds: hit.blockerIds }
    const objects = interpolateResize(project.objects, resolved.objects, hit.time)
    return { ok: true, project: { ...project, objects }, blockerIds: hit.blockerIds, notice }
  }
  const graph = buildFaceConstraints({ ...project, objects: geometry })
  if ('error' in graph) return { ok: false, error: graph.error }
  const resolved = reconcileEditedBox(geometry, edited, graph.byAxis)
  if ('error' in resolved) return { ok: false, error: resolved.error }
  const editingSpace = box.kind === 'spaceBox'
  if (!editingSpace && resolved.objects.some((object, index) =>
    object.kind === 'spaceBox' && object !== project.objects[index])) {
    return { ok: false, error: 'This rotation would move a Space reference.' }
  }
  return applyExactPlacement(project.objects, geometry, { ...project, objects: resolved.objects }, collisions, editingSpace)
}
