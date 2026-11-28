import type { ProjectTreeIndex } from '../domain/projectTree'

interface ProjectTreeProps {
  tree: ProjectTreeIndex
  selectedIds: readonly string[]
  selectedSubtree: ReadonlySet<string>
  blockerIds: readonly string[]
  overlappingIds: ReadonlySet<string>
  disabled: boolean
  onSelect: (id: string, toggle: boolean) => void
}

export function ProjectTree(props: ProjectTreeProps) {
  return (
    <>
      <div className="project-name">Project</div>
      <ProjectTreeBranch {...props} />
    </>
  )
}

function ProjectTreeBranch({
  parentId, tree, selectedIds, selectedSubtree, blockerIds, overlappingIds, disabled, onSelect,
}: ProjectTreeProps & { parentId?: string }) {
  const nodes = tree.children.get(parentId)
  if (!nodes?.length) return null
  return (
    <ul className="project-objects">
      {nodes.map((node) => {
        const isGroup = node.kind === 'group'
        const overlapping = overlappingIds.has(node.id)
        const blocking = blockerIds.includes(node.id)
        return (
          <li key={node.id}>
            <button
              type="button"
              aria-pressed={selectedIds.includes(node.id)}
              data-in-selection={selectedSubtree.has(node.id)}
              data-blocking={blocking}
              data-overlapping={overlapping}
              disabled={disabled}
              onClick={(event) => onSelect(node.id, event.ctrlKey || event.metaKey)}
            >
              <span className={isGroup ? 'folder-icon' : 'box-icon'} aria-hidden="true" />
              <span className="project-node-name">{node.name}</span>
              {overlapping && <span className="collision-label">Overlap</span>}
              {blocking && <span className="collision-label">Blocking</span>}
            </button>
            {isGroup && <ProjectTreeBranch
              parentId={node.id}
              tree={tree}
              selectedIds={selectedIds}
              selectedSubtree={selectedSubtree}
              blockerIds={blockerIds}
              overlappingIds={overlappingIds}
              disabled={disabled}
              onSelect={onSelect}
            />}
          </li>
        )
      })}
    </ul>
  )
}
