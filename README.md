# Kitchen Builder

Kitchen Builder — браузерный 3D-редактор для проектирования кухонь и корпусной мебели. В нём можно собрать предмет из прямоугольных деталей или расставить мебель в помещении, указать точные размеры в миллиметрах и задать правила, по которым детали сохраняют взаимное положение.

## Local development

Use Node.js 20.19+ on the 20.x release line, or Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. The editor opens with an empty **Project** tree. In Perspective, drag to orbit, right-drag to pan, and scroll to zoom. In Front, Top, and Side, drag to pan and scroll to zoom.

Use **Save** to write the current project to a JSON file. Your browser offers a save dialog when available or downloads `kitchen-builder.json`. Use **Open** to choose a project file from your computer. **Undo** after opening restores the previous project.

Use **Add box** in the project tree to place and select a new box to the right of the existing boxes. Edit **Name** in Properties to rename the selected box or group. **Delete** removes the selection and any descendants of selected groups. In **Move** mode, drag an axis marker to move along that project axis. In **Resize** mode, drag a labeled edge handle to change a local dimension while holding the opposite face fixed. Press Escape to cancel a drag. In Properties, edit a name, center coordinate or local dimension and press Enter or leave the field to apply it.

Choose **Rotate** in the viewport toolbar to show colored arcs for the project axes X, Y, and Z. Click a **−90°** or **+90°** marker, or activate it with Enter, to apply the turn. A single box rotates around its center. A group or multiple selected boxes turn together around the center of their shared bounds. Press Escape to exit **Rotate**. Each applied turn is one **Undo** step.

Use **Move by Distance** or **Resize by Distance**, click a signed marker, then enter the change in millimeters in Properties and choose **Apply** or press Enter. Movement follows the selected project direction, and a negative value reverses it. Resizing changes the selected face of the box or group bounds with the opposite side fixed. Enter a negative value to shrink. Collisions and constraints can limit the applied change.

Boxes stop at obstacles and can slide along their faces. Hold **Shift** during a move drag to pass through obstacles. Releasing Shift keeps the current placement and restores collision checks for the next movement. Overlapping boxes stay marked until they separate.

Use **Add Space Box** to define where furniture can be placed. Space boxes appear as outlines and can be selected under **Spaces** in the project tree. They can touch or overlap, and furniture can cross their interior seams. Hold **Shift** while dragging to move furniture outside Space. The tree marks furniture outside the allowed volume until it returns.

Use **Tags** in **Properties** to create, assign, or remove tags for a box, a Space box, a group, or a multiple selection. The list includes every tag used by the selected boxes, including boxes in nested groups. Assigning a tag adds it to every selected box that needs it. Removing a tag clears it from every selected box that has it. Click a tag under **Tags** in the project tree to replace the selection with all boxes that have that tag. You can also edit the tag's **Name** in **Properties**. Tags stay available for reuse after their last assignment is removed. Copies retain their tags.

Space faces are available as targets for **Move to Plane** and **Resize to Plane**. While picking faces for **Parallel Faces**, hover and click a Space face in the viewport just like a furniture face. Furniture faces have priority where they overlap Space on screen. You can also choose a Space face in Properties. Furniture can slide along the reference and follows edits to its position.

Hold **Ctrl** (**Command** on macOS) when starting an X, Y, or Z drag in **Move** mode to drag a copy of the selected box. The original stays in place. Release the handle to select the copy, or press **Escape** to cancel. **Shift** also works during a copy drag. One **Undo** removes the copy.

Select a box, a group, or several boxes and open **Move to Plane**. Hover over or focus a direction marker to preview the nearest plane ahead and its distance from the leading side of the selection. Both plane tools consider visible box and Space faces and the project planes **X = 0**, **Y = 0**, and **Z = 0**. Click a marker or press Enter to move. The markers stay available for the next move. Press Escape to exit the mode.

Use **Resize to Plane** with the same markers to extend one side of the box or selection bounds while holding the opposite side fixed. The target may be off the path of the growing face. Resizing stops at blocking contacts and respects **Parallel Faces** and **Fixed Dimension** constraints.

Choose **Ruler** and pick two parallel box or Space faces in the viewport or from the lists in **Properties**. The ruler shows their perpendicular distance in millimeters. Use **Clear faces** to start another measurement or press Escape to exit.

Use **Add Constraint** to pick a moving face and a reference face from two boxes. Set **Offset (mm)** and use **Flip Side** to preview either side of the reference. Linking opposite faces can drive the moving box's dimension, and the preview shows any resulting size change. Resizing the reference updates both linked faces. Apply the link or press Escape to discard the preview. Move either box perpendicular to the linked faces to carry the other box with it. Both can still slide along the faces where their other links allow it. Select the offset marker on a face or the link under **Constraints** to highlight both faces and open the controls for editing or removal.

Ctrl-click or Cmd-click items in the tree or boxes in the viewport to toggle them in the selection. Choose **Group** to put two or more selected items under a new node in the tree. Select existing groups alongside other items to nest them. Click the chevron next to a group or the **Spaces** heading to collapse or expand its branch. A group selected in the tree uses the same controls as a box selection. Drag a handle in **Resize** mode or enter a target dimension under **Selection bounds** in Properties. Entering a dimension holds the negative side of the selection fixed. Group resizing keeps touching faces together along the edited axis and respects fixed dimensions, links, and collisions. Use **Move** to drag the selection or **Move by Distance** to translate it along a signed project axis.

Choose **Fixed Dimension** under **Add Constraint**, select a visible box edge, and apply to lock its current length. The lock follows the local axis of the edge through rotation. Select the lock under **Constraints** and choose **Remove** to edit the dimension again.

Use the eye button next to a box, Space box, or group in the project tree to hide or show it. Use **Hide selection** or **Show selection** to change the visibility of the entire selection, including boxes in nested groups. If any selected box is visible, the button hides them all. Hidden boxes remain selectable in the tree and their geometry still participates in collision, constraint, and Space checks. **Undo** and **Redo** restore visibility, and **Save** keeps it in the project file.

Use **Copy**, **Cut**, and **Paste** in the project tree for boxes and groups. Pasted items keep their relative placement, group hierarchy, and constraints within the selection. **Undo** and **Redo** step through committed project edits. Use Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+Z, and Ctrl+Y or Ctrl+Shift+Z. On macOS, use Command in place of Ctrl and Command+Shift+Z to redo. Inspector fields keep their usual text editing shortcuts.

```sh
npm test
npm run typecheck
npm run build
```

The production build is written to `dist/`. Use `npm run preview` to serve it locally.

## Возможности проекта

| Возможность | Что сможет делать пользователь | Этап |
| --- | --- | --- |
| Навигация в 3D | Вращать камеру, панорамировать, менять масштаб, открывать ортографические виды и выбирать объекты в сцене или дереве проекта | Задача 01 |
| Редактирование объектов | Добавлять и удалять боксы, перемещать их мышью, менять размеры за край или числом и поворачивать на 90° по осям проекта | Задача 02 |
| Столкновения | Останавливать движение и растягивание у препятствий, видеть подсветку столкновения и при необходимости явно перемещать объект сквозь препятствие | Задачи 03 и 05 |
| Параллельное ограничение по граням | Задавать расстояние между плоскостями двух граней с сохранением скольжения. При нулевом расстоянии плоскости совпадают | Задача 04 |
| Групповое редактирование | Менять габариты выделения мышью или числом с сохранением стыков, связей и фиксированных размеров. Перемещать выделение мышью или на заданную дистанцию и поворачивать вокруг центра общей рамки | Задача 05 |
| Фиксация линейного размера | Выбрать ребро и зафиксировать его длину по локальной оси детали | Задача 05 |
| Перемещение до плоскости | Сдвигать деталь в выбранном направлении до ближайшей опорной плоскости, в том числе за пределами её траектории | Задача 06 |
| Буфер обмена и история | Копировать, вырезать и вставлять один или несколько боксов, отменять и повторять завершённые изменения | Задача 07 |
| Допустимый объём `Space` | Задавать общий допустимый объём одним боксом или объединением нескольких. Использовать грани Space для позиционирования и связей | Задача 09 |
| Сохранение проекта | Сохранять и открывать проект в версионированном JSON | Задача 08 |
| ИИ-агент | Читать структуру проекта, предлагать пакет изменений и показывать результат в редакторе перед применением | Бэклог |

## Стек

| Компонент | Технологии и назначение | Когда подключаем |
| --- | --- | --- |
| Веб-редактор | **TypeScript, React и Vite** для клиентского приложения. [Документация Vite](https://vite.dev/guide/) | Задача 01 |
| 3D-вид | **Three.js и React Three Fiber** для сцены и выбора объектов, **`@react-three/drei`** для навигации и ручек перемещения. [React Three Fiber](https://r3f.docs.pmnd.rs/) · [Drei](https://github.com/pmndrs/drei) | Задачи 01 и 02 |
| Столкновения | **Rapier** для геометрических запросов вдоль траектории. Правила остановки, подсветку и форсирование задаёт редактор. [Проверка траектории в Rapier](https://rapier.rs/docs/user_guides/javascript/scene_queries_shape_casting/) | Задача 03 |
| Ограничения граней | Weighted graphs in TypeScript solve center-coordinate differences independently on each project axis. | Задача 04 |
| Геометрия `Space` | Проверка покрытия объединением прямоугольных объёмов в TypeScript | Задача 09 |
| Сервер и интеграции | **Node.js и Fastify** для серверного API, **PostgreSQL** для облачных проектов и **MCP** для внешних агентов. [Fastify](https://fastify.dev/docs/latest/) · [Инструменты MCP](https://modelcontextprotocol.io/specification/latest/server/tools) | При переходе к сервису |

## Документы проекта

- [Задача 01. Инициализация и базовый интерфейс](docs/tasks/01-project-setup.md)
- [Задача 02. Объекты и редактирование геометрии](docs/tasks/02-object-editing.md)
- [Задача 03. Столкновения при перемещении](docs/tasks/03-move-collisions.md)
- [Задача 04. Параллельное ограничение по двум граням](docs/tasks/04-parallel-face-constraint.md)
- [Задача 05. Групповое изменение размеров и фиксация габарита](docs/tasks/05-group-resize-and-fixed-dimension.md)
- [Задача 06. Перемещение до плоскости](docs/tasks/06-move-to-plane.md)
- [Задача 07. Буфер обмена и история действий](docs/tasks/07-clipboard-and-history.md)
- [Задача 08. Сохранение и открытие проекта](docs/tasks/08-project-files.md)
- [Задача 09. Допустимый объём Space](docs/tasks/09-spaces.md)
- [Архитектура и правила расширения](ARCHITECTURE.md)
- [Бэклог](BACKLOG.md)
