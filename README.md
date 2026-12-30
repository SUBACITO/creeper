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
├── prefabs/         *.prefab.json
├── models/          .glb files, pictures, sounds and fonts
├── scripts/         Script components
├── tsconfig.json    Lets your code editor check the scripts
├── dist/            The built game. Made by **Build**
├── dist-server/     Its server, for a game that is played together
└── .creeper/        Made by Creeper on this computer: types, deleted models. Not for git
```

To use Creeper with a game that already exists, put a `creeper.json` in its folder that says where things are.
[examples/lhu.json](examples/lhu.json) shows every option. Changes to it apply when the project is opened again.

| Key | Meaning |
| --- | --- |
| `name` | Name shown in the editor |
| `scenesDir` | Folder of the `*.scene.json` files, relative to `creeper.json`. Default `scenes` |
| `prefabsDir` | Folder of the `*.prefab.json` files. Default `prefabs` |
| `startScene` | Scene a built game begins with. Default `main`, else the first one |
| `assets` | `dir` with the `.glb` files, and the `url` prefix the game loads them from |
| `scripts` | Folder of the script components, relative to `creeper.json`. Optional |
| `tags`, `layers` | Values offered in the Inspector |
| `components` | Data the game reads from an object. Fields become a form in the Inspector |
| `settings` | Data of the whole scene, such as the sky |
| `previews` | Game modules that build an object in JavaScript, run by the editor to show it |
| `packages` | The installed [packages](#packages). Written by Creeper |

The **Project** panel shows this folder, without hidden files, `node_modules` and `dist`. Double-click a scene to open it, a
model to place it, and a script or another file to open it in your code editor. **+** creates a folder, scene or script.
Import puts models in the folder you are in when it is one for models, else in `imported`. Changes made in other
programs appear when you return to Creeper.

A component with `"gizmo": "box"` is drawn as a box and can be fitted to the model; `"marker"` draws a marker.
The list itself is in `.data/projects.json` in Creeper's folder; set `CREEPER_PROJECTS` to keep it elsewhere.

## 3D shapes

**3D Object**, under **Add** in the toolbar, in the **Object** menu, under **+** in the Hierarchy and in its right-click menu, creates a cube, sphere,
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

## Reflections

**Object → Reflection Probe** works like Unity's: it takes a picture all around itself, and everything that touches its box reflects it.
Polished, metallic and glass surfaces show it best: lower *Roughness*, raise *Metalness*. Light that shines on things stays that of the scene.

- Make the box as big as the room. *Box projection* then puts the reflections where the walls are; switch it off outdoors.
- What moves, or stands where the picture is taken, should not be in it: give a car the layer `Car` and write `Car` in *Leave out layer*.
  Layers are listed under `layers` in `creeper.json`.
- *On start* takes the picture once, and the editor again after each change. *Every frame* keeps taking it,
  one side for each frame and then the blur, so reflections lag a few frames. The blur is the most work: keep the *Resolution* at 256.
- Where boxes overlap, the highest *Importance* wins, then the box the object is in the most. Probes do not blend into each other.
- Metal is black inside a reflection, as in Unity with one bounce. A floor does not show the car that is left out.
- Glass of a model may use *transmission*, for which three.js draws the whole scene once more. A Material with a low *Opacity* on that part
  looks much the same, and is a lot faster.

In a script, `this.game.reflectionProbe(object)!.render()` takes the picture again, for example when a light goes out.

## Cameras

**Object → Camera** makes a camera that sees what you see. Right-click an object in the Hierarchy and choose
**Create inside → Camera** for one behind it that follows it. While a camera is selected, a corner of the scene
shows its picture. **Play** shows the first camera in the scene that is visible and enabled; without one it keeps your view.
A camera looks along its -Z axis, so -Z is forward for the object it follows.

In a script, move the camera's object, not `game.camera`, which follows it. `game.cameraObject = object` changes to another
camera, and `game.cameraObject = null` leaves `game.camera` to your scripts.

## Post processing

Select a camera and choose **Add component → Post Processing** to change its finished picture. Each camera has its own effects:
they show in the small picture of the selected camera, while playing, and in the built game, but not in the view you edit in.

| Effect | Use |
| --- | --- |
| Tone mapping | How light brighter than white fits the screen. *ACES* is like a film, *Neutral* keeps colors, *AgX* is soft |
| Exposure | Brightness in stops: 1 is twice as bright, -1 half |
| Contrast, Saturation, Temperature | From -1 to 1; 0 changes nothing. A higher temperature is warmer |
| Color filter | Tints everything |
| Ambient occlusion | Darkens corners, gaps and the places where things touch, up to *Occlusion radius* away. Costs more than the others |
| Bloom | Glow around what is brighter than *Bloom threshold*. Raise *Glow strength* of a Material to make it glow |
| Vignette | Colors the corners |
| Color fringes, Film grain | Like a cheap lens and old film |

An effect at 0 is off. In a script, `this.game.postProcessing()` has the effects of the camera in use, or null, and
`postProcessing(object)` those of another one: `this.game.postProcessing()!.vignetteColor = '#ff0000'`.

## Prefabs

Right-click an object and choose **Create prefab…** to make a file of it and everything inside it. Drag that file from the Project
panel into the scene for another instance. Double-click it, or press **Open** in the Inspector, to edit it: once saved,
every instance in every scene changes.

An instance has its own name, place, visibility, tag, layer and component values; what you do not change follows the prefab, and the
arrow next to a component goes back to it. What is inside an instance can only be changed in the prefab. **Unpack** makes ordinary
objects of an instance. A prefab may contain others, but not itself.

```ts
const enemy = await this.game.instantiate('Enemy', { position: new Vector3(0, 0, 5) }); // also quaternion, parent
this.game.remove(enemy);
```

## Packages

A package is a git repository with models, prefabs and scripts for others to use. Open **Packages** (or **View → Packages**), paste its
link, such as `https://github.com/someone/fluffy-tree`, and press **Install**. Then drag its prefab from the Project panel into the scene.

- Add `#` and a tag or branch to the link to choose a version: `…/fluffy-tree#v1`. **Update** fetches the newest of what the link names.
- The files are copied into the project, in `packages/<name>` inside the folders for models, prefabs and scripts, and `creeper.json` notes
  the link and the commit. Put them in the git repository of your game: it then works without the package's repository.
- Do not change those files, as an update replaces them; the old ones go to `.creeper/trash`. Unpack an instance to make your own version.
- Scripts of a package run in Creeper and in your game. Install only what you trust.

**Making one.** A package is an ordinary project: make it in Creeper, try it in a scene, and push the folder to a public repository. The name of
the repository becomes the name of the package. Scenes, `server` scripts and the `components`, `settings` and `previews` of its `creeper.json` stay behind.
Names of scripts and prefabs must be free in the game that installs it. A script reaches models through its fields, set in the prefab:
an address written in the code does not follow when the files move. A package cannot use other packages yet.

## Particles

**Object → Particles** makes *Fire*, *Smoke*, *Snow*, *Rain*, *Sparks*, *Confetti* or a *Portal*. Each is a **Particle System** with other values: change them in the
Inspector for anything else. In the editor it moves while it is selected, and shows a still picture otherwise.

- *Lifetime*, *Speed*, *Size*, *Rotation* and *Spin* are a least and a most: each particle gets something between.
- *Per second* is a steady stream, *Per metre moved* the dust behind a car. *At once* lets out many at the start of each round, for an explosion, and
  again as many *Times* as you say. No more come while there are *At most* so many.
- **Over its lifetime** each one goes through the colors and sizes you draw. Click the bar for a new point, drag it, and press Delete to take it away; every point of the
  colors has an opacity too. The curve is part of *Size*.
- *Wind* pushes, *Air drag* slows down, and *Swirl* turns them around the object, in degrees a second.
- They fly up as the object is turned. *Move with object* keeps those that are out with the object, for a shield; without it they stay behind, for a trail.
- *Additive* blending makes light of them, for fire and magic. *Brightness* above 1 glows with the Bloom of Post Processing.
- *Picture* replaces the look; a transparent `.png` is best.
- The graphics card moves them, so a system is one draw call whatever its number. What costs is many big ones on top of each other.
- They do not bump into things, and lights and shadows do not touch them.

```ts
const fire = this.game.particles(this.object)!;   // play(), stop(), clear(), emit(20), playing, alive
fire.values.rate = 100;                           // everything in the Inspector
fire.values.colors = [{ at: 0, color: '#4de1ff', alpha: 1 }, { at: 1, color: '#9a5cff', alpha: 0 }];
const boom = await this.game.instantiate('Explosion', { position }); // remove it once particles(boom).alive is false
```

## Sounds

Import `.mp3`, `.ogg` or `.wav` files, and drag one onto an object to give it an **Audio Source**. *3D sound* gets quieter with the
distance and is silent at *Range*; switch it off for music. Browsers keep a page silent until the player clicks or presses a key.

```ts
const sound = this.game.audio(this.object)!;   // play(), pause(), stop(), volume, pitch, playing
this.game.playSound('/models/sounds/hit.wav', { position: this.object.position, volume: 0.5 }); // once
this.game.volume = 0.8;                        // of everything
```

## Speed

For weak phones a game can draw less. The editor follows only the first.

```ts
this.game.renderScale = 0.6;  // fewer pixels: 1 is sharp
this.game.maxFps = 30;        // saves power; 0 is no limit
```

**Static** objects that are copies of each other, such as the walls, trees and lamps of a kit, are drawn in one go for every 40 m of the map. Tick
*Static* in the Inspector on what does not move; it counts for everything inside the object too, and there is nothing else to do.

- Copies are three or more objects from the same model file, or the same part several times in one model. Objects with a Shape or Material component have a material
  of their own and are drawn one by one, and so are transparent, mirrored and skinned ones,
  and meshes of more than 2,000 triangles, where it does not pay.
- Scripts, rays and colliders work as before. When a script moves an object, hides it or gives it another material, that object is drawn by itself.
- **Statistics** shows how many draw calls it saves while the game plays.

## UI

**Object → UI** makes a *Text*, *Button*, *Input*, *Image*, *Bar* (health, loading), *Slider*, *Toggle*, *Dropdown* or *Panel*. It goes on a **Canvas**, which is made with the first one.
Drag it in the scene, or set its place in the Inspector: *Anchor* is the side of the canvas it keeps to, X goes right and Y goes down
from there. A width or height of 0 fits the text.

A canvas in *Screen* space covers the screen. *Short side* is how many units the shorter side of any screen counts, so the layout grows and shrinks with it.
One in *World* space stays at the place of its object. With several, the one with the higher *Order* is in front. Hide a canvas to hide all that is on it.

- **Create inside** a Panel puts elements in it. *Arrange* lines them up in a column or row, as in a menu, or in a grid with so many *Columns*, as in a bag;
  *Free* leaves them where you drag them.
- The anchor *Stretch* fills the whole canvas or panel. *Stretch Top*, *Middle* and *Bottom* fill the width, for a bar along the top; *Stretch Left*, *Center* and
  *Right* fill the height. *Space left*, *right*, *above* and *below* keep them off the sides. *Rotation* turns an element, in degrees.
- *Go to scene* of a Button opens that scene, without a script.
- An *Input* is for typing: a name, a chat. *Password* shows dots. A script on it hears `onInput(text)` and, on Enter, `onSubmit(text)`. From
  elsewhere, `this.game.ui(object)` has `text`, `focus()`, `blur()` and `focused`. The keys do not reach the game while the player types.
- A *Slider* goes from *Least* to *Most*, a *Toggle* is on or off, and a *Dropdown* has *Choices* with commas between them. A script on one hears
  `onChange(value)`: the number, whether it is on, or the text that was chosen. The list of a Dropdown is that of the browser, so on a phone it is the one of the phone.
  The *Bar picture* is the full part of a Slider, the mark of a Toggle and the arrow of a Dropdown.
- *Scroll* of a Panel lets it hold more than fits, for a long list or a big bag: with the wheel, the scrollbar or a finger. Its background and picture stay in place.
- **Create inside → UI → Bar** on an enemy makes a health bar: its canvas is in the world. Move the canvas above the head.
- **Any shape:** *Picture* is the look of a Panel, Button, Input, Image or Bar, and a Bar also has a *Bar picture* for the part that is full. Use a `.png` with
  see-through parts and choose it in the Inspector, or drag it onto the element. *Picture fit* **Sliced** keeps the corners as they are and stretches the rest, so one
  small picture suits every size; *Corner size* is how many of its pixels belong to a corner. Sliced, and on a Bar or Input, only the picture shows: no
  background and no round corners.
- *Picture tint* multiplies the picture with a color: draw it white once, and use it in every color.
- *Border and shadow* go around the background. When a picture is all that shows, the shadow has the shape of the picture and there is no border.
- *Under the mouse*, a Button gets lighter and darker. With *Colors* or *Pictures* you choose how it looks hovered, pressed and disabled; the colors tint the
  picture when that is all that shows.
- *Font* takes a `.ttf`, `.otf` or `.woff2` file: import it, then choose it in the Inspector or drag it onto the text. *Default* is the font of the
  player's device. Letters that the file does not have come from there too, so check that yours has Vietnamese. *Bold* and *Italic* are drawn from
  the file you chose; for the real ones choose the file of that style.
- *Align* and *Align up/down* put the text in its element, which shows once that has a width and a height. *Text details* has padding, spacing, an
  outline and a shadow. A Panel that arranges has the same two for all it holds.
- Panels with a background keep clicks away from the game; other elements let them through, except buttons.

```ts
const score = this.game.ui(this.game.find('Canvas/Score')!)!;  // text, value, on, choice, choices, image, font, disabled, element (the HTML element)
score.text = `Score: ${points}`;
this.game.find('Canvas/Game over')!.visible = true;     // hides and shows an element and all in it

onClick() { this.game.timeScale = 0; }                  // in a script on a Button. 0 pauses the game, 1 goes on
onChange(value: number) { this.game.audio(this.game.find('Music')!)!.volume = value; }  // on a Slider
```

While paused `update(dt)` still runs, with a `dt` of 0. After `captureMouse()`, call `this.input.releaseMouse()` to let the player use a menu.

## Animation

A `.glb` model brings its animations along. Add an **Animator** to it and press **Edit states**:

- A *state* plays one clip, or a *blend* of clips by a number: idle at 0, walk at 2, run at 5.
- A *transition* is an arrow; drag it from one state to another. It happens when all its conditions hold, after the clip has
  played once if you say so, or both. The two states mix for a moment. *Any state* suits things like being hit.
- *Parameters* are what conditions and blends read. A *trigger* is on until a transition uses it.

Scripts only set parameters:

```ts
update() {
  const animator = this.game.animator(this.object)!;
  animator.set('speed', this.input.key('KeyW') ? 5 : 0);
  if (this.input.pressed('Space')) animator.trigger('jump');
}
```

`animator.state` is the name of the state, and `animator.play('Die')` goes to one without a transition. The states are part of the
component; make a prefab to use them on many characters. There are no animation events, layers or root motion yet.

## Device preview

The list at the bottom right of the viewport shows the scene on an iPhone or iPad screen, upright or rotated, while
editing and playing. It copies the size, the rounded corners, the Dynamic Island and the home bar, so you see what they
cover. While playing, the game is told about a touch, so controls that appear on the first touch show up and can be
tried with the mouse; a game that only asks the browser what device it is still sees a computer. It is not Safari or iOS: test speed, sound and touch with several fingers on a real device.

## Playing together

**Object → Network Manager** turns a game into one for several players, on [Colyseus](https://colyseus.io). It is client–server: the server
decides, and a player only asks. Players who join from the same scene of a project meet in a room, so each
scene can be a place of its own; a server script that calls `loadScene` keeps its room together. The editor starts the server.

To try it, press the button with the person and the plus beside Play: the game starts here and in a second window, without a build. A window
that is hidden stands still, so put them side by side. The server reads the saved files, so shared objects start where the saved scene has them.

| Component | What it does |
| --- | --- |
| Network Manager | *Server* (empty: port 2567 where the game comes from), *Join on start*, *Max players*, *Player prefab* made for each player where the manager is, *Max speed*, *View distance*, *Login needed* |
| Network Object | shares the object. *Scripts for owner only* lets a single player script work unchanged |
| Network Transform | position, rotation and scale follow the owner |
| Network Animator | states and parameters of the Animators of the object follow the owner |

**Who may do what**

- A player moves their own object, at most at *Max speed* (falling is not counted), and may catch up on two seconds after the network stood
  still. Too fast, and the server puts them back. To move a player at once, such as a respawn, a server script calls `setPosition`.
- Players start at the Network Manager with its *Player prefab*. The server knows both, and the shared objects of a scene, from the project.
- Everything shared (`this.sync`, `net.vars`), other objects and scenes belong to the server. Online, a client cannot set them.
- With *View distance* above 0, a player only gets the spawned objects near their own.

A server does not need code of your own to let players walk around together. Anything they share or do to each other does.

**Server scripts** are classes in the `server` folder of the project, one instance per room. They never reach the player's browser.

```ts
// server/Match.ts
import { ServerScript, type ServerPlayer } from 'creeper';

export default class Match extends ServerScript {
  static maxSpeed = 8;                       // overrules the Network Manager; also viewDistance, maxPlayers
  static limits = { hit: 3 };                // calls a second; 20 for other methods
  // static login = true;                    // only players who logged in

  onStart() { this.vars.round = 1; }

  // a player calls: this.game.net.call('hit', this.game.net.idOf(target))
  hit(player: ServerPlayer, id: string) {
    const me = this.objectOf(player);
    const target = this.object(id);
    if (!me || !target || Math.abs(me.position.x - target.position.x) > 3) return;   // never trust what you are told
    target.vars.hp = (target.vars.hp ?? 100) - 10;
    this.send('hurt', { by: player.name }, target.owner);
  }
}
```

A server script has `vars`, `store`, `players`, `objects`, `object(id)`, `objectOf(player)`, `spawn(prefab, x, y, z, owner?)`, `send`, `kick`,
`lock`, `loadScene`, and hears `onStart`, `onJoin`, `onLeave`, `update(dt)` and `allowSpawn`. **Every other public method you add can be called by any
player**, so check the arguments, or start the name with `_` to keep it private. A new room takes your latest code.

**Characters without a player.** The server moves an object with `setPosition(x, y, z)`, turns it with `setRotation(x, y, z)` (radians) and, with a
Network Animator on the prefab, animates it: `animator.set('speed', 2)` for a parameter, `animator.play('Attack')` for a state, each time from its
start. On a player's own object the same calls reach the player, whose scripts may change it again.

**Logging in.** A game makes its own form, from UI of the type *Input*:

```ts
const { net } = this.game;
const problem = await net.signUp(name, password);   // or net.logIn; '' when it worked
if (problem) label.text = problem;                  // wrong, taken, bad name, weak password, wait, unreachable
else await net.connect();
```

The browser remembers the login for 30 days; `net.account` is the name, and `net.logOut()` ends it. With *Login needed* on the Network Manager a
guest is not let in, and `onConnection` says `login`: show the form then. An account plays in one place at a time: joining again ends the
first with `elsewhere`. The second window of the editor logs in on its own. There is no way yet to change a forgotten password.

**Remembering.** In a server script, `player.data` is what the server knows of a player. For one who logged in it is there again next time:

```ts
async onJoin(player: ServerPlayer) {
  player.data.gold ??= 100;                                        // nobody else sees it
  this.objectOf(player);                                           // null here: their object comes a moment later
  this.vars.visits = await this.store.change('visits', (n = 0) => n + 1);   // for the whole game: get, set, change
}
```

It is saved every 10 seconds, when the player leaves and when the server stops. For a guest it goes when they leave; `player.account` is
empty then. In the editor all of this is in `.creeper/data` of the project; delete that folder to start again.

**A backend of your own.** The above is for games without one. Otherwise a server script says how to reach yours, and Creeper calls it at the
right time. Any of the three may be left out; what is missing stays on this server.

```ts
// server/Backend.ts
import { ServerScript, env } from 'creeper';

async function ask(path: string, options: RequestInit = {}) {
  const response = await fetch(`${env.API_URL}${path}`, {
    ...options, headers: { Authorization: `Bearer ${env.API_KEY}`, 'Content-Type': 'application/json' },
  });
  if (!response.ok) throw new Error(`backend: ${response.status}`);
  return response;
}

export default class Backend extends ServerScript {
  static login = true;                                                 // no guests
  static async auth(token: string) { return (await ask('/auth', { method: 'POST', body: JSON.stringify({ token }) })).json(); }   // { id, name }, or null
  static async load(id: string) { return (await ask(`/players/${id}`)).json(); }                              // player.data
  static save(id: string, data: object) { return ask(`/players/${id}`, { method: 'PUT', body: JSON.stringify(data) }); }
}
```

The game logs in at your backend by itself and calls `net.connect({ token })`. A player is only let in once `auth` and `load` answered, within 8
seconds each. `save` gets data that changed, every 10 seconds, when the player leaves and when the server stops; let it throw when it fails, and
it is tried again.

`env` has the variables of the machine and of a `.env` file in the project folder, or beside `server.mjs` on the released server. So moving to
another backend is another `.env`. Keep that file out of git. It is not part of a build, and `env` is empty in scripts of the player.

**In the game**, `this.game.net` has `connect({ how: 'quick' | 'create' | 'code', code, name, private })`, `leave`, `rooms()` (code, scene and players of each), `code` (to invite),
`players`, `vars`, `call`, `on(type, …)`, `idOf(object)`, `owner` and `isOwner`. Scripts have `isOwner` and `sync`, and hear `onNetworkSpawn`,
`onOwnerChanged`, `onSync`, `onPlayerJoin` and `onPlayerLeave`. Offline, `sync` and `vars` can be set as usual.

`onConnection(status, reason)` tells how the connection is: `connecting`, `online`, `reconnecting` (the room waits 15 seconds) or `offline`
because of `left`, `kicked`, `lost`, `full`, `not found`, `refused`, `unreachable`, `login` or `elsewhere`. `net.status` and `net.reason` are the same.

Others are shown a moment late, *Delay* of the Network Transform, so that they move evenly although messages do not come evenly.

**Limits.** The server has no physics and no 3D world: it does not check walls, and a shared Rigidbody that no player owns does not move by
itself. There is no prediction or lag compensation. Only the object with the Network Transform is moved, not its children.

**Releasing.** The built game is static files; the server is a program. **Build** also writes it to `dist-server`: copy `server.mjs` to a machine
with Node.js 20.12 or newer and run `node server.mjs`. `PORT` changes the port (2567) and `DATA` the folder it keeps players in (`data` beside it): **back
that folder up**, and run one server for it. Put the address in *Server* before you build. A game on `https` needs `wss`, so put the server behind
a proxy with a certificate; passwords must not travel without one. `bun run server path/to/project` does the same from the project itself.
`bun run build path/to/project` is **Build** without the editor, for CI.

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
  `addScript`, `loadModel`, `instantiate`, `remove`, `loadScene`, `camera` and `time`. `this.input` has `key`, `pressed`, `axis`,
  `button`, `clicked`, `pointer` and `movement`. After `this.input.captureMouse()` a click on the game hides the mouse
  and `movement` keeps counting, for looking around; `Esc` gives the mouse back.

**Play** (`Ctrl`+`P`) runs a copy of the scene; **Stop** throws it away. A script that does not compile prevents
playing. One that fails while running is switched off, and the Console names it. `console.log` shows in the
Console too; the same message in a row is one line with a count. Saving compiles but does not
check types; your code editor or `tsc` does.

`this.game.loadScene('level2')` goes to another scene. Every object and script of the old one is destroyed; keep what must
stay, such as the score, in `this.game.shared`.

## Build

**Build** (`Ctrl`+`B`) puts the whole game in the project's `dist` folder: a page, the scripts, and all scenes, prefabs and assets.
Upload that folder to any web host. It needs no settings there and also works in a subfolder. Opening `index.html` as a file does not
work, because browsers refuse that; **Play it** after the build shows the game on this computer. Creeper only replaces a `dist` folder it made itself.

To make the page yourself instead, see [In the game](#in-the-game).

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
import { PostProcessor, createGame, scriptsFrom } from 'creeper';

const game = await createGame(await (await fetch('/scenes/main.scene.json')).json(), {
  camera,
  scripts: scriptsFrom(import.meta.glob('./scripts/[A-Z]*.ts', { eager: true })),
  loadModel: async (url) => { // a new instance every time
    const { scene, animations } = await gltfLoader.loadAsync(url);
    return Object.assign(scene, { animations }); // for Animators
  },
  // Only for prefabs and game.loadScene:
  prefabs: { Enemy: await (await fetch('/prefabs/Enemy.prefab.json')).json() },
  loadScene: async (name) => (await fetch(`/scenes/${name}.scene.json`)).json(),
});
game.input.listen(renderer.domElement);
scene.add(game.root); // the game adds the sky, and lights when game.lit is false
const post = new PostProcessor(renderer);
// every frame: game.update(dt); game.reflections.update(renderer, scene, camera); post.render(scene, camera, game.postProcessing());
```

Set `renderer.shadowMap.enabled = true` for shadows. Pictures load from the URL in the scene file; pass `loadTexture` to change that, and `loadSound` for sounds.
The UI goes in the page; pass `screen`, an element with a position around the canvas, to keep it inside that.
`onScene` is called after `game.loadScene`, to change the sky.
Models compressed with Draco need a `DRACOLoader` on the `gltfLoader`.

## Structure

```
src/domain/          Scenes, transforms, schemas. Pure functions, no packages
src/application/     Editor: every action, undo history, and the ports it needs
src/infrastructure/  Those ports: three.js viewport, HTTP client, scene file format
src/ui/              React panels. Calls Editor and shows its state
src/main.tsx         Connects the parts
server/              Reads and writes the game's files, compiles scripts, builds games (runs inside Vite)
player/              The page of a built game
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
| `Ctrl`+`P`, `Ctrl`+`B` | Play / Stop, build the game |
| `F`, `End` | Focus, drop to ground |
| `Ctrl`+`S` `Z` `Shift+Z` `C` `V` `D` `A` `G` | Save, undo, redo, copy, paste, duplicate, select all, group |
| Drag the letter of a number field | Change the value; `Shift` is faster, `Alt` slower |

Click the speed in the corner of the scene for the **Statistics** window, with the numbers of Unity's. Point at a line to see what it
means; click the window to close it. It says *Idle* when nothing moves, because Creeper then draws
nothing. Browsers do not tell the DSP and stream load of sound, nor the time of the graphics card.

Drag a panel's tab to dock it elsewhere. **View → Reset layout** restores the default.
