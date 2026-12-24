# Creeper

A standalone 3D scene editor for web games. It opens the scene files and models of a game that lives in
another folder, and writes back plain JSON the game reads. A game that uses [scripts](#scripts) also needs the
small `runtime/` package; other games do not depend on Creeper.

## Run

Needs [Bun](https://bun.sh).

```
bun install
bun run dev
```

Open http://127.0.0.1:5180. The server answers only to this computer.

`bun run check` runs the type check and the tests.

## Projects

Creeper opens on the list of your projects. **New project** makes a folder with an empty scene where you choose;
**Open project** adds a folder that is already a project. Click the project's name in the top bar, or
**File → Projects…**, to return to the list. Removing a project from the list keeps its folder.

A project is any folder with a `creeper.json`. It does not have to be near Creeper, and it can have its own git
repository:

```
my-game/
├── creeper.json     Settings of the project, see below
├── scenes/          *.scene.json
├── models/          .glb files
├── scripts/         Script components
├── tsconfig.json    Lets your code editor check the scripts
└── .creeper/        Made by Creeper on this computer: types, deleted models. Not for git
```

To use Creeper with a game that already exists, put a `creeper.json` in its folder that says where things are.
[examples/lhu.json](examples/lhu.json) shows every option. Changes to it apply when the project is opened again.

| Key | Meaning |
| --- | --- |
| `name` | Name shown in the editor |
| `scenesDir` | Folder of the `*.scene.json` files, relative to `creeper.json`. Default `scenes` |
| `assets` | `dir` with the `.glb` files, and the `url` prefix the game loads them from |
| `scripts` | Folder of the script components, relative to `creeper.json`. Optional |
| `tags`, `layers` | Values offered in the Inspector |
| `components` | Data the game reads from an object. Fields become a form in the Inspector |
| `settings` | Data of the whole scene, such as the sky |
| `previews` | Game modules that build an object in JavaScript, run by the editor to show it |

The **Project** panel shows this folder, without hidden files and `node_modules`. Double-click a scene to open it, a
model to place it, and a script or another file to open it in your code editor. **+** creates a folder, scene or script.
Import puts models in the folder you are in when it is one for models, else in `imported`. Changes made in other
programs appear when you return to Creeper.

A component with `"gizmo": "box"` is drawn as a box and can be fitted to the model; `"marker"` draws a marker.
The list itself is in `.data/projects.json` in Creeper's folder; set `CREEPER_PROJECTS` to keep it elsewhere.

## 3D shapes

**3D Object**, in the **Object** menu, under **+** in the Hierarchy and in its right-click menu, creates a cube, sphere,
capsule, cylinder, plane or quad, with the sizes Unity uses. The shape is a component: change its kind, color, roughness and
metalness in the Inspector, or add it to a group. A new shape also gets the [collider](#physics) that fits it. A game that uses the runtime shows it; other games find it in the
scene file as `"components": { "Shape": { "shape": "Cube", "color": "#cccccc", ... } }`.

## Lights and shadows

**Object → Light** makes a directional light (the sun: only its rotation matters), a point light (a lamp) or a spot light (a torch).
Intensity 1 suits all three. A light shines along its -Z axis, like a camera looks. Without any Light a scene has a
plain light to work with; the first one you add replaces it. **Scene settings → Lighting** has the light that
comes from everywhere: lower *Ambient light* for darker shadows or a night.

*Shadows* costs time, a point light six times as much as the others. At most six lights cast shadows, and those
of a directional light reach only *Shadow distance* around the camera; a smaller distance makes them sharper. In a script,
`this.game.light(this.object)` is the three.js light.

## Materials and textures

Drag a picture (`.png`, `.jpg` or `.webp`) from the Project panel or from your computer onto an object. It gets a **Material**
component, which has the color, texture, normal map, tiling, roughness, metalness, glow and opacity. *Tiling* is how often the
picture repeats. On a model a Material replaces all of its own; double-click a part of the model first to change only that part.
A new project has three pictures to start with in `models/textures`.

## Cameras

**Object → Camera** makes a camera that sees what you see. Right-click an object in the Hierarchy and choose
**Create inside → Camera** for one behind it that follows it. While a camera is selected, a corner of the scene
shows its picture. **Play** shows the first camera in the scene that is visible and enabled; without one it keeps your view.
A camera looks along its -Z axis, so -Z is forward for the object it follows.

In a script, move the camera's object, not `game.camera`, which follows it. `game.cameraObject = object` changes to another
camera, and `game.cameraObject = null` leaves `game.camera` to your scripts.

## Scripts

Select an object, then **Add component** and type a name to find a script or make a new one. Creeper creates `Name.ts` in the project's `scripts`
folder, adds it to the object and opens it in your code editor. Saving the file compiles it.

```ts
import { Script } from 'creeper';

export default class Rotator extends Script {
  static fields = { speed: { min: 0, max: 360 } }; // optional: label, min, max, step, options

  speed = 90; // shows in the Inspector

  update(dt: number) {
    this.object.rotation.y += this.speed * dt * Math.PI / 180;
    this.object.position.x += this.input.axis('KeyA', 'KeyD') * 5 * dt;
  }
}
```

Rules:

- One script per file. The file starts with a capital, and its name is the component's name in the scene file:
  renaming the file disconnects the objects that use it. Files starting with a small letter are helpers.
- Fields with a number, boolean, string, `'#rrggbb'`, `Vector3` or `Color` value show in the Inspector.
  Names starting with `#` or `_` do not.
- An object has at most one script of each type.
- `start()` runs once before the first `update(dt)`, `destroy()` at the end. A disabled script does not run.
- `this.object` is the three.js object. `this.game` has `find('Town/House')`, `findByTag`, `getScript`,
  `addScript`, `loadModel`, `remove`, `camera` and `time`. `this.input` has `key`, `pressed`, `axis`,
  `button`, `clicked`, `pointer` and `movement`. After `this.input.captureMouse()` a click on the game hides the mouse
  and `movement` keeps counting, for looking around; `Esc` gives the mouse back.

**Play** (`Ctrl`+`P`) runs a copy of the scene; **Stop** throws it away. A script that does not compile prevents
playing. One that fails while running is switched off, and the Console names it. `console.log` shows in the
Console too; the same message in a row is one line with a count. Saving compiles but does not
check types; your code editor or `tsc` does.

There is no multiplayer yet.

## Physics

The [Rapier](https://rapier.rs) engine moves and stops things while the game runs. **Add component**:

| Component | Use |
| --- | --- |
| Box, Sphere, Capsule Collider | Cheap solid shapes. New ones fit the model; the button next to the name fits them again |
| Mesh Collider | Solid with the exact surface of the model: buildings, terrain, whole maps. *Convex* is a shell around it |
| Rigidbody | Falls, rolls and gets pushed. *Is kinematic* is for lifts and doors that a script moves |
| Character Controller | For a player or enemy that a script walks around |

A collider without a Rigidbody stands still and stops others. Colliders inside an object with a Rigidbody move with it. Inside a
Rigidbody a Mesh Collider is always convex. *Is trigger* lets things through and only tells the scripts. A collider
works on a hidden object too; switch the collider itself off. Do not scale an object while the game runs: its collider keeps its size.

```ts
start() {
  this.body = this.game.physics.body(this.object)!;             // of a Rigidbody
  this.character = this.game.physics.character(this.object)!;   // of a Character Controller
}

fixedUpdate() { this.body.addForce(new Vector3(0, 0, -20)); }   // 60 times a second: steady forces belong here
onCollisionEnter(other: Object3D) { this.body.addImpulse(new Vector3(0, 5, 0)); }
onTriggerEnter(other: Object3D) { this.game.remove(other); }    // also onCollisionExit and onTriggerExit

update(dt: number) {
  this.character.move(new Vector3(0, -9.81 * dt, -4).multiplyScalar(dt)); // stops at walls, climbs steps
  const hit = this.game.physics.raycast(this.object.position, new Vector3(0, 0, -1), 50, { ignore: this.object });
}
```

A body also has `velocity`, `angularVelocity` and `mass`; setting `object.position` moves it there at once. A character has
`grounded` and `height`, and gets no gravity by itself. `physics.gravity` changes gravity, and
`physics.add(object, { Rigidbody: { mass: 2 }, SphereCollider: {} })` gives physics to an object made in code.

## In the game

Add `"creeper": "file:<path>/creeper/runtime"` to the game's dependencies, and
`resolve: { dedupe: ['three'] }` to its Vite config. Then:

```ts
import { createGame, scriptsFrom } from 'creeper';

const game = await createGame(await (await fetch('/scenes/main.scene.json')).json(), {
  camera,
  scripts: scriptsFrom(import.meta.glob('./scripts/[A-Z]*.ts', { eager: true })),
  loadModel: async (url) => (await gltfLoader.loadAsync(url)).scene, // a new instance every time
});
game.input.listen(renderer.domElement);
scene.add(game.root); // the game adds the sky, and lights when game.lit is false
// every frame: game.update(dt); renderer.render(scene, camera);
```

Set `renderer.shadowMap.enabled = true` for shadows. Pictures load from the URL in the scene file; pass `loadTexture` to change that.
Models compressed with Draco need a `DRACOLoader` on the `gltfLoader`.

## Structure

```
src/domain/          Scenes, transforms, schemas. Pure functions, no packages
src/application/     Editor: every action, undo history, and the ports it needs
src/infrastructure/  Those ports: three.js viewport, HTTP client, scene file format
src/ui/              React panels. Calls Editor and shows its state
src/main.tsx         Connects the parts
server/              Reads and writes the game's files, compiles scripts (runs inside Vite)
template/            Copied for a new project
runtime/             Runs scenes and scripts, in the editor and in games. Needs three.js, and Rapier for physics
```

Imports point inwards only: `ui` and `infrastructure` → `application` → `domain`.
`tests/architecture.test.ts` fails when a file breaks that.

- A scene is an immutable `SceneDocument`. An action returns a new one; undo goes back to the old one.
- Three.js objects are never the source of truth. `SceneMirror` updates them from the document.
- To add an action: a function in `domain/scene.ts`, a method on `Editor`, an entry in `ui/commands.ts`.

## Files are safe

- Saving is refused with a choice when the scene changed on disk after it was opened.
- Fields Creeper does not know are kept when saving.
- Deleted models and pictures move to `.creeper/trash/` in the project. Importing never overwrites a file.
- A new project is only made in a new or empty folder.

## Controls

| Input | Action |
| --- | --- |
| Left drag / middle drag / wheel | Orbit / pan / zoom |
| Right drag + `W` `A` `S` `D` `Q` `E` | Fly |
| Arrow keys, `Page Up` / `Page Down` | Walk over the scene, move up / down; `Shift` is faster |
| Click, `Ctrl`+click | Select, add to the selection |
| Double-click a model | Edit the part under the cursor |
| `Q` `W` `E` `R` | Select, move, rotate, scale |
| `X`, `G` | World/local axes, snap |
| `Ctrl`+`P` | Play / Stop |
| `F`, `End` | Focus, drop to ground |
| `Ctrl`+`S` `Z` `Shift+Z` `C` `V` `D` `A` `G` | Save, undo, redo, copy, paste, duplicate, select all, group |
| Drag the letter of a number field | Change the value; `Shift` is faster, `Alt` slower |

The **Statistics** window in the corner of the scene has the numbers of Unity's. Point at a line to see what it
means; click the window to keep only the speed. It says *Idle* when nothing moves, because Creeper then draws
nothing. Browsers do not tell the DSP and stream load of sound, nor the time of the graphics card.

Drag a panel's tab to dock it elsewhere. **View → Reset layout** restores the default.
