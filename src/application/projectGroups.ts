import type { Group, Project } from '../domain/project'
import { ancestors, indexProjectTree } from '../domain/projectTree'

export function pruneEmptyGroups(project: Project): Project {
  if (!project.groups?.length) return project
  const tree = indexProjectTree(project)
  const used = new Set(project.objects.flatMap(({ id }) => ancestors(tree, id)))
  const groups = project.groups.filter(({ id }) => used.has(id))
  return groups.length === project.groups.length ? project : { ...project, groups }
}

export function groupNodes(project: Project, id: string, name: string, ids: readonly string[]) {
  const tree = indexProjectTree(project)
  if (tree.byId.has(id)) return { ok: false, error: 'An object or group already has this ID.' } as const
  if (!ids.every((id) => tree.byId.has(id))) return { ok: false, error: 'This object or group no longer exists.' } as const
  name = name.trim()
  if (!name) return { ok: false, error: 'Enter a name.' } as const

  const selected = new Set(ids)
  const roots = [...selected].map((id) => ({ id, parents: ancestors(tree, id) }))
    .filter(({ parents }) => !parents.some((parent) => selected.has(parent)))
  if (roots.length < 2) return { ok: false, error: 'Select at least two objects or groups.' } as const
  const parentId = roots[0].parents.find((parent) => roots.every(({ parents }) => parents.includes(parent)))
  const group: Group = { id, kind: 'group', name, parentId }
  const rootIds = new Set(roots.map(({ id }) => id))
  const reparent = <Node extends { id: string }>(node: Node) =>
    rootIds.has(node.id) ? { ...node, parentId: id } : node
  return { ok: true, project: pruneEmptyGroups({
    ...project,
    objects: project.objects.map(reparent),
    groups: [...(project.groups ?? []).map(reparent), group],
  }) } as const
}

export function renameNode(project: Project, id: string, name: string) {
  const node = indexProjectTree(project).byId.get(id)
  if (!node) return { ok: false, error: 'This object or group no longer exists.' } as const
  name = name.trim()
  if (!name) return { ok: false, error: 'Enter a name.' } as const
  if (node.name === name) return { ok: true, project } as const

  const next = node.kind === 'box'
    ? { ...project, objects: project.objects.map((box) => box === node ? { ...box, name } : box) }
    : { ...project, groups: project.groups!.map((group) => group === node ? { ...group, name } : group) }
  return { ok: true, project: next } as const
}
