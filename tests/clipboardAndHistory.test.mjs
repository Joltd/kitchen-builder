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

function apply(project, command) {
  const result = applyProjectCommand(project, command, collisions)
  assert.equal(result.ok, true, result.error)
  return result.project
}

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
