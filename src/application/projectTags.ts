import { tagNameKey } from '../domain/project'
import type { Box, Project, Tag } from '../domain/project'
import { indexProjectTree, subtreeIds } from '../domain/projectTree'

type TagTargets = { boxId: string } | { ids: readonly string[] }

export type TagCommand =
  | (TagTargets & { type: 'createTag'; id: string; name: string })
  | (TagTargets & { type: 'assignTag' | 'unassignTag'; tagId: string })
  | { type: 'renameTag'; id: string; name: string }

export function editTags(project: Project, command: TagCommand) {
  const tags = project.tags ?? []
  if (command.type === 'renameTag') {
    const tag = tags.find(({ id }) => id === command.id)
    if (!tag) return { ok: false, error: 'This tag no longer exists.' } as const
    const name = command.name.trim()
    if (!name) return { ok: false, error: 'Enter a tag name.' } as const
    if (tag.name === name) return { ok: true, project } as const
    if (tags.some((other) => other !== tag && tagNameKey(other.name) === tagNameKey(name))) {
      return { ok: false, error: 'A tag already has this name.' } as const
    }
    return { ok: true, project: { ...project, tags: tags.map((other) => other === tag ? { ...tag, name } : other) } } as const
  }

  const tree = indexProjectTree(project)
  const roots = 'boxId' in command ? [command.boxId] : command.ids
  if (!roots.every((id) => tree.byId.has(id)) ||
    ('boxId' in command && tree.byId.get(command.boxId)?.kind === 'group')) {
    return { ok: false, error: 'A selected object or group no longer exists.' } as const
  }
  const selected = subtreeIds(tree, roots)
  let nextTags = project.tags
  let tagId: string
  if (command.type === 'createTag') {
    const name = command.name.trim()
    if (!name) return { ok: false, error: 'Enter a tag name.' } as const
    const existing = tags.find((tag) => tagNameKey(tag.name) === tagNameKey(name))
    tagId = existing?.id ?? command.id
    if (!existing) {
      if (!tagId || tags.some(({ id }) => id === tagId)) {
        return { ok: false, error: 'Creating a tag requires a new ID.' } as const
      }
      nextTags = [...tags, { id: tagId, name }]
    }
  } else {
    tagId = command.tagId
    if (!tags.some(({ id }) => id === tagId)) return { ok: false, error: 'This tag no longer exists.' } as const
  }

  const assign = command.type !== 'unassignTag'
  const objects = project.objects.map((box) => {
    const assigned = box.tagIds ?? []
    if (!selected.has(box.id) || assigned.includes(tagId) === assign) return box
    const tagIds = assign ? [...assigned, tagId] : assigned.filter((id) => id !== tagId)
    return { ...box, tagIds }
  })
  if (objects.every((box, index) => box === project.objects[index])) return { ok: true, project } as const
  return { ok: true, project: { ...project, tags: nextTags, objects } } as const
}

export function tagsForBoxes(project: Project, boxes: readonly Box[]) {
  const ids = new Set(boxes.flatMap(({ tagIds }) => tagIds ?? []))
  return project.tags?.filter(({ id }) => ids.has(id))
}

export function importTags(existing: Project['tags'], incoming: readonly Tag[], boxes: readonly Box[]) {
  const tags = [...(existing ?? [])]
  const ids = new Map(tags.map((tag) => [tag.id, tag]))
  const names = new Map(tags.map((tag) => [tagNameKey(tag.name), tag]))
  const remapped = new Map<string, string>()
  for (const tag of incoming) {
    const name = tagNameKey(tag.name)
    const match = ids.get(tag.id) ?? names.get(name)
    if (!match) {
      tags.push(tag)
      ids.set(tag.id, tag)
      names.set(name, tag)
    }
    remapped.set(tag.id, match?.id ?? tag.id)
  }
  if (boxes.some(({ tagIds }) => tagIds?.some((id) => !remapped.has(id)))) return null
  return { tags: tags.length === (existing?.length ?? 0) ? existing : tags, remapped }
}
