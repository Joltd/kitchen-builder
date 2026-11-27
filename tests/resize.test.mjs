import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
})
after(() => vite.close())

const { applyProjectCommand } = await vite.ssrLoadModule('/src/application/projectCommands.ts')
const { boxEdges, edgeEndpoints, facePlane, selectionFrame } = await vite.ssrLoadModule('/src/domain/project.ts')
const { initializeRapierCollisions } = await vite.ssrLoadModule('/src/geometry/rapierCollisions.ts')
const collisions = await initializeRapierCollisions()

const box = (id, x, width, y = 0, depth = 100) => ({
  id, kind: 'box', name: id, center: [x, y, 0], dimensions: [width, depth, 100],
})
const project = (...objects) => ({ name: 'Resize test', objects })
const face = (boxId, side = 1, axis = 0) => ({ boxId, axis, side })
const edge = (boxId, axis = 0, sides = [-1, 1]) => ({ boxId, axis, sides })
const run = (project, command) => applyProjectCommand(project, command, collisions)
const group = (project, size, side = 1) => run(project, {
  type: 'resizeGroup', ids: ['left', 'right'], face: { axis: 0, side }, size,
})
const link = (project, moving, reference, offset = 0) => run(project, {
  type: 'addConstraint', constraint: { id: 'gap', kind: 'parallelFaces', moving, reference, offset, side: 1 },
})
const lock = (project, edge, id = 'lock') => run(project, { type: 'addFixedDimension', id, edge })
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)

test('a group grows from either side with a 20 mm gap and equal width ratios', () => {
  const initial = project(box('left', 150, 300), box('right', 470, 300))
  const linked = link(initial, face('right', -1), face('left'), 20)
  assert.equal(linked.ok, true, linked.error)
  for (const side of [-1, 1]) {
    const result = group(linked.project, 820, side)
    assert.equal(result.ok, true, result.error)
    const [left, right] = result.project.objects
    close(left.dimensions[0], 400)
    close(right.dimensions[0], 400)
    close(facePlane(right, face(right.id, -1)).coordinate - facePlane(left, face(left.id)).coordinate, 20)
    const frame = selectionFrame(result.project.objects)
    close(frame.dimensions[0], 820)
    close(side === 1 ? frame.min[0] : frame.max[0], side === 1 ? 0 : 620)
    assert.deepEqual(frame.dimensions.slice(1), [100, 100])
  }
  const unequal = link(project(box('left', 100, 200), box('right', 370, 300)), face('right', -1), face('left'), 20)
  const resized = group(unequal.project, 720)
  close(resized.project.objects[0].dimensions[0], 280)
  close(resized.project.objects[1].dimensions[0], 420)
})

test('an external reference keeps its pose and limits the group under its linked face', () => {
  const reference = box('reference', 600, 40, 200)
  const initial = project(box('left', 150, 300), box('right', 470, 300), reference)
  const linked = link(initial, face('right'), face('reference'))
  const result = group(linked.project, 420)
  assert.equal(result.ok, true, result.error)
  assert.match(result.notice, /limit/)
  assert.equal(result.project.objects[2], reference)
  const frame = selectionFrame(result.project.objects.slice(0, 2))
  close(frame.min[0], 0)
  close(frame.max[0], 620)
})

test('a Fixed Dimension locks an edge length, follows a quarter turn, and can be removed', () => {
  const initial = project(box('left', 9, 100, 0, 18), box('right', 150, 80))
  const picked = edge('left', 1)
  const locked = lock(initial, picked)
  assert.equal(locked.ok, true, locked.error)
  assert.equal(locked.project.constraints[0].size, 18)
  assert.deepEqual(locked.project.constraints[0].edge, picked)
  assert.deepEqual(edgeEndpoints(initial.objects[0], picked), [[-41, -9, 50], [-41, 9, 50]])
  for (const parallel of boxEdges.filter(({ axis }) => axis === picked.axis)) {
    assert.match(lock(locked.project, { ...parallel, boxId: 'left' }, 'duplicate').error, /already/)
  }
  const rotated = run(locked.project, { type: 'rotateObject', id: 'left', axis: 2 })
  assert.equal(rotated.ok, true, rotated.error)
  assert.deepEqual(edgeEndpoints(rotated.project.objects[0], picked), [[18, -50, 50], [0, -50, 50]])
  assert.equal(run(rotated.project, { type: 'resizeObject', id: 'left', dimensions: [100, 19, 100] }).ok, false)
  for (const side of [-1, 1]) {
    assert.equal(run(rotated.project, { type: 'resizeObject', id: 'left', face: face('left', side, 1), size: 19 }).ok, false)
  }
  const resized = group(rotated.project, 290)
  assert.equal(resized.ok, true, resized.error)
  assert.equal(resized.project.objects[0].dimensions[1], 18)
  close(selectionFrame(resized.project.objects).dimensions[0], 290)
  const removed = run(resized.project, { type: 'removeConstraint', id: 'lock' })
  assert.equal(run(removed.project, { type: 'resizeObject', id: 'left', dimensions: [100, 19, 100] }).ok, true)
  assert.deepEqual(run(resized.project, { type: 'removeObject', id: 'left' }).project.constraints, [])
})

test('legacy face-based locks still apply and new locks require a valid edge', () => {
  const initial = project(box('left', 50, 100))
  const legacy = { ...initial, constraints: [{ id: 'old', kind: 'fixedDimension', face: face('left'), size: 100 }] }
  assert.match(run(legacy, { type: 'resizeObject', id: 'left', dimensions: [120, 100, 100] }).error, /fixed/)
  assert.match(lock(legacy, edge('left')).error, /already/)
  assert.match(lock(initial, edge('left', 0, [0, 1])).error, /edge/)
  assert.match(run(initial, { type: 'addFixedDimension', id: 'invalid', face: face('left') }).error, /edge/)
  assert.deepEqual(run(legacy, { type: 'removeObject', id: 'left' }).project.constraints, [])
})

test('a distant drag stops both single and group resize at a 2 mm partition', () => {
  const obstacle = box('partition', 401, 2)
  const left = box('left', 50, 100)
  const right = box('right', 200, 100)
  const single = run(project(left, obstacle), { type: 'resizeObject', id: 'left', face: face('left'), size: 1200 })
  assert.equal(single.ok, true, single.error)
  close(single.project.objects[0].dimensions[0], 400)
  assert.deepEqual(single.blockerIds, ['partition'])
  const resized = group(project(left, right, obstacle), 1200)
  assert.equal(resized.ok, true, resized.error)
  close(selectionFrame(resized.project.objects.slice(0, 2)).max[0], 400)
  assert.deepEqual(resized.blockerIds, ['partition'])
  assert.equal(resized.project.objects[2], obstacle)
})

test('two fixed widths in the group stop compressing when their faces touch', () => {
  const initial = project(box('left', 50, 100), box('right', 170, 100))
  const locked = lock(lock(initial, edge('left'), 'first').project, edge('right'), 'second')
  const result = group(locked.project, 150)
  assert.equal(result.ok, true, result.error)
  const [left, right] = result.project.objects
  assert.equal(left.dimensions[0], 100)
  assert.equal(right.dimensions[0], 100)
  close(right.center[0] - left.center[0], 100)
  close(selectionFrame(result.project.objects).dimensions[0], 200)
  assert.deepEqual(new Set(result.blockerIds), new Set(['left', 'right']))
})

test('group resizing keeps a bottom panel between touching fixed-width sides without adding links', () => {
  const initial = project(box('left', 9, 18), box('bottom', 300, 564), box('right', 591, 18))
  const locked = lock(lock(initial, edge('left'), 'first').project, edge('right'), 'second').project
  for (const side of [-1, 1]) {
    for (const size of [400, 800]) {
      const result = run(locked, {
        type: 'resizeGroup', ids: ['left', 'bottom', 'right'], face: { axis: 0, side }, size,
      })
      assert.equal(result.ok, true, result.error)
      const [left, bottom, right] = result.project.objects
      close(left.dimensions[0], 18)
      close(bottom.dimensions[0], size - 36)
      close(right.dimensions[0], 18)
      close(facePlane(left, face('left')).coordinate, facePlane(bottom, face('bottom', -1)).coordinate)
      close(facePlane(bottom, face('bottom')).coordinate, facePlane(right, face('right', -1)).coordinate)
      close(side === 1 ? selectionFrame(result.project.objects).min[0] : selectionFrame(result.project.objects).max[0],
        side === 1 ? 0 : 600)
      assert.equal(result.project.constraints, locked.constraints)
    }
  }
})

test('a shared edge alone does not hold faces together when the group grows', () => {
  const initial = project(box('left', 9, 18), box('right', 27, 18, 100))
  const locked = lock(initial, edge('left')).project
  const result = group(locked, 72)
  assert.equal(result.ok, true, result.error)
  const [left, right] = result.project.objects
  close(right.dimensions[0], 36)
  close(facePlane(right, face('right', -1)).coordinate - facePlane(left, face('left')).coordinate, 18)
})
