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
const { outsideSpaceIds } = await vite.ssrLoadModule('/src/application/spacePlacement.ts')
const { findPlaneTarget } = await vite.ssrLoadModule('/src/application/planeTarget.ts')
const { parseProjectFile, serializeProject } = await vite.ssrLoadModule('/src/application/projectFile.ts')
const { initializeRapierCollisions } = await vite.ssrLoadModule('/src/geometry/rapierCollisions.ts')
const collisions = await initializeRapierCollisions()

const box = (id, center, dimensions = [20, 20, 20]) => ({ kind: 'box', id, name: id, center, dimensions })
const space = (id, center, dimensions = [100, 100, 100]) => ({ ...box(id, center, dimensions), kind: 'spaceBox' })
const project = (...objects) => ({ name: 'Space test', objects })
const apply = (scene, command) => applyProjectCommand(scene, command, collisions)
const move = (scene, center, force = false, id = 'item') => apply(scene, { type: 'moveObject', id, center, force })
const xPlus = { axis: 0, side: 1 }

test('furniture crosses touching and overlapping components and stops at the outer face', () => {
  for (const center of [100, 75]) {
    const scene = project(box('item', [0, 0, 0]), space('a', [0, 0, 0]), space('b', [center, 0, 0]))
    const result = move(scene, [200, 0, 0])
    assert.equal(result.ok, true)
    assert.ok(Math.abs(result.project.objects[0].center[0] - (center + 40)) < 1e-8)
    assert.deepEqual(result.project.objects[0].center.slice(1), [0, 0])
    assert.match(result.notice, /Space boundary/)
    assert.equal(outsideSpaceIds(result.project.objects).size, 0)
  }
})

test('a fast move cannot cross even a narrow gap and a corner cutout requires full-volume coverage', () => {
  const gapped = project(box('item', [0, 0, 0]), space('a', [0, 0, 0]), space('b', [100.1, 0, 0]))
  assert.deepEqual(move(gapped, [100, 0, 0]).project.objects[0].center, [40, 0, 0])

  const elbow = project(box('item', [0, 0, 0]), space('a', [0, 0, 0]), space('b', [100, 35, 0], [100, 30, 100]))
  const stop = move(elbow, [100, 0, 0])
  assert.deepEqual(stop.project.objects[0].center, [40, 0, 0])
  const aligned = move(stop.project, [40, 35, 0]).project
  assert.deepEqual(move(aligned, [100, 35, 0]).project.objects[0].center, [100, 35, 0])
})

test('Shift crosses Space boundaries and normal movement can return the box, then stops again', () => {
  const scene = project(box('item', [0, 0, 0]), space('a', [0, 0, 0]))
  const forced = move(scene, [80, 0, 0], true).project
  assert.deepEqual([...outsideSpaceIds(forced.objects)], ['item'])
  const returned = move(forced, [-80, 0, 0]).project
  assert.deepEqual(returned.objects[0].center, [-40, 0, 0])
  assert.equal(outsideSpaceIds(returned.objects).size, 0)

  const edited = move(scene, [100, 0, 0], false, 'a').project
  assert.deepEqual(edited.objects[0], scene.objects[0])
  assert.deepEqual([...outsideSpaceIds(edited.objects)], ['item'])
  const removed = apply(edited, { type: 'removeObject', id: 'a' }).project
  assert.deepEqual(move(removed, [150, 0, 0]).project.objects[0].center, [150, 0, 0])
})

test('Space component faces are plane targets and active Space boundaries limit further edits', () => {
  const scene = project(box('item', [0, 0, 0]), space('a', [0, 0, 0]), space('b', [75, 0, 0]))
  const command = { type: 'moveToPlane', id: 'item', direction: xPlus }
  assert.deepEqual(findPlaneTarget(scene, command).target.face, { boxId: 'b', axis: 0, side: -1 })
  const aligned = apply(scene, command)
  assert.equal(aligned.project.objects[0].center[0], 15)
  const resize = apply(scene, { ...command, type: 'resizeToPlane' })
  assert.equal(resize.project.objects[0].dimensions[0], 35)
  const stretched = apply(scene, { type: 'resizeObject', id: 'item', face: xPlus, size: 200 })
  assert.equal(stretched.project.objects[0].dimensions[0], 135)
  assert.match(stretched.notice, /Space boundary/)
  assert.equal(apply(scene, { type: 'resizeObject', id: 'item', dimensions: [200, 20, 20] }).ok, false)
})

test('the whole furniture selection stops at Space and a rotation outside the volume is rejected', () => {
  const first = box('first', [-25, -20, 0])
  const second = box('second', [0, 20, 0])
  const scene = project(first, second, space('a', [0, 0, 0]))
  const ids = ['first', 'second']
  const moved = apply(scene, { type: 'moveGroup', ids, delta: [100, 0, 0] })
  assert.deepEqual(moved.project.objects.slice(0, 2).map(({ center }) => center[0]), [15, 40])
  const stretched = apply(scene, { type: 'resizeGroup', ids, face: xPlus, size: 150 })
  assert.match(stretched.notice, /Space boundary/)
  assert.equal(outsideSpaceIds(stretched.project.objects).size, 0)
  const rotation = project(box('item', [0, 0, 0], [80, 20, 20]), space('a', [0, 0, 0], [100, 30, 100]))
  assert.match(apply(rotation, { type: 'rotateObject', id: 'item', axis: 2 }).error, /Space boundary/)
})

test('Parallel Faces anchors furniture to Space and changing Space carries the furniture', () => {
  const scene = project(box('item', [0, 0, 0]), space('a', [0, 0, 0]))
  const linked = apply(scene, { type: 'addConstraint', constraint: {
    id: 'link', kind: 'parallelFaces', moving: { ...xPlus, boxId: 'item' },
    reference: { ...xPlus, boxId: 'a' }, offset: 0, side: 1,
  } })
  assert.equal(linked.ok, true)
  assert.equal(linked.project.objects[0].center[0], 40)
  const held = move(linked.project, [20, 20, 0], true)
  assert.deepEqual(held.project.objects[0].center, [40, 20, 0])
  assert.equal(held.project.objects[1].center[0], 0)
  const movedSpace = move(held.project, [50, 0, 0], false, 'a')
  assert.deepEqual(movedSpace.project.objects[0].center, [90, 20, 0])
  const resizedSpace = apply(movedSpace.project, { type: 'resizeObject', id: 'a', face: xPlus, size: 80 })
  assert.equal(resizedSpace.ok, true)
  assert.deepEqual(resizedSpace.project.objects[0].center, [70, 20, 0])
  const contents = serializeProject(resizedSpace.project)
  assert.equal(JSON.parse(contents).version, 2)
  assert.deepEqual(parseProjectFile(contents), { ok: true, project: resizedSpace.project })
})

test('adding and pasting use a fitting position and Space boxes retain their kind through copy', () => {
  const scene = project(space('a', [0, 0, 0], [610, 1120, 720]))
  const add = apply(scene, { type: 'addBox', id: 'item', name: 'Item' })
  assert.equal(add.ok, true)
  const clipboard = copyBoxes(add.project, ['item'])
  const paste = apply(add.project, { type: 'pasteBoxes', clipboard, boxIds: ['copy'], constraintIds: [] })
  assert.equal(paste.ok, true)
  assert.equal(outsideSpaceIds(paste.project.objects).size, 0)
  assert.equal(apply(paste.project, { type: 'addBox', id: 'extra', name: 'Extra' }).ok, false)
  const addedSpace = apply(paste.project, { type: 'addSpaceBox', id: 'b', name: 'Space B' })
  assert.equal(addedSpace.project.objects.at(-1).kind, 'spaceBox')
  const copy = apply(addedSpace.project, {
    type: 'pasteBoxes', clipboard: copyBoxes(addedSpace.project, ['b']), boxIds: ['c'], constraintIds: [],
  })
  assert.equal(copy.project.objects.at(-1).kind, 'spaceBox')
})
