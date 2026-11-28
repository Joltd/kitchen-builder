import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
})
after(() => vite.close())

const { findPlaneTarget } = await vite.ssrLoadModule('/src/application/planeTarget.ts')
const { measurePlanes } = await vite.ssrLoadModule('/src/application/planeMeasurement.ts')
const { applyProjectCommand } = await vite.ssrLoadModule('/src/application/projectCommands.ts')
const { initializeRapierCollisions } = await vite.ssrLoadModule('/src/geometry/rapierCollisions.ts')
const { boxBounds, selectionFrame } = await vite.ssrLoadModule('/src/domain/project.ts')
const collisions = await initializeRapierCollisions()

const box = (id, center, dimensions = [100, 100, 100], orientation) => ({
  id, kind: 'box', name: id, center, dimensions, orientation,
})
const project = (objects, constraints) => ({ name: 'Plane command test', objects, constraints })
const plusX = { axis: 0, side: 1 }
const findMoveToPlaneTarget = (scene, id, direction) => findPlaneTarget(scene, { type: 'moveToPlane', id, direction })
const resizeCommand = (direction = plusX) => ({ type: 'resizeToPlane', id: 'moving', direction })
const move = (scene, direction = plusX) =>
  applyProjectCommand(scene, { type: 'moveToPlane', id: 'moving', direction }, collisions)
const resize = (scene, direction) => applyProjectCommand(scene, resizeCommand(direction), collisions)

test('off-path planes align in succession, skip already aligned faces, and resolve ties by box ID', () => {
  const moving = box('moving', [550, 0, 0])
  const aligned = box('aligned', [550 + 1e-10, 800, 0])
  const near = box('near', [900, 600, 0])
  const same = box('same', [900, -600, 0])
  const scene = project([moving, aligned, same, near])
  const expected = { axis: 0, coordinate: 850, delta: 250, face: { boxId: 'near', axis: 0, side: -1 } }
  assert.deepEqual(findMoveToPlaneTarget(scene, moving.id, plusX).target, expected)
  assert.deepEqual(findMoveToPlaneTarget(project([...scene.objects].reverse()), moving.id, plusX).target, expected)

  const first = move(scene)
  assert.equal(first.ok, true)
  assert.deepEqual(first.project.objects[0].center, [800, 0, 0])
  assert.equal(findMoveToPlaneTarget(first.project, moving.id, plusX).target.delta, 100)
  const second = move(first.project)
  assert.equal(second.ok, true)
  assert.deepEqual(second.project.objects[0].center, [900, 0, 0])
  assert.deepEqual(move(second.project), { ok: false, error: 'No plane ahead' })
})

test('all six move and resize directions use rotated world bounds and local faces', () => {
  const orientation = [2, -1, 3]
  const moving = box('moving', [0, 0, 0], [80, 160, 40], orientation)
  for (const [axis, local, normal, movingHalf, sourceHalf] of [
    [0, 1, -1, 80, 30], [1, 0, 1, 40, 50], [2, 2, 1, 20, 20],
  ]) {
    for (const side of [-1, 1]) {
      const direction = { axis, side }
      const center = [1600, 1600, 1600]
      center[axis] = 600 * side
      const scene = project([moving, box('source', center, [100, 60, 40], orientation)])
      const coordinate = (600 - sourceHalf) * side
      const delta = coordinate - movingHalf * side
      assert.deepEqual(findMoveToPlaneTarget(scene, moving.id, direction).target, {
        axis, coordinate, delta, face: { boxId: 'source', axis: local, side: -side * normal },
      })
      const result = move(scene, direction)
      assert.equal(result.ok, true)
      assert.equal(result.project.objects[0].center[axis], delta)

      const enlarged = resize(scene, direction)
      assert.equal(enlarged.ok, true)
      const resizedBox = enlarged.project.objects[0]
      const { min, max } = boxBounds(resizedBox)
      assert.deepEqual(side === 1 ? [min[axis], max[axis]] : [max[axis], min[axis]], [-movingHalf * side, coordinate])
      assert.equal(resizedBox.dimensions[local], moving.dimensions[local] + Math.abs(delta))
      for (const other of [0, 1, 2].filter((other) => other !== local)) {
        assert.equal(resizedBox.dimensions[other], moving.dimensions[other])
      }
    }
  }
})

test('move and resize reach coordinate zero from either side on every project axis', () => {
  for (const axis of [0, 1, 2]) {
    for (const side of [-1, 1]) {
      const direction = { axis, side }
      const center = [300, 300, 300]
      center[axis] = -300 * side
      const moving = box('moving', center, [80, 160, 40], [2, -1, 3])
      const scene = project([moving])
      const leading = side === 1 ? 'max' : 'min'
      const opposite = side === 1 ? 'min' : 'max'
      const before = boxBounds(moving)
      const target = { axis, coordinate: 0, delta: -before[leading][axis] }
      assert.deepEqual(findMoveToPlaneTarget(scene, moving.id, direction).target, target)
      assert.deepEqual(findPlaneTarget(scene, resizeCommand(direction)).target, target)

      const moved = move(scene, direction)
      assert.equal(moved.ok, true)
      assert.equal(boxBounds(moved.project.objects[0])[leading][axis], 0)
      assert.deepEqual(move(moved.project, direction), { ok: false, error: 'No plane ahead' })

      const resized = resize(scene, direction)
      assert.equal(resized.ok, true)
      const after = boxBounds(resized.project.objects[0])
      assert.equal(after[leading][axis], 0)
      assert.equal(after[opposite][axis], before[opposite][axis])
    }
  }
})

test('coordinate zero competes with object faces and is skipped when already aligned', () => {
  const moving = box('moving', [-250, 0, 0])
  const near = box('near', [-100, 300, 0])
  const coplanar = box('coplanar', [50, 300, 0])
  const far = box('far', [250, 300, 0])
  assert.equal(findMoveToPlaneTarget(project([moving, far, near]), moving.id, plusX).target.face.boxId, near.id)
  assert.equal(findMoveToPlaneTarget(project([moving, far, coplanar]), moving.id, plusX).target.face.boxId, coplanar.id)

  const first = move(project([moving, far]))
  assert.equal(first.ok, true)
  assert.equal(boxBounds(first.project.objects[0]).max[0], 0)
  assert.equal(findMoveToPlaneTarget(first.project, moving.id, plusX).target.face.boxId, far.id)

  const almostAligned = box('moving', [-50 - 1e-10, 0, 0])
  assert.equal(findMoveToPlaneTarget(project([almostAligned, far]), moving.id, plusX).target.face.boxId, far.id)
})

test('hidden bodies are skipped as plane targets and still block movement', () => {
  const moving = box('moving', [0, 0, 0])
  const hidden = { ...box('hidden', [300, 0, 0]), hidden: true }
  const visible = box('visible', [600, 400, 0])
  const scene = project([moving, hidden, visible])
  assert.equal(findMoveToPlaneTarget(scene, moving.id, plusX).target.face.boxId, visible.id)
  const result = move(scene)
  assert.equal(result.ok, true)
  assert.deepEqual(result.blockerIds, [hidden.id])
  assert.deepEqual(result.project.objects[0].center, [200, 0, 0])
})

test('axis-linked followers are excluded as targets and their first collision limits the whole move', () => {
  const moving = box('moving', [550, 0, 0])
  const follower = box('follower', [800, 400, 0])
  const source = box('source', [900, -300, 0])
  const obstacle = box('obstacle', [980, 400, 0])
  const link = {
    id: 'x-link', kind: 'parallelFaces',
    moving: { boxId: follower.id, axis: 0, side: 1 },
    reference: { boxId: moving.id, axis: 0, side: 1 },
    offset: 250, side: 1,
  }
  const scene = project([moving, follower, source, obstacle], [link])
  assert.equal(findMoveToPlaneTarget(scene, moving.id, plusX).target.face.boxId, source.id)

  const blocked = move(scene)
  assert.equal(blocked.ok, true)
  assert.deepEqual(blocked.project.objects.map(({ center }) => center[0]), [630, 880, 900, 980])
  assert.deepEqual(blocked.blockerIds, [obstacle.id])
  assert.match(blocked.notice, /Collision with obstacle/)
  assert.equal(collisions.overlappingIds(blocked.project.objects).size, 0)

  const clear = move(project([moving, follower, source], [link]))
  assert.equal(clear.ok, true)
  assert.deepEqual(clear.project.objects.map(({ center }) => center[0]), [800, 1050, 900])
})

test('a box linked only on another axis remains a valid target', () => {
  const moving = box('moving', [550, 0, 0])
  const source = box('source', [750, 300, 0])
  const scene = project([moving, source], [{
    id: 'y-link', kind: 'parallelFaces',
    moving: { boxId: source.id, axis: 1, side: 1 },
    reference: { boxId: moving.id, axis: 1, side: 1 },
    offset: 300, side: 1,
  }])
  assert.equal(findMoveToPlaneTarget(scene, moving.id, plusX).target.face.boxId, source.id)
  const result = move(scene)
  assert.equal(result.ok, true)
  assert.deepEqual(result.project.objects.map(({ center }) => center), [[650, 0, 0], source.center])
})

test('one-sided growth reaches successive off-path planes and keeps the opposite face fixed', () => {
  const moving = box('moving', [550, 0, 0])
  const source = box('source', [900, 600, 0])
  const scene = project([moving, source])
  assert.equal(findPlaneTarget(scene, resizeCommand()).target.delta, 250)
  const first = resize(scene)
  assert.equal(first.ok, true)
  assert.deepEqual(first.project.objects[0].center, [675, 0, 0])
  assert.deepEqual(first.project.objects[0].dimensions, [350, 100, 100])
  assert.equal(first.project.objects[1], source)
  const second = resize(first.project)
  assert.equal(second.ok, true)
  assert.equal(boxBounds(second.project.objects[0]).min[0], 500)
  assert.equal(boxBounds(second.project.objects[0]).max[0], 950)
  assert.deepEqual(resize(second.project), { ok: false, error: 'No plane ahead' })
})

test('growth skips followers of the growing face and stops when a follower hits an obstacle', () => {
  const moving = box('moving', [550, 0, 0])
  const follower = box('follower', [800, 400, 0])
  const dependent = box('dependent', [710, 800, 0])
  const source = box('source', [900, -300, 0])
  const obstacle = box('obstacle', [980, 400, 0])
  const link = (moving, reference, face, offset, side) => ({
    id: moving.id, kind: 'parallelFaces',
    moving: { boxId: moving.id, axis: 0, side: face },
    reference: { boxId: reference.id, axis: 0, side: face },
    offset, side,
  })
  const constraints = [
    link(follower, moving, 1, 250, 1),
    link(dependent, follower, 1, 90, -1),
    link(source, moving, -1, 350, -1),
  ]
  const scene = project([moving, follower, dependent, source, obstacle], constraints)
  assert.equal(findPlaneTarget(scene, resizeCommand()).target.face.boxId, source.id)

  const blocked = resize(scene)
  assert.equal(blocked.ok, true)
  assert.deepEqual(blocked.project.objects.map(({ center }) => center[0]), [590, 880, 790, 900, 980])
  assert.deepEqual(blocked.blockerIds, [obstacle.id])
  assert.match(blocked.notice, /Collision with obstacle/)
  assert.equal(boxBounds(blocked.project.objects[0]).min[0], 500)
  assert.equal(boxBounds(blocked.project.objects[0]).max[0], 680)
  assert.equal(collisions.overlappingIds(blocked.project.objects).size, 0)
})

test('touching the target face is allowed and the next resize cannot grow through it', () => {
  const moving = box('moving', [550, 0, 0])
  const obstacle = box('obstacle', [900, 0, 0])
  const first = resize(project([moving, obstacle]))
  assert.equal(first.ok, true)
  assert.equal(first.blockerIds, undefined)
  assert.equal(boxBounds(first.project.objects[0]).max[0], 850)
  const blocked = resize(first.project)
  assert.equal(blocked.ok, true)
  assert.equal(blocked.project.objects, first.project.objects)
  assert.deepEqual(blocked.blockerIds, [obstacle.id])
})

test('fixed dimensions follow box rotation and a constrained growing face cannot leave its reference', () => {
  const moving = box('moving', [550, 0, 0], [60, 100, 80], [2, -1, 3])
  const source = box('source', [900, 600, 0])
  const locked = project([moving, source], [{
    id: 'lock', kind: 'fixedDimension', size: 100, edge: { boxId: moving.id, axis: 1, sides: [1, 1] },
  }])
  assert.deepEqual(findPlaneTarget(locked, resizeCommand()), { error: 'Local Y is fixed at 100 mm.' })
  assert.deepEqual(resize(locked), { ok: false, error: 'Local Y is fixed at 100 mm.' })
  assert.equal(move(locked).ok, true)

  const reference = box('reference', [550, 300, 0])
  const linked = project([moving, reference, source], [{
    id: 'anchor', kind: 'parallelFaces',
    moving: { boxId: moving.id, axis: 1, side: -1 },
    reference: { boxId: reference.id, axis: 0, side: 1 },
    offset: 0, side: 1,
  }])
  const blocked = resize(linked)
  assert.equal(blocked.ok, false)
  assert.match(blocked.error, /constrained face/)
})

test('move to plane uses nested selection bounds and skips linked boxes that move with the selection', () => {
  const first = { ...box('first', [0, 0, 0]), parentId: 'inner' }
  const second = { ...box('second', [140, 0, 0], [100, 120, 100], [2, -1, 3]), parentId: 'outer' }
  const follower = box('follower', [300, 350, 0])
  const source = box('source', [500, -350, 0])
  const scene = {
    ...project([first, second, follower, source], [{
      id: 'link', kind: 'parallelFaces',
      moving: { boxId: follower.id, ...plusX }, reference: { boxId: first.id, ...plusX }, offset: 300, side: 1,
    }]),
    groups: [
      { id: 'outer', kind: 'group', name: 'Outer' },
      { id: 'inner', kind: 'group', name: 'Inner', parentId: 'outer' },
    ],
  }
  const command = { type: 'moveToPlane', ids: ['outer', 'first'], direction: plusX }
  const { target } = findPlaneTarget(scene, command)
  assert.equal(target.face.boxId, source.id)
  assert.equal(target.delta, 250)
  assert.deepEqual(findPlaneTarget(scene, { type: 'moveToPlane', id: 'outer', direction: plusX }).target, target)
  const moved = applyProjectCommand(scene, command, collisions)
  assert.equal(moved.ok, true)
  assert.deepEqual(moved.project.objects.map(({ center }) => center[0]), [250, 390, 550, 500])

  const obstacle = box('obstacle', [520, 350, 0])
  const blocked = applyProjectCommand({ ...scene, objects: [...scene.objects, obstacle] }, command, collisions)
  assert.equal(blocked.ok, true)
  assert.deepEqual(blocked.blockerIds, [obstacle.id])
  assert.deepEqual(blocked.project.objects.map(({ center }) => center[0]), [120, 260, 420, 500, 520])
})

test('resize to a Space plane grows a selection with the opposite bound and locked width preserved', () => {
  const first = box('first', [0, 0, 0])
  const second = box('second', [100, 0, 0])
  const space = { ...box('space', [0, 0, 0], [700, 300, 300]), kind: 'spaceBox' }
  const scene = project([first, second, space], [{
    id: 'lock', kind: 'fixedDimension', size: 100, edge: { boxId: first.id, axis: 0, sides: [1, 1] },
  }])
  const command = { type: 'resizeToPlane', ids: [first.id, second.id], direction: plusX }
  assert.equal(findPlaneTarget(scene, command).target.face.boxId, space.id)
  const resized = applyProjectCommand(scene, command, collisions)
  assert.equal(resized.ok, true)
  const [resizedFirst, resizedSecond, unchangedSpace] = resized.project.objects
  const frame = selectionFrame([resizedFirst, resizedSecond])
  assert.equal(frame.min[0], -50)
  assert.equal(frame.max[0], 350)
  assert.equal(resizedFirst.dimensions[0], 100)
  assert.equal(boxBounds(resizedFirst).max[0], boxBounds(resizedSecond).min[0])
  assert.equal(unchangedSpace, space)
})

test('ruler measures project planes including rotated faces, opposite faces and distinct coplanar faces', () => {
  const first = box('first', [0, 0, 0])
  const space = { ...box('space', [200, 400, 300], [80, 150, 100], [2, -1, 3]), kind: 'spaceBox' }
  assert.deepEqual(measurePlanes(first, plusX, space, { axis: 1, side: 1 }), {
    distance: 75, start: [50, 0, 0], end: [125, 0, 0], reference: [125, 400, 300],
  })
  assert.equal(measurePlanes(first, plusX, first, { axis: 0, side: -1 }).distance, 100)
  assert.equal(measurePlanes(first, plusX, box('coplanar', [100, 300, 0]), { axis: 0, side: -1 }).distance, 0)
  assert.equal(measurePlanes(first, plusX, first, plusX), undefined)
  assert.equal(measurePlanes(first, plusX, space, { axis: 0, side: 1 }), undefined)
})
