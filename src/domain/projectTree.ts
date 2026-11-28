import type { Project, ProjectNode } from './project'

export function indexProjectTree({ objects, groups = [] }: Pick<Project, 'objects' | 'groups'>) {
  const byId = new Map<string, ProjectNode>()
  const children = new Map<string | undefined, ProjectNode[]>()
  for (const node of [...objects, ...groups]) {
    byId.set(node.id, node)
    const siblings = children.get(node.parentId)
    if (siblings) siblings.push(node)
    else children.set(node.parentId, [node])
  }
  return { byId, children }
}

export type ProjectTreeIndex = ReturnType<typeof indexProjectTree>

export function visibleNodeIds(tree: ProjectTreeIndex) {
  const visible = new Set<string>()
  for (const node of tree.byId.values()) {
    if (node.kind === 'group' || node.hidden) continue
    let current: ProjectNode | undefined = node
    while (current && !visible.has(current.id)) {
      visible.add(current.id)
      current = current.parentId === undefined ? undefined : tree.byId.get(current.parentId)
    }
  }
  return visible
}

export function ancestors(tree: ProjectTreeIndex, id: string) {
  const ids: string[] = []
  let parentId = tree.byId.get(id)?.parentId
  while (parentId !== undefined && !ids.includes(parentId)) {
    ids.push(parentId)
    parentId = tree.byId.get(parentId)?.parentId
  }
  return ids
}

export function subtreeIds(tree: ProjectTreeIndex, roots: readonly string[]) {
  const ids = new Set<string>()
  const pending = [...roots]
  while (pending.length) {
    const id = pending.pop()!
    if (ids.has(id) || !tree.byId.has(id)) continue
    ids.add(id)
    for (const child of tree.children.get(id) ?? []) pending.push(child.id)
  }
  return ids
}
