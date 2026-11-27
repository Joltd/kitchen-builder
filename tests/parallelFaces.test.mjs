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
const { facePlane } = await vite.ssrLoadModule('/src/domain/project.ts')
const { initializeRapierCollisions } = await vite.ssrLoadModule('/src/geometry/rapierCollisions.ts')
const collisions = await initializeRapierCollisions()

const box = (id, center, dimensions = [100, 100, 100], orientation) => ({
  id, kind: 'box', name: id, center, dimensions, orientation,
})
const project = (...objects) => ({ name: 'Parallel Faces test', objects })
const find = (project, id) => project.objects.find((box) => box.id === id)
const face = (boxId, axis = 1, side = -1) => ({ boxId, axis, side })
const link = (id, moving = face('moving'), reference = face('reference'), offset = 0, side = 1) => ({
  kind: 'parallelFaces', id, moving, reference, offset, side,
})
const add = (constraint) => ({ type: 'addConstraint', constraint })
const run = (project, command) => applyProjectCommand(project, command, collisions)

function apply(project, command) {
  const result = run(project, command)
  assert.equal(result.ok, true, result.error)
  return result.project
}

function reject(project, command, reason) {
  const original = JSON.stringify(project)
  const result = run(project, command)
  assert.equal(result.ok, false)
  assert.match(result.error, reason)
  assert.equal(JSON.stringify(project), original)
  assert.equal(Object.hasOwn(result, 'project'), false)
}

function assertSatisfied(project) {
  for (const { moving, reference, offset, side } of (project.constraints ?? []).filter(({ kind }) => kind === 'parallelFaces')) {
    const movingPlane = facePlane(find(project, moving.boxId), moving)
    const referencePlane = facePlane(find(project, reference.boxId), reference)
    assert.equal(movingPlane.axis, referencePlane.axis)
    assert.ok(Math.abs(movingPlane.coordinate - referencePlane.coordinate - referencePlane.direction * side * offset) < 1e-8)
  }
}

test('side-by-side fronts align, flip to either side, and release on removal', () => {
  const initial = project(box('moving', [200, 200, 0]), box('reference', [0, 0, 0]))
  const aligned = apply(initial, add(link('fronts')))
  assert.deepEqual(find(aligned, 'moving').center, [200, 0, 0])
  assert.deepEqual(find(aligned, 'reference').center, [0, 0, 0])
  const ahead = apply(aligned, { type: 'editConstraint', id: 'fronts', offset: 20, side: 1 })
  assert.deepEqual(find(ahead, 'moving').center, [200, -20, 0])
  const behind = apply(ahead, { type: 'editConstraint', id: 'fronts', offset: 20, side: -1 })
  assert.deepEqual(find(behind, 'moving').center, [200, 20, 0])
  assertSatisfied(behind)
  const unlinked = apply(behind, { type: 'removeConstraint', id: 'fronts' })
  const moved = apply(unlinked, { type: 'moveObject', id: 'moving', delta: [0, 80, 0] })
  assert.deepEqual(find(moved, 'moving').center, [200, 100, 0])
})

test('either box can carry a nonzero offset while sliding independently along the faces', () => {
  const initial = project(box('moving', [200, 0, 0]), box('reference', [0, 0, 0]))
  let state = apply(initial, add(link('fronts', face('moving'), face('reference'), 20)))
  state = apply(state, { type: 'moveObject', id: 'moving', delta: [40, 100, -15] })
  assert.deepEqual(find(state, 'moving').center, [240, 80, -15])
  assert.deepEqual(find(state, 'reference').center, [0, 100, 0])
  assertSatisfied(state)
  state = apply(state, { type: 'moveObject', id: 'reference', center: [-20, 40, 10] })
  assert.deepEqual(find(state, 'moving').center, [240, 20, -15])
  assert.deepEqual(find(state, 'reference').center, [-20, 40, 10])
  assertSatisfied(state)
})

test('independent links carry both boxes on each linked axis and leave the free axis independent', () => {
  const initial = project(box('moving', [200, 0, 0]), box('reference', [0, 0, 0]))
  let state = apply(initial, add(link('fronts')))
  state = apply(state, add(link('reverse', face('reference'), face('moving'))))
  state = apply(state, add(link('top', face('moving', 2, 1), face('reference', 2, 1))))
  state = apply(state, { type: 'moveObject', id: 'moving', center: [350, 50, 50] })
  assert.deepEqual(find(state, 'moving').center, [350, 50, 50])
  assert.deepEqual(find(state, 'reference').center, [0, 50, 50])
  state = apply(state, { type: 'moveObject', id: 'reference', delta: [0, 60, -10] })
  assert.deepEqual(find(state, 'moving').center, [350, 110, 40])
  assertSatisfied(state)
})

test('movement propagates through multiple references on the linked axis', () => {
  const initial = project(box('moving', [200, 0, 0]), box('reference', [0, 0, 0]), box('third', [400, 0, 0]))
  let state = apply(initial, add(link('fronts')))
  state = apply(state, add(link('other reference', face('moving'), face('third'))))
  state = apply(state, { type: 'moveObject', id: 'third', delta: [40, 70, 0] })
  assert.deepEqual(find(state, 'moving').center, [200, 70, 0])
  assert.deepEqual(find(state, 'reference').center, [0, 70, 0])
  assert.deepEqual(find(state, 'third').center, [440, 70, 0])
  assertSatisfied(state)
})

test('an opposite normal still links the same axis, including quarter-rotated local faces', () => {
  const initial = project(box('moving', [200, 0, 0], [100, 80, 100], [2, -1, 3]), box('reference', [0, 0, 0]))
  const aligned = apply(initial, add(link('opposite', face('moving', 0, 1), face('reference'), 20)))
  assert.deepEqual(find(aligned, 'moving').center, [200, -120, 0])
  assertSatisfied(aligned)
})

test('invalid pairs, values, and an inconsistent cycle reject the entire operation', () => {
  const initial = project(box('moving', [200, 0, 0]), box('reference', [0, 0, 0]), box('third', [400, 0, 0]))
  reject(initial, add(link('perpendicular', face('moving', 0))), /perpendicular.*Rotate/)
  reject(initial, add(link('same box', face('reference'))), /different boxes/)
  for (const offset of [-1, NaN, Infinity]) {
    reject(initial, add(link('invalid', face('moving'), face('reference'), offset)), /finite offset/)
  }
  let state = apply(initial, add(link('fronts')))
  reject(state, add(link('new reference', face('moving'), face('third'), 15)), /existing Parallel Faces/)
  state = apply(state, add(link('chain', face('third'), face('moving'))))
  reject(state, add(link('cycle', face('third'), face('reference'), 10)), /conflict.*existing path/)
  const redundant = apply(state, add(link('redundant', face('third'), face('reference'))))
  reject(redundant, { type: 'editConstraint', id: 'fronts', offset: 10, side: 1 }, /conflict/)
})

test('link creation and offset edits reject an obstacle anywhere along the exact path', () => {
  const moving = box('moving', [200, 0, 0])
  const reference = box('reference', [0, 400, 0])
  const partition = box('partition', [200, 200, 0], [120, 2, 120])
  reject(project(moving, reference, partition), add(link('fronts')), /Collision with partition/)
  const state = apply(project(moving, reference, partition), add(link('fronts', face('moving'), face('reference'), 400)))
  reject(state, { type: 'editConstraint', id: 'fronts', offset: 0, side: 1 }, /Collision with partition/)
})

test('a collision limits the entire group from either end and Shift keeps the link while crossing', () => {
  const initial = project(box('moving', [200, 0, 0]), box('reference', [0, 0, 0]),
    box('partition', [200, 200, 0], [120, 2, 120]))
  const state = apply(initial, add(link('fronts')))
  for (const id of ['reference', 'moving']) {
    const move = { type: 'moveObject', id, delta: [0, 350, 30] }
    const referenceZ = id === 'reference' ? 30 : 0
    const movingZ = id === 'moving' ? 30 : 0
    const stopped = run(state, move)
    assert.deepEqual(stopped.blockerIds, ['partition'])
    assert.deepEqual(find(stopped.project, 'reference').center, [0, 149, referenceZ])
    assert.deepEqual(find(stopped.project, 'moving').center, [200, 149, movingZ])
    assertSatisfied(stopped.project)
    const forced = apply(state, { ...move, force: true })
    assert.deepEqual(find(forced, 'reference').center, [0, 350, referenceZ])
    assert.deepEqual(find(forced, 'moving').center, [200, 350, movingZ])
    assertSatisfied(forced)
  }
})

test('a collision between group members on a free axis still allows their shared normal movement', () => {
  const state = apply(project(box('moving', [200, 0, 0]), box('reference', [0, 0, 0])), add(link('fronts')))
  const moved = run(state, { type: 'moveObject', id: 'reference', delta: [250, 300, 0] })
  assert.deepEqual(moved.blockerIds, ['moving'])
  assert.deepEqual(find(moved.project, 'reference').center, [100, 300, 0])
  assert.deepEqual(find(moved.project, 'moving').center, [200, 300, 0])
  assertSatisfied(moved.project)
})

test('geometry edits preserve linked planes or fail atomically and deleting either box removes links', () => {
  const state = apply(project(box('moving', [200, 0, 0]), box('reference', [0, 0, 0])), add(link('fronts')))
  reject(state, { type: 'rotateObject', id: 'reference', axis: 2 }, /perpendicular/)
  const rotated = apply(state, { type: 'rotateObject', id: 'reference', axis: 1 })
  assertSatisfied(rotated)
  reject(rotated, { type: 'resizeObject', id: 'moving', dimensions: [100, 120, 100] }, /constrained face/)
  const resized = apply(rotated, { type: 'resizeObject', id: 'reference', dimensions: [100, 120, 100] })
  assert.deepEqual(find(resized, 'moving').center, [200, -10, 0])
  const edge = apply(resized, { type: 'resizeObject', id: 'moving', face: face('moving', 1, 1), size: 125 })
  assert.equal(find(edge, 'moving').center[1], 2.5)
  assertSatisfied(edge)
  for (const id of ['moving', 'reference']) {
    assert.deepEqual(apply(edge, { type: 'removeObject', id }).constraints, [])
  }
})

test('a reference resize rolls back if carrying a dependent would hit another box', () => {
  const state = apply(project(
    box('moving', [200, 0, 0]),
    box('reference', [0, 0, 0]),
    box('partition', [200, -80, 0], [120, 2, 120]),
  ), add(link('fronts')))
  reject(state, { type: 'resizeObject', id: 'reference', dimensions: [100, 200, 100] }, /Collision with partition/)
  const resized = apply(state, { type: 'resizeObject', id: 'reference', dimensions: [100, 120, 100] })
  assertSatisfied(resized)
})

const heightLink = (side, offset = 0, offsetSide = 1) => link(side === 1 ? 'top' : 'bottom',
  face('moving', 2, side), face('reference', 2, side), offset, offsetSide)

test('linking opposite faces adapts the height in either order while the reference stays fixed', () => {
  const moving = box('moving', [200, 0, 300], [100, 100, 600])
  const reference = box('reference', [0, 0, 360], [100, 100, 720])
  for (const side of [-1, 1]) {
    const first = apply(project(moving, reference), add(heightLink(side)))
    assert.deepEqual(find(first, 'moving').dimensions, moving.dimensions)
    const linked = apply(first, add(heightLink(-side)))
    assert.equal(find(linked, 'reference'), reference)
    assert.deepEqual(find(linked, 'moving').dimensions, [100, 100, 720])
    assert.deepEqual(find(linked, 'moving').center, [200, 0, 360])
    const offset = apply(linked, { type: 'editConstraint', id: 'top', offset: 20, side: 1 })
    assert.equal(find(offset, 'reference'), reference)
    assert.deepEqual(find(offset, 'moving').dimensions, [100, 100, 740])
    assertSatisfied(offset)
    const moved = apply(offset, { type: 'moveObject', id: 'moving', delta: [0, 0, 30] })
    assert.deepEqual(find(moved, 'moving').dimensions, [100, 100, 740])
    assert.deepEqual(find(moved, 'reference').center, [0, 0, 390])
    assertSatisfied(moved)
  }
})

test('a reference resize drives both dependent faces and preserves a downstream single-linked height', () => {
  const reference = box('reference', [0, 0, 360], [100, 100, 720])
  const moving = box('moving', [200, 0, 300], [100, 100, 600])
  const third = box('third', [400, 0, 0])
  let state = apply(project(reference, moving, third), add(heightLink(1)))
  state = apply(state, add(heightLink(-1)))
  state = apply(state, add(link('third-top', face('third', 2, 1), face('moving', 2, 1))))
  reject(state, { type: 'resizeObject', id: 'moving', dimensions: [100, 100, 710] }, /constrained face/)
  const grown = apply(state, { type: 'resizeObject', id: 'reference', face: face('reference', 2, 1), size: 900 })
  assert.deepEqual(find(grown, 'moving').dimensions, [100, 100, 900])
  assert.deepEqual(find(grown, 'moving').center, [200, 0, 450])
  assert.deepEqual(find(grown, 'third').dimensions, third.dimensions)
  assert.deepEqual(find(grown, 'third').center, [400, 0, 850])
  assertSatisfied(grown)
})

test('a size driven by opposite face links respects locks, positive extents, and collisions', () => {
  const reference = box('reference', [0, 0, 360], [100, 100, 720])
  const moving = box('moving', [200, 0, 420], [100, 100, 600])
  const top = apply(project(reference, moving), add(heightLink(1)))
  const lockHeight = { type: 'addFixedDimension', id: 'lock', edge: { boxId: 'moving', axis: 2, sides: [1, 1] } }
  reject(apply(top, lockHeight), add(heightLink(-1)), /Fixed Dimension/)
  reject(top, add(heightLink(-1, 720, -1)), /positive dimension/)

  const partition = box('partition', [200, 0, 50], [100, 100, 20])
  reject({ ...top, objects: [...top.objects, partition] }, add(heightLink(-1)), /Collision with partition/)

  const linked = apply(top, add(heightLink(-1)))
  const resizeReference = { type: 'resizeObject', id: 'reference', dimensions: [100, 100, 900] }
  reject(apply(linked, lockHeight), resizeReference, /Fixed Dimension/)
  const upperObstacle = box('upper obstacle', [200, 0, 780], [100, 100, 20])
  reject({ ...linked, objects: [...linked.objects, upperObstacle] }, resizeReference, /Collision with upper obstacle/)
})
