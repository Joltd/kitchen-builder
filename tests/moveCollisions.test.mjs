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
const { initializeRapierCollisions } = await vite.ssrLoadModule('/src/geometry/rapierCollisions.ts')
const collisions = await initializeRapierCollisions()

const box = (id, center, dimensions, orientation) => ({
  id, kind: 'box', name: id, center, dimensions, orientation,
})
const start = box('moving', [0, 0, 0], [100, 100, 100])
const partition = box('partition', [200, 0, 0], [2, 400, 400])

function move(objects, destination, force = false) {
  const project = { name: 'Collision test', objects }
  const result = applyProjectCommand(project, { type: 'moveObject', id: start.id, force, ...destination }, collisions)
  assert.equal(result.ok, true)
  return {
    objects: result.project.objects,
    center: result.project.objects[0].center,
    blockedBy: result.blockerIds ?? [],
  }
}

test('slow and fast moves stop at the nearest face of a thin obstacle', () => {
  const farPartition = box('far partition', [400, 0, 0], [2, 400, 400])
  const objects = [start, farPartition, partition]
  for (const x of [150, 100_000]) {
    const result = move(objects, { center: [x, 0, 0] })
    assert.deepEqual(result.center, [149, 0, 0])
    assert.deepEqual(result.blockedBy, ['partition'])
    assert.equal(collisions.overlappingIds(result.objects).size, 0)
  }
  assert.deepEqual(move(objects, { center: [149, 0, 0] }).blockedBy, [])
})

test('a diagonal move slides along a face and the slide is swept against other obstacles', () => {
  const stop = box('end stop', [149, 180, 0], [100, 20, 400])
  const slide = move([start, partition], { center: [350, 160, 0] })
  assert.deepEqual(slide.center, [149, 160, 0])
  assert.deepEqual(slide.blockedBy, ['partition'])

  const corner = move([start, partition, stop], { center: [350, 160, 0] })
  assert.deepEqual(corner.center, [149, 120, 0])
  assert.deepEqual(corner.blockedBy, ['partition', 'end stop'])
  assert.deepEqual(move(corner.objects, { delta: [-1, 0, 0] }).center, [148, 120, 0])
})

test('grazing an edge or moving away from a contact does not block movement', () => {
  const grazing = { ...start, center: [0, 250, 0] }
  assert.deepEqual(move([grazing, partition], { center: [350, 250, 0] }).center, [350, 250, 0])
  const touching = { ...start, center: [149, 0, 0] }
  assert.deepEqual(move([touching, partition], { delta: [-100, 0, 0] }).center, [49, 0, 0])
  assert.deepEqual(move([touching, partition], { delta: [0, 100, 0] }).center, [149, 100, 0])
})

test('forced moves cross obstacles and ordinary moves resume from the forced position', () => {
  const objects = [start, partition]
  const crossed = move(objects, { delta: [350, 0, 0] }, true)
  assert.deepEqual(crossed.center, [350, 0, 0])
  assert.deepEqual(move(crossed.objects, { delta: [-350, 0, 0] }).center, [251, 0, 0])

  const placed = move(objects, { delta: [150, 0, 0] }, true)
  assert.deepEqual(collisions.overlappingIds(placed.objects), new Set(['moving', 'partition']))
  const deeper = move(placed.objects, { delta: [300, 50, 0] })
  assert.deepEqual(deeper.center, [150, 50, 0])
  assert.deepEqual(deeper.blockedBy, ['partition'])
  assert.deepEqual(collisions.overlappingIds(deeper.objects), new Set(['moving', 'partition']))
  assert.equal(collisions.overlappingIds(move(deeper.objects, { delta: [-1, 0, 0] }).objects).size, 0)
})

test('leaving an overlap still checks the full path for new obstacles', () => {
  const stop = box('behind', [30, 0, 0], [2, 400, 400])
  const placed = move([start, partition, stop], { center: [150, 0, 0] }, true)
  const result = move(placed.objects, { center: [-500, 0, 0] })
  assert.deepEqual(result.center, [81, 0, 0])
  assert.deepEqual(result.blockedBy, ['behind'])
  assert.equal(collisions.overlappingIds(result.objects).size, 0)
})

test('quarter turns permute collision dimensions into project coordinates', () => {
  const rotated = box('rotated', [200, 0, 0], [400, 2, 400], [2, -1, 3])
  const result = move([start, rotated], { center: [350, 0, 0] })
  assert.deepEqual(result.center, [149, 0, 0])
  assert.deepEqual(result.blockedBy, ['rotated'])
})

test('moving a selection carries linked boxes on their axes and a follower can stop the whole selection', () => {
  const selected = box('selected', [0, 200, 0], [100, 100, 100])
  const follower = box('follower', [0, 400, 0], [100, 100, 100])
  const obstacle = box('obstacle', [200, 400, 0], [2, 180, 400])
  const project = {
    name: 'Group movement', objects: [start, selected, follower, obstacle],
    constraints: [{
      id: 'link', kind: 'parallelFaces', offset: 0, side: 1,
      moving: { boxId: follower.id, axis: 0, side: 1 }, reference: { boxId: selected.id, axis: 0, side: 1 },
    }],
  }
  const command = { type: 'moveGroup', ids: [start.id, selected.id], delta: [240, 30, 0] }
  const result = applyProjectCommand(project, command, collisions)
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(result.project.objects.map(({ center }) => center), [[149, 30, 0], [149, 230, 0], [149, 400, 0], [200, 400, 0]])
  assert.deepEqual(result.blockerIds, [obstacle.id])
  assert.equal(collisions.overlappingIds(result.project.objects).size, 0)

  const forced = applyProjectCommand(project, { ...command, force: true }, collisions)
  assert.equal(forced.ok, true, forced.error)
  assert.deepEqual(forced.project.objects.slice(0, 3).map(({ center }) => center), [[240, 30, 0], [240, 230, 0], [240, 400, 0]])
})
