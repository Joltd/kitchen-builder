import { useState } from 'react'
import type { Tag } from '../domain/project'
import type { ProjectTreeIndex } from '../domain/projectTree'

interface ProjectTreeProps {
  tree: ProjectTreeIndex
  selectedIds: readonly string[]
  selectedSubtree: ReadonlySet<string>
  visibleIds: ReadonlySet<string>
  blockerIds: readonly string[]
  overlappingIds: ReadonlySet<string>
  outsideIds: ReadonlySet<string>
  disabled: boolean
  onSelect: (id: string, toggle: boolean) => void
  onSetVisibility: (id: string, visible: boolean) => void
}

export function ProjectTree({ tags, selectedTagId, onSelectTag, ...props }: ProjectTreeProps & {
  tags: readonly Tag[]
  selectedTagId: string | null
  onSelectTag: (id: string) => void
}) {
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [spacesExpanded, setSpacesExpanded] = useState(true)
  const [tagsExpanded, setTagsExpanded] = useState(true)

  function toggleGroup(id: string) {
    setCollapsedGroups((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  const branchProps = { ...props, collapsedGroups, toggleGroup }
  return (
    <>
      <div className="project-name">Project</div>
      <ProjectTreeBranch {...branchProps} />
      <button type="button" className="project-name tree-section-toggle space-branch" aria-expanded={spacesExpanded}
        onClick={() => setSpacesExpanded((expanded) => !expanded)}>
        <span className="tree-chevron" aria-hidden="true" />
        <span className="folder-icon" aria-hidden="true" />
        Spaces
      </button>
      {spacesExpanded && <ProjectTreeBranch {...branchProps} spaces />}
      <button type="button" className="project-name tree-section-toggle" aria-expanded={tagsExpanded}
        onClick={() => setTagsExpanded((expanded) => !expanded)}>
        <span className="tree-chevron" aria-hidden="true" />
        <span className="tag-icon" aria-hidden="true" />
        Tags
      </button>
      {tagsExpanded && tags.length > 0 && (
        <ul className="project-objects" aria-label="Tags">
          {tags.map((tag) => (
            <li key={tag.id}>
              <button type="button" aria-pressed={tag.id === selectedTagId} disabled={props.disabled}
                onClick={() => onSelectTag(tag.id)}>
                <span className="tag-icon" aria-hidden="true" />
                <span className="project-node-name">{tag.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function ProjectTreeBranch(props: ProjectTreeProps & {
  parentId?: string
  spaces?: boolean
  collapsedGroups: ReadonlySet<string>
  toggleGroup: (id: string) => void
}) {
  const { parentId, spaces = false, tree, selectedIds, selectedSubtree, visibleIds, blockerIds, overlappingIds, outsideIds,
    disabled, onSelect, onSetVisibility, collapsedGroups, toggleGroup } = props
  const nodes = tree.children.get(parentId)?.filter(({ kind }) => (kind === 'spaceBox') === spaces)
  if (!nodes?.length) return null
  return (
    <ul className="project-objects">
      {nodes.map((node) => {
        const isGroup = node.kind === 'group'
        const expanded = !collapsedGroups.has(node.id)
        const overlapping = overlappingIds.has(node.id)
        const outside = outsideIds.has(node.id)
        const blocking = blockerIds.includes(node.id)
        const visible = visibleIds.has(node.id)
        const visibilityLabel = `${visible ? 'Hide' : 'Show'} ${node.name}`
        return (
          <li key={node.id}>
            <div className="project-node-row" data-hidden={!visible}>
              {isGroup && (
                <button type="button" className="tree-toggle" aria-expanded={expanded} aria-label={node.name}
                  onClick={() => toggleGroup(node.id)}>
                  <span className="tree-chevron" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                aria-pressed={selectedIds.includes(node.id)}
                data-in-selection={selectedSubtree.has(node.id)}
                data-blocking={blocking}
                data-overlapping={overlapping}
                data-outside={outside}
                disabled={disabled}
                onClick={(event) => onSelect(node.id, event.ctrlKey || event.metaKey)}
              >
                <span className={isGroup ? 'folder-icon' : spaces ? 'space-box-icon' : 'box-icon'} aria-hidden="true" />
                <span className="project-node-name">{node.name}</span>
                {overlapping && <span className="collision-label">Overlap</span>}
                {outside && <span className="collision-label">Outside Space</span>}
                {blocking && <span className="collision-label">Blocking</span>}
              </button>
              <button type="button" className="tree-visibility" aria-label={visibilityLabel} title={visibilityLabel}
                disabled={disabled} onClick={() => onSetVisibility(node.id, !visible)}>
                <span className="visibility-icon" aria-hidden="true" />
              </button>
            </div>
            {isGroup && expanded && <ProjectTreeBranch {...props} parentId={node.id} />}
          </li>
        )
      })}
    </ul>
  )
}
