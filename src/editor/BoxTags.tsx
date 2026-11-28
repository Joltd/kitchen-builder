import { useState } from 'react'
import type { TagCommand } from '../application/projectTags'
import type { Box, Tag } from '../domain/project'

export function BoxTags({ boxes, ids, tags, disabled, onCommand }: {
  boxes: readonly Box[]
  ids: readonly string[]
  tags: readonly Tag[]
  disabled: boolean
  onCommand: (command: TagCommand) => void
}) {
  const [name, setName] = useState('')
  const counts = new Map<string, number>()
  for (const { tagIds = [] } of boxes) {
    for (const id of tagIds) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const assigned = tags.filter(({ id }) => counts.has(id))
  const available = tags.filter(({ id }) => counts.get(id) !== boxes.length)

  return (
    <section className="measurement-section box-tags" aria-labelledby="box-tags-title">
      <h3 id="box-tags-title">Tags</h3>
      {assigned.length > 0 && (
        <ul className="box-tag-list" aria-label="Assigned tags">
          {assigned.map((tag) => (
            <li key={tag.id} className="object-actions">
              <span>
                {tag.name}
                {counts.get(tag.id) !== boxes.length && (
                  <span className="tag-coverage">{counts.get(tag.id)} of {boxes.length} boxes</span>
                )}
              </span>
              <button type="button" aria-label={`Remove ${tag.name} tag`} disabled={disabled}
                onClick={() => onCommand({ type: 'unassignTag', ids, tagId: tag.id })}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {available.length > 0 && (
        <label className="object-name">
          <span>Add existing tag</span>
          <select value="" disabled={disabled} onChange={(event) => {
            const tagId = event.target.value
            if (tagId) onCommand({ type: 'assignTag', ids, tagId })
          }}>
            <option value="" disabled>Choose a tag</option>
            {available.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
          </select>
        </label>
      )}
      <form className="object-actions add-tag" onSubmit={(event) => {
        event.preventDefault()
        if (disabled || !name.trim()) return
        const id = `tag-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`
        onCommand({ type: 'createTag', ids, id, name })
        setName('')
      }}>
        <label className="object-name">
          <span>New tag name</span>
          <input type="text" value={name} disabled={disabled} onChange={(event) => setName(event.target.value)} />
        </label>
        <button type="submit" disabled={disabled || !name.trim()}>Add tag</button>
      </form>
    </section>
  )
}
