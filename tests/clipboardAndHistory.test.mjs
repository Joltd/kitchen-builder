import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
})
after(() => vite.close())

const { applyProjectCommand, copyBoxes } = await vite.ssrLoadModule('/src/application/projectCommands.ts')
const { recordProjectEdit, stepProjectHistory } = await vite.ssrLoadModule('/src/application/projectHistory.ts')
const { axisVector, selectionFrame } = await vite.ssrLoadModule('/src/domain/project.ts')
const { initializeRapierCollisions } = await vite.ssrLoadModule('/src/geometry/rapierCollisions.ts')
const collisions = await initializeRapierCollisions()

const box = (id, center, orientation) => ({ id, kind: 'box', name: id, center, dimensions: [100, 60, 80], orientation })
const face = (boxId, axis) => ({ boxId, axis, side: 1 })
const link = (id, moving, reference) => ({ id, kind: 'parallelFaces', moving, reference, offset: 0, side: 1 })
const fixed = { id: 'fixed', kind: 'fixedDimension', size: 100, edge: { boxId: 'a', axis: 0, sides: [1, -1] } }
const legacy = { id: 'legacy', kind: 'fixedDimension', size: 60, face: face('b', 1) }
const internal = link('internal', face('a', 2), face('b', 2))
const external = link('external', face('b', 2), face('outside', 2))
const project = {
  name: 'Clipboard test',
  objects: [box('a', [-500, 35, 40], [2, -1, 3]), box('b', [-300, -25, 40]), box('outside', [-160, 0, 40])],
  constraints: [fixed, internal, external, legacy],
}
const selectedIds = ['a', 'b']
const emptyHistory = { past: [], future: [] }

const ungrouped = {
  name: 'Groups test',
  objects: [box('left', [50, 30, 40]), box('middle', [170, 30, 40]), box('right', [290, 30, 40])],
}

function apply(project, command) {
  const result = applyProjectCommand(project, command, collisions)
  assert.equal(result.ok, true, result.error)
  return result.project
}

function group(project, id, ids) {
  return apply(project, { type: 'groupNodes', id, name: id, ids })
}

test('grouping preserves geometry, nests groups and records names and membership in history', () => {
  const inner = group(ungrouped, 'inner', ['left', 'middle'])
  const nested = group(inner, 'outer', ['inner', 'left', 'right'])
  assert.deepEqual(nested.groups.map(({ id, parentId }) => [id, parentId]), [['inner', 'outer'], ['outer', undefined]])
  assert.deepEqual(nested.objects.map(({ parentId }) => parentId), ['inner', 'inner', 'outer'])
  assert.deepEqual(nested.objects.map(({ center }) => center), ungrouped.objects.map(({ center }) => center))
  assert.equal(applyProjectCommand(inner, {
    type: 'groupNodes', id: 'invalid', name: 'Invalid', ids: ['inner', 'left'],
  }, collisions).ok, false)

  const renamed = apply(apply(nested, { type: 'renameNode', id: 'left', name: ' Left panel ' }), {
    type: 'renameNode', id: 'outer', name: 'Cabinet',
  })
  assert.equal(renamed.objects[0].name, 'Left panel')
  assert.equal(renamed.groups[1].name, 'Cabinet')
  assert.equal(apply(renamed, { type: 'renameNode', id: 'outer', name: 'Cabinet' }), renamed)
  assert.equal(applyProjectCommand(renamed, { type: 'renameNode', id: 'outer', name: ' ' }, collisions).ok, false)

  const before = { project: inner, selectedIds: ['inner', 'right'] }
  const after = { project: nested, selectedIds: ['outer'] }
  const history = recordProjectEdit(emptyHistory, before, after)
  const undo = stepProjectHistory(history, 'undo')
  assert.deepEqual(undo.revision, before)
  assert.deepEqual(stepProjectHistory(undo.history, 'redo').revision, after)
  assert.equal(recordProjectEdit(history, after, { ...after, project: renamed }).past.length, 2)
})

test('nested groups use the same move and resize commands as a selection of their boxes', () => {
  const nested = group(group(ungrouped, 'inner', ['left', 'middle']), 'outer', ['inner', 'right'])
  const move = { type: 'moveGroup', ids: ['outer'], delta: [0, 90, 0] }
  const moved = apply(nested, move)
  assert.deepEqual(moved.objects.map(({ center }) => center[1]), [120, 120, 120])
  const resize = { type: 'resizeGroup', ids: ['outer', 'left'], face: { axis: 0, side: 1 }, size: 440 }
  const resized = apply(moved, resize)
  assert.deepEqual(resized, apply(moved, { ...resize, ids: ['left', 'middle', 'right'] }))
  const frame = selectionFrame(resized.objects)
  assert.equal(frame.min[0], 0)
  assert.ok(Math.abs(frame.dimensions[0] - 440) < 1e-7)

  const remaining = apply(resized, { type: 'removeObject', id: 'inner' })
  assert.deepEqual(remaining.groups.map(({ id }) => id), ['outer'])
  assert.equal(apply(remaining, { ...move, ids: ['outer'] }).objects[0].center[1], 210)
  const single = apply(remaining, { ...resize, ids: ['outer'], size: 180 })
  assert.ok(Math.abs(single.objects[0].dimensions[0] - 180) < 1e-7)
  assert.deepEqual(apply(single, { type: 'removeObject', id: 'right' }).groups, [])
})

test('a quarter turn rotates nested groups rigidly and is one reversible history entry', () => {
  const nested = group(group(ungrouped, 'inner', ['left', 'middle']), 'outer', ['inner', 'right'])
  const state = {
    ...nested,
    constraints: [
      link('inside', face('left', 1), face('middle', 1)),
      { ...fixed, edge: { ...fixed.edge, boxId: 'left' } },
    ],
  }
  const rotate = { type: 'rotateGroup', ids: ['outer', 'left'], axis: 2, side: 1 }
  const rotated = apply(state, rotate)
  assert.deepEqual(rotated, apply(state, { ...rotate, ids: ['left', 'middle', 'right'] }))
  assert.deepEqual(rotated.objects.map(({ center }) => center), [[170, -90, 40], [170, 30, 40], [170, 150, 40]])
  assert.deepEqual(rotated.objects.map(({ orientation }) => orientation), Array(3).fill([2, -1, 3]))
  assert.deepEqual(selectionFrame(rotated.objects).center, selectionFrame(state.objects).center)
  assert.deepEqual(rotated.objects.map(({ dimensions }) => dimensions), state.objects.map(({ dimensions }) => dimensions))
  assert.equal(rotated.constraints, state.constraints)
  assert.equal(rotated.groups, state.groups)

  const restored = apply(rotated, { ...rotate, side: -1 })
  assert.deepEqual(restored.objects.map(({ center }) => center), state.objects.map(({ center }) => center))
  assert.deepEqual(restored.objects.map(({ orientation }) => orientation), Array(3).fill([1, 2, 3]))
  const before = { project: state, selectedIds: ['outer'] }
  const after = { project: rotated, selectedIds: ['outer'] }
  const history = recordProjectEdit(emptyHistory, before, after)
  const undo = stepProjectHistory(history, 'undo')
  assert.equal(history.past.length, 1)
  assert.equal(undo.revision.project, state)
  assert.equal(stepProjectHistory(undo.history, 'redo').revision.project, rotated)
})

test('group rotation rejects broken external links and new overlaps at the destination', () => {
  const rotate = { type: 'rotateGroup', ids: ['left', 'middle', 'right'], axis: 2, side: 1 }
  const outside = box('outside', [600, 30, 40])
  const linked = {
    ...ungrouped,
    objects: [...ungrouped.objects, outside],
    constraints: [link('external', face('left', 1), face(outside.id, 1))],
  }
  const invalid = applyProjectCommand(linked, rotate, collisions)
  assert.equal(invalid.ok, false)
  assert.match(invalid.error, /perpendicular/)

  const obstacle = box('obstacle', [170, -90, 40])
  const blocked = applyProjectCommand({ ...ungrouped, objects: [...ungrouped.objects, obstacle] }, rotate, collisions)
  assert.equal(blocked.ok, false)
  assert.deepEqual(blocked.blockerIds, [obstacle.id])
})

test('single-box quarter turns work in both directions on every project axis', () => {
  const orientations = [[1, -3, 2], [3, 2, -1], [-2, 1, 3]]
  for (const [axis, orientation] of orientations.entries()) {
    const rotate = { type: 'rotateObject', id: 'middle', axis, side: -1 }
    const turned = apply(ungrouped, rotate)
    assert.deepEqual(turned.objects[1].orientation, orientation)
    assert.deepEqual(turned.objects[1].center, ungrouped.objects[1].center)
    const restored = apply(turned, { ...rotate, side: 1 })
    assert.deepEqual(restored.objects[1].orientation, [1, 2, 3])
  }
})

test('copying a nested group remaps its hierarchy and copying a single member detaches it', () => {
  const nested = group(group(ungrouped, 'inner', ['left', 'middle']), 'outer', ['inner', 'right'])
  const clipboard = copyBoxes(nested, ['outer'])
  const pasted = apply(nested, {
    type: 'pasteBoxes', clipboard, boxIds: ['a-copy', 'b-copy', 'c-copy'],
    groupIds: ['inner-copy', 'outer-copy'], constraintIds: [],
  })
  assert.deepEqual(pasted.groups.slice(2).map(({ id, parentId }) => [id, parentId]), [
    ['inner-copy', 'outer-copy'], ['outer-copy', undefined],
  ])
  assert.deepEqual(pasted.objects.slice(3).map(({ parentId }) => parentId), ['inner-copy', 'inner-copy', 'outer-copy'])
  const detached = copyBoxes(nested, ['left'])
  assert.equal(detached.groups, undefined)
  assert.equal(detached.objects[0].parentId, undefined)
  assert.deepEqual(apply(nested, { type: 'removeObject', id: 'outer' }).objects, [])
})

test('group paste preserves rotated geometry and remaps only internal constraint references', () => {
  const clipboard = copyBoxes(project, selectedIds)
  assert.deepEqual(clipboard.constraints, [fixed, internal, legacy])
  const paste = (scene, prefix) => apply(scene, {
    type: 'pasteBoxes', clipboard, boxIds: [`${prefix}-a`, `${prefix}-b`],
    constraintIds: [`${prefix}-fixed`, `${prefix}-internal`, `${prefix}-legacy`],
  })
  const first = paste(project, 'first')
  const copies = first.objects.slice(project.objects.length)
  const added = apply({ ...project, objects: [box('positive', [160, 0, 40])] }, { type: 'addBox', id: 'add', name: 'Added' })
  const gap = selectionFrame(added.objects.slice(1)).min[0] - selectionFrame(added.objects.slice(0, 1)).max[0]
  assert.equal(selectionFrame(copies).min[0] - selectionFrame(project.objects).max[0], gap)
  const deltaX = copies[0].center[0] - clipboard.objects[0].center[0]
  assert.deepEqual(copies, clipboard.objects.map((source) => ({
    ...source, id: `first-${source.id}`, center: [source.center[0] + deltaX, ...source.center.slice(1)],
  })))
  assert.deepEqual(first.constraints, [...project.constraints,
    { ...fixed, id: 'first-fixed', edge: { ...fixed.edge, boxId: 'first-a' } },
    link('first-internal', face('first-a', 2), face('first-b', 2)),
    { ...legacy, id: 'first-legacy', face: face('first-b', 1) },
  ])

  const second = paste(first, 'second')
  assert.equal(selectionFrame(second.objects.slice(first.objects.length)).min[0] - selectionFrame(first.objects).max[0], gap)
  assert.equal(new Set(second.objects.map(({ id }) => id)).size, second.objects.length)
  assert.equal(new Set(second.constraints.map(({ id }) => id)).size, second.constraints.length)
  const empty = paste({ name: project.name, objects: [] }, 'empty')
  assert.deepEqual(empty.objects.map(({ center }) => center), clipboard.objects.map(({ center }) => center))

  const before = { project, selectedIds }
  const after = { project: first, selectedIds: ['first-a', 'first-b'] }
  const undone = stepProjectHistory(recordProjectEdit(emptyHistory, before, after), 'undo')
  assert.deepEqual(undone.revision, before)
  assert.deepEqual(stepProjectHistory(undone.history, 'redo').revision, after)
})

test('one history step restores a cut selection and all links touching it', () => {
  const cut = apply(project, { type: 'removeObjects', ids: selectedIds })
  assert.deepEqual(cut.objects, [project.objects[2]])
  assert.deepEqual(cut.constraints, [])
  const before = { project, selectedIds }
  const after = { project: cut, selectedIds: [] }
  const undone = stepProjectHistory(recordProjectEdit(emptyHistory, before, after), 'undo')
  assert.deepEqual(undone.revision, before)
  assert.deepEqual(stepProjectHistory(undone.history, 'redo').revision, after)
})

test('an unchanged commit keeps redo and a new geometry edit clears it', () => {
  const before = { project, selectedIds }
  const after = { project: apply(project, { type: 'removeObject', id: 'outside' }), selectedIds }
  const { history } = stepProjectHistory(recordProjectEdit(emptyHistory, before, after), 'undo')
  const unchanged = {
    project: { ...project, objects: project.objects.map((box) => ({ ...box, center: [...box.center] })) },
    selectedIds: [],
  }
  assert.equal(recordProjectEdit(history, before, unchanged), history)
  const edited = { project: apply(project, { type: 'addBox', id: 'new', name: 'New' }), selectedIds: ['new'] }
  const branched = recordProjectEdit(history, before, edited)
  assert.equal(stepProjectHistory(branched, 'redo'), null)
  assert.deepEqual(stepProjectHistory(branched, 'undo').revision, before)
})

test('drag copies along each project axis keep the source and remap its dimension locks', () => {
  const source = project.objects[0]
  for (const [axis, distance] of [[0, -160], [1, 150], [2, -180]]) {
    const delta = axisVector(axis, distance)
    const next = apply(project, { type: 'duplicateBox', sourceId: 'a', id: 'copy', constraintIds: ['copy-lock'], delta })
    assert.deepEqual(next.objects, [...project.objects, {
      ...source, id: 'copy', center: source.center.map((coordinate, index) => coordinate + delta[index]),
    }])
    assert.deepEqual(next.constraints, [...project.constraints, {
      ...fixed, id: 'copy-lock', edge: { ...fixed.edge, boxId: 'copy' },
    }])
  }
})

test('a drag copy stops at contacts, can use Shift, and is omitted when it cannot move', () => {
  const source = box('source', [0, 0, 0])
  const project = { name: 'Copy drag', objects: [source, box('obstacle', [250, 0, 0])] }
  const command = { type: 'duplicateBox', sourceId: 'source', id: 'copy', constraintIds: [], delta: [500, 0, 0] }
  const stopped = applyProjectCommand(project, command, collisions)
  assert.deepEqual(stopped.blockerIds, ['obstacle'])
  assert.deepEqual(stopped.project.objects.at(-1).center, [150, 0, 0])
  const forced = apply(project, { ...command, force: true })
  assert.deepEqual(forced.objects.at(-1).center, [500, 0, 0])

  const touching = { ...project, objects: [source, box('obstacle', [100, 0, 0])] }
  const blocked = applyProjectCommand(touching, command, collisions)
  assert.equal(blocked.project, touching)
  assert.deepEqual(blocked.blockerIds, ['obstacle'])
  assert.equal(apply(project, { ...command, delta: [0, 0, 0] }), project)
})
