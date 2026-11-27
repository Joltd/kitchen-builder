import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { demoProject } from './domain/project'
import { Editor } from './editor/Editor'
import { initializeRapierCollisions } from './geometry/rapierCollisions'
import './styles.css'

const root = createRoot(document.getElementById('root')!)
initializeRapierCollisions().then((collisions) => {
  root.render(
    <StrictMode>
      <Editor project={demoProject} collisions={collisions} />
    </StrictMode>,
  )
}).catch((error: unknown) => {
  console.error(error)
  root.render(<p role="alert">Unable to initialize collision checks. Reload the page to try again.</p>)
})
