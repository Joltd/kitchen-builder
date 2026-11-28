import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
})
after(() => vite.close())

const { parseProjectFile, serializeProject } = await vite.ssrLoadModule('/src/application/projectFile.ts')
const project = {
  name: 'Кухня',
  objects: [
    { id: 'a', kind: 'box', name: 'Левая панель', parentId: 'inner', center: [200, 500, 300],
      dimensions: [100, 20, 600], orientation: [2, -1, 3] },
    { id: 'b', kind: 'box', name: 'Right panel', parentId: 'outer', center: [700, 500, 300],
      dimensions: [100, 20, 600] },
  ],
  groups: [
    { id: 'inner', kind: 'group', name: 'Inner', parentId: 'outer' },
    { id: 'outer', kind: 'group', name: 'Outer' },
  ],
  constraints: [
    { id: 'parallel', kind: 'parallelFaces', moving: { boxId: 'a', axis: 2, side: 1 },
      reference: { boxId: 'b', axis: 2, side: 1 }, side: 1, offset: 0 },
    { id: 'fixed', kind: 'fixedDimension', edge: { boxId: 'a', axis: 1, sides: [1, -1] }, size: 20 },
    { id: 'legacy', kind: 'fixedDimension', face: { boxId: 'b', axis: 2, side: 1 }, size: 600 },
  ],
}

test('project files round-trip Unicode names, IDs, geometry, nested groups and all constraints', () => {
  const contents = serializeProject(project)
  const saved = JSON.parse(contents)
  assert.equal(saved.format, 'kitchen-builder')
  assert.equal(saved.version, 1)
  assert.deepEqual(parseProjectFile(contents), { ok: true, project })
  const empty = { name: 'Project', objects: [] }
  assert.deepEqual(parseProjectFile(serializeProject(empty)), { ok: true, project: empty })
})

test('opening rejects invalid JSON, unrelated files and unsupported versions', () => {
  const saved = JSON.parse(serializeProject(project))
  assert.match(parseProjectFile('{').error, /valid JSON/)
  assert.match(parseProjectFile(JSON.stringify(project)).error, /Kitchen Builder project/)
  assert.match(parseProjectFile(JSON.stringify({ ...saved, version: 5 })).error, /version is unsupported/)
})

test('version 4 preserves hidden boxes alongside tags and validates visibility values', () => {
  const hidden = {
    ...project,
    tags: [{ id: 'panel', name: 'Panel' }],
    objects: [{ ...project.objects[0], hidden: true, tagIds: ['panel'] }, project.objects[1]],
  }
  const contents = serializeProject(hidden)
  const saved = JSON.parse(contents)
  assert.equal(saved.version, 4)
  assert.deepEqual(parseProjectFile(contents), { ok: true, project: hidden })
  assert.match(parseProjectFile(JSON.stringify({ ...saved, version: 3 })).error, /Visibility requires/)
  saved.project.objects[0].hidden = 'false'
  assert.match(parseProjectFile(JSON.stringify(saved)).error, /invalid box data/)
})

test('version 3 preserves shared and unused tags and rejects invalid assignments', () => {
  const tagged = {
    ...project,
    tags: [{ id: 'oak', name: 'Дуб' }, { id: 'panel', name: 'Panel' }, { id: 'unused', name: 'Unused' }],
    objects: [
      { ...project.objects[0], tagIds: ['oak', 'panel'] },
      project.objects[1],
      { id: 'space', name: 'Room', kind: 'spaceBox', center: [0, 0, 0], dimensions: [2000, 2000, 2000], tagIds: ['oak'] },
    ],
  }
  const contents = serializeProject(tagged)
  assert.equal(JSON.parse(contents).version, 3)
  assert.deepEqual(parseProjectFile(contents), { ok: true, project: tagged })
  const withChange = (change) => {
    const file = JSON.parse(contents)
    change(file.project)
    return parseProjectFile(JSON.stringify(file)).error
  }
  assert.match(withChange(({ objects }) => { objects[0].tagIds = 'oak' }), /invalid references to tags/)
  assert.match(withChange(({ objects }) => { objects[0].tagIds.push('missing') }), /invalid references to tags/)
  assert.match(withChange(({ objects }) => { objects[0].tagIds.push('oak') }), /invalid references to tags/)
  assert.match(withChange(({ tags }) => { tags[1].id = 'oak' }), /duplicate tag/)
  assert.match(withChange(({ tags }) => { tags[1].name = ' ДУБ ' }), /duplicate tag/)
})

test('opening rejects invalid geometry, duplicate or cyclic tree nodes, and broken constraints', () => {
  const saved = serializeProject(project)
  const withChange = (change) => {
    const file = JSON.parse(saved)
    change(file.project)
    const result = parseProjectFile(JSON.stringify(file))
    assert.equal(result.ok, false)
    return result.error
  }
  assert.match(withChange(({ objects }) => { objects[0].dimensions[0] = 0 }), /invalid box/)
  assert.match(withChange(({ objects }) => { objects[0].orientation = [-1, 2, 3] }), /invalid box/)
  assert.match(withChange(({ objects }) => { objects[0].parentId = 'missing' }), /invalid group hierarchy/)
  assert.match(withChange(({ groups }) => { groups[1].parentId = 'inner' }), /invalid group hierarchy/)
  assert.match(withChange(({ groups }) => { groups[0].id = 'a' }), /duplicate IDs/)
  assert.match(withChange(({ constraints }) => { constraints[0].reference.boxId = 'outer' }), /two different boxes/)
  assert.match(withChange(({ constraints }) => { constraints[1].size = 25 }), /invalid Fixed Dimension/)
})
