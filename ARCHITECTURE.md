# Архитектура Kitchen Builder

Начинать разработку следует с [обзора проекта](README.md), текущего задания и этого документа. Базовый принцип — одно изменение проекта проходит через одни и те же команды и проверки независимо от того, пришло оно из 3D-вида, панели свойств или от ИИ-агента.

## Слои приложения

| Каталог | Ответственность |
| --- | --- |
| `src/domain/` | Модель проекта, детали, размеры, координаты, именованные грани, ограничения и правила их допустимости. Модуль на TypeScript с обычными сериализуемыми данными. |
| `src/application/` | Команды редактора, применение правил модели, интерфейсы геометрических проверок, результаты операций и история проекта. |
| `src/geometry/` | Реализации геометрических запросов и адаптер Rapier. Адаптер переводит данные проекта в представления библиотеки и возвращает результат в терминах проекта. |
| `src/editor/` | React-интерфейс, дерево объектов, инспектор, 3D-вид и обработка указателя. Здесь хранится состояние интерфейса, включая выбор, камеру и текущий предпросмотр. |

Интерфейс зависит от команд приложения, команды — от модели и интерфейсов проверок. Конкретные адаптеры подключаются в точке сборки приложения. Слои и каталоги создаются по мере появления кода с соответствующей ответственностью.

## Модель и координаты

- `Project` хранит обычные боксы (`box`) и составляющие Space (`spaceBox`) в `objects`, а именованные группы в необязательном массиве `groups`. У боксов и групп уникальные ID на всё дерево. Необязательный `parentId` связывает обычный бокс или группу с родительской группой. Составляющие Space хранятся в корне модели и отображаются в ветке **Spaces**. Базовый `Box` задаётся положением центра, тремя локальными размерами и ориентацией. Размеры положительные, числовые значения конечные.
- Единица модели — миллиметр. В проекте X направлена по ширине, Y — по глубине, Z — вверх. Преобразование в систему координат 3D-сцены выполняется на границе редактора.
- The viewport maps project coordinates `(x, y, z)` in millimeters to Three.js coordinates `(x, z, -y)` in meters. The editor stores selected tree node IDs separately from the project data and resolves selected groups to their descendant boxes for the viewport and selection bounds.
- Поворот на 90° вокруг оси проекта сохраняет локальные размеры и ID граней. Ориентация хранится дискретно, чтобы повторные четверть-повороты давали точное положение граней. Изменение размера с одной стороны сдвигает центр и удерживает противоположную грань.
- A box orientation stores the three signed project axes corresponding to its positive local X, Y, and Z axes. A missing orientation is axis-aligned. A local face is identified by its axis and sign, so the same face remains addressable after a rotation.
- Ссылки на грани состоят из ID объекта и имени локальной грани. Выбранная грань остаётся той же при изменении размеров и повороте. Геометрия сцены и коллайдеры строятся из модели.

## Изменение проекта

Ручки редактора и числовые поля преобразуют ввод в команды вроде `addBox`, `moveObject`, `resizeObject`, `rotateObject` и `removeObject`. Команда возвращает принятое изменение или причину ограничения. Для столкновений результат содержит достижимое положение и ID препятствий, чтобы интерфейс мог показать подсветку.

`renameNode` меняет имя бокса или группы. `groupNodes` переносит верхние узлы выделения в новую группу под их ближайшим общим родителем и сохраняет координаты боксов. Удаление группы удаляет её потомков. После удаления или переноса опустевшие группы убираются из дерева. Команды `moveGroup` и `resizeGroup` принимают ID боксов и групп, раскрывают вложенные группы и учитывают каждый бокс один раз.

Дерево хранит свёрнутые группы и состояние ветки **Spaces** в интерфейсе. Сворачивание сохраняет выделение, включая скрытые дочерние узлы.

Режим **Rotate** передаёт в `rotateObject` или `rotateGroup` ось проекта и знак четверть-поворота. Групповая команда раскрывает выделение по дереву и поворачивает центры и ориентации боксов вокруг центра общей габаритной рамки. Локальные размеры и ссылки на грани или рёбра сохраняются. Групповой поворот отклоняется, если итоговое положение нарушает **Parallel Faces** либо создаёт или усиливает пересечение с невыделенным боксом. Маркеры строятся по применённой геометрии. Команда выполняется при активации маркера.

Во время жеста редактор отображает предпросмотр. Завершение применяет одну операцию, а отмена жеста возвращает исходное состояние. Граница завершённой операции используется для истории из [задачи 07](docs/tasks/07-clipboard-and-history.md) и для будущего применения пакетов команд от агента.

The editor displays preview geometry in the viewport and the inspector. A move preview applies each pointer delta to the last accepted preview position. A resize preview uses the committed project, so the opposite face stays fixed. Pointer release commits the accepted preview as one edit. Escape discards the preview. Editing a local dimension directly in Properties keeps the center fixed.

A copy drag starts a duplicate at the source box and uses the ordinary move command for each pointer delta. The duplicate inherits the source's Fixed Dimension constraints with fresh IDs. Parallel Faces links stay with the original boxes. The editor previews the copy and commits it as one edit when released at a different position. The copy drag uses its own snapshot and leaves the clipboard available for paste.

**Move by Distance** converts the signed marker and a value in millimeters into a project-axis delta. **Resize by Distance** adds the value to the committed dimension and passes the target size to the same face-anchored resize command as the drag tool. A single box uses its local axes, and a selection frame uses project axes. Both tools apply one command and use its collision and constraint result.

Для [Move to Plane](docs/tasks/06-move-to-plane.md) слой приложения определяет цель по передней стороне общей габаритной рамки выделения. Из поиска исключаются выделенные боксы, включая потомков групп, и объекты, перемещаемые вместе с ними по этой оси. По найденной плоскости слой приложения рассчитывает сдвиг и применяет обычное перемещение. 3D-вид показывает ориентир предпросмотра, а результат команды определяет фактически достигнутое положение и подсветку препятствия.

**Resize to Plane** исключает из поиска выделенные боксы. При растягивании одиночного бокса из поиска также исключаются детали, следующие за растягиваемой гранью. Команда передаёт целевой размер и сторону обычной команде растягивания бокса или выделения. Противоположная сторона остаётся на месте, а проверка пути ограничивает рост при столкновении.

Обе команды учитывают координатную плоскость проекта на нуле выбранной оси наряду с гранями боксов и Space. Слой приложения возвращает ось и координату цели, а для грани также ссылку на неё. Если видимая подходящая грань совпадает с координатной плоскостью, предпросмотр подсвечивает эту грань.

**Ruler** использует ссылки на две локальные грани боксов или Space. Слой приложения переводит их в координаты проекта, проверяет общую ось и вычисляет абсолютную разность координат плоскостей. Выбранные грани и измерение хранятся в текущем режиме редактора, отдельно от проекта и истории.

## Буфер обмена и история

В [задаче 07](docs/tasks/07-clipboard-and-history.md) буфер содержит снимок выбранных объектов и ограничений, целиком относящихся к выделению. Вставка в одной операции обновляет ID и ссылки и размещает все копии с общим сдвигом. История учитывает завершённые изменения модели и отделена от состояния буфера, камеры и предпросмотра.

Clipboard snapshots retain selected groups and their descendants. Copied nodes whose parent lies outside the selection become roots in the snapshot. Paste assigns fresh IDs to boxes, groups and constraints, remaps their references and places the selection using the 80 mm spacing shared with **Add box**. Cut uses the same removal command as Delete and removes every link touching the removed boxes.

The editor records the project and selection before and after each committed change. Undo and redo restore those snapshots directly, preserving IDs and link references. A new model change clears redo history. Clipboard contents and ID counters are editor session state and remain current through undo and redo.

## Файлы проекта

Формат из [задачи 08](docs/tasks/08-project-files.md) хранит поля `format: "kitchen-builder"`, `version` и `project`. Версия 2 поддерживает составляющие Space, версия 3 добавляет теги, версия 4 хранит видимость тел. При сохранении выбирается самая ранняя версия, которая поддерживает данные проекта. Слой приложения проверяет типы данных, геометрию, иерархию, ссылки ограничений и назначения тегов перед открытием. В файл записывается последнее применённое состояние модели. Редактор применяет загруженный проект одной записью истории и сбрасывает выделение и предпросмотр. Чтение и запись файлов выполняет браузерный слой.

## Видимость тел

`Box.hidden` скрывает обычный бокс или составляющую Space в 3D-виде. Если поля нет, тело видно. Команда `setVisibility` раскрывает выбранные группы до тел и меняет всю выборку одной записью истории. Видимость группы определяется по её потомкам. Если виден хотя бы один потомок, переключатель скрывает всю группу, иначе показывает её целиком.

Скрытые тела остаются доступны в дереве и инспекторе. Их грани исключены из выбора в 3D-виде и из поиска целей для **Move to Plane** и **Resize to Plane**. Проверки столкновений, ограничения и покрытие Space используют всю геометрию проекта. Рамка частично видимого выделения охватывает все его тела, поскольку команды перемещают и меняют размеры всего выделения.

## Теги

`Project.tags` хранит каталог тегов со стабильными ID и уникальными именами без учёта регистра. `Box.tagIds` хранит назначения для обычных боксов и составляющих Space. Переименование меняет запись каталога, сохраняя назначения. Снятие назначения и удаление тела оставляют тег в каталоге, чтобы его можно было использовать повторно. При клике по тегу редактор формирует обычное выделение из всех тел с этим тегом и открывает его свойства.

Команды назначения и снятия тега принимают выделенные узлы, раскрывают вложенные группы до тел и применяют изменение ко всему выделению за одну запись истории. Инспектор показывает объединение тегов этих тел и количество назначений для частично назначенных тегов.

Буфер обмена сохраняет определения тегов, назначенных скопированным телам. Вставка использует тег с тем же ID или именем из текущего проекта и добавляет отсутствующие теги. Изменения каталога и назначений входят в историю проекта.

## Ограничения и столкновения

**Parallel Faces** задаёт разность координат плоскостей двух параллельных граней по одной оси. При нулевом смещении плоскости совпадают. По касательным осям детали могут скользить, а проекции выбранных граней могут располагаться рядом. Для боксов с четверть-поворотами расчёт ведётся отдельно по X, Y и Z. Независимые ограничения убирают свободу движения. Совместимые избыточные правила сохраняют ту же свободу, а противоречие возвращается как ошибка со ссылками на затронутые связи. Сценарий редактирования описан в [задаче 04](docs/tasks/04-parallel-face-constraint.md).

Parallel Faces constraints store a stable ID, both local face references, a nonnegative offset, and the side relative to the reference face's outward normal. Older project objects may omit the constraints array. Face references are validated and measured separately from the solve. Rigid movement uses a graph of center-coordinate differences at the current dimensions. A compatible cycle adds no movement restrictions.

Moving any box translates its entire connected component along each linked axis. Each axis is evaluated independently, so boxes can slide along the face wherever the other links allow it. Creating or editing a link holds the reference in place. Resizing a box anchors the requested geometry of that box. In either operation, the application solves both face displacements of each affected dependent along the linked axis. It uses the same difference-bound solver as group resize. Explicit links and Fixed Dimension are required. Other dimensions stay at their current values wherever the equations permit, in dependency order. Independent references remain anchored. Preview and apply run the same solve and report infeasible geometry or a blocking collision before committing an exact link.

Moving a selection uses the same command path and collision sweep as moving one box. On each project axis, the moved set is the union of the selection and its connected boxes on that axis. Contact limits all selected boxes together, and the remaining tangential displacement can continue.

The application initializes Rapier at startup and injects its query adapter into project commands. Quarter turns keep boxes aligned to project axes. The adapter sweeps each affected pair using its relative displacement. It casts the moving center against a Rapier cuboid expanded by the moving box's half extents and resolves candidate contacts in millimeters. The earliest contact stops that axis for the whole operation, then the command sweeps any remaining tangential displacement. Touching is allowed. Existing overlaps may maintain or reduce their penetration depth along an ordinary move. Shift bypasses collision blocking during move gestures while preserving the links. Applying a constraint or maintaining it during a geometry edit requires the full inferred translation to pass the sweep. The editor derives overlap and blocker highlights from the displayed project and command result.

## Групповое изменение размеров

В [задаче 05](docs/tasks/05-group-resize-and-fixed-dimension.md) рамка выделения вычисляется из геометрии выбранных боксов. Предпросмотр строится от исходного состояния боксов на начало жеста. Команда приложения принимает выделение, сторону рамки и целевой габарит. По выбранной оси в расчёте участвуют и координаты центров, и размеры. Смещения **Parallel Faces** и длины **Fixed Dimension** обязательны, а пропорциональный результат задаёт предпочтение при выборе допустимых размеров и положений.

**Fixed Dimension** хранит ссылку на локальное ребро и длину в миллиметрах. Ребро задаётся направлением вдоль локальной оси и знаками двух поперечных координат. Эти данные позволяют подсвечивать то же ребро после поворота. Уникальность определяется парой «ID бокса и локальная ось». Ранее созданные ограничения с локальной гранью сохраняют блокировку по записанной оси. Столкновения при изменении размеров проверяются по пути изменяющихся границ с учётом движения обеих деталей в паре. Общая проверка применяется к одиночным и групповым операциям.

The group command solves face displacements along the edited project axis. It holds an opposite boundary face and all unselected geometry in place and preserves links and locks. Opposing faces inside the selection that touch with positive area in the starting geometry share a displacement for that operation. The command finds the closest reachable extent first, keeps a common scale for unlocked dimensions where feasible, and projects the face positions toward a proportional resize. Both resize commands use the same continuous check for linearly changing face bounds. Group dimension fields use the same command as the handles, anchoring the negative side and reporting the achieved dimension. A numerical edit of a single box's local dimensions requires a collision-free result.

## Допустимый объём Space

`Space` задаёт разрешённый объём объединением всех составляющих с гранями, параллельными осям проекта. Составляющие сохраняют свои ID и грани, могут стыковаться и перекрываться. При отсутствии составляющих проверка допустимого объёма выключена. В 3D-виде составляющие показаны контурами, а выбор тела выполняется в дереве.

Для проверки покрытия команды последовательно удаляют из проверяемого бокса пересечения со всеми составляющими. Для движения и растягивания интервал разбивается по моментам, когда движущаяся грань пересекает координату грани Space. Это позволяет найти первый выход, даже если начальное и конечное положения оба допустимы. Добавление и вставка подбирают общий сдвиг по координатам граней Space и мебели. Повороты проверяют результирующую геометрию.

Space исключается из попарных проверок столкновений. Shift при перемещении отключает и проверку столкновений, и проверку границ Space. Редактирование Space может оставить мебель снаружи. Редактор отмечает такие детали, а обычное перемещение снова ограничивается границей после возвращения детали в допустимый объём.

Каждая грань Space служит ориентиром для **Move to Plane** и **Resize to Plane**, в том числе внутри объединения. Во время выбора граней для **Parallel Faces** грань Space доступна в 3D-виде и в списке инспектора. При наведении на мебель и Space одновременно 3D-вид отдаёт приоритет доступной грани мебели. В паре с мебелью Space служит опорой. Движение мебели сохраняет привязку и положение опоры, а явное перемещение или изменение размеров опоры пересчитывает зависимую геометрию. Между составляющими Space доступны обычные связи **Parallel Faces**.

## Правила расширения

- Добавлять новое действие через команду приложения. Для новой геометрической библиотеки вводить адаптер у границы слоя, где она используется.
- Переиспользовать правила и вычисления для числового ввода, перетаскивания и агента. Различия в поведении, например остановку жеста у препятствия, выражать в параметрах операции и её результате.
- Хранить проектные данные отдельно от камеры, выделения и жеста. При изменении формата файла учитывать ранее сохранённые версии.
- Проверять новые правила на конкретных сценариях из задания. Для геометрии в первую очередь проверять границы, быстрые перемещения и операции с несколькими затронутыми деталями.
- Существенное изменение архитектуры фиксировать здесь вместе с изменением кода. Работу, отложенную во время выполнения задачи, записывать в [бэклог](BACKLOG.md) с указанием, откуда она возникла.
